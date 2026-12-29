import {randomBytes,createHash} from "node:crypto";
import {connection} from "../backup-supabase.mjs";
import {use,inDb,dbName,discard,ensure,capture} from "./archive.mjs";

const keys={WarehouseStock:["reagentLotId","warehouse"],OrderSetItem:["orderSetId","allergenId"]};
const key=(table,row)=>JSON.stringify((keys[table]||["id"]).map(k=>row[k]));
const index=(table,rows)=>new Map(rows.map(r=>[key(table,r),r]));
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const tables=["Order","OrderItem","OrderImage","Shipment","ShipmentItem","Replacement","ReagentLot","Receiving","WarehouseStock","StockMovement"];
export async function snapshot(db){
  const map={};
  for(const t of tables){
    const rows=(await db.query('SELECT row_to_json(r) AS v FROM public."'+t+'" r')).rows;
    map[t]=rows.map(r=>r.v);
  }
  return map;
}
export function plan(a,b,kind,value,warehouse){
  ensure(["주문","출고","재고"].includes(kind)&&value,"복구할 항목을 입력하세요.");
  const all=t=>[...a[t],...b[t]];
  const orders=new Set(),lots=new Set(),ships=new Set(),items=new Set(),refs=new Set();
  if(kind==="재고"){
    const match=a.ReagentLot.filter(r=>r.id===value||r.lotNo===value);
    ensure(match.length===1&&warehouse,"LOT가 중복되면 LOT ID를 입력하고 창고 코드를 지정하세요.");
    const id=match[0].id;
    ensure(a.WarehouseStock.some(r=>r.reagentLotId===id&&r.warehouse===warehouse),"해당 LOT·창고 재고가 없습니다.");
    lots.add(id);
  }else{
    const order=kind==="주문"?a.Order.find(r=>r.orderNo===value):
      a.Order.find(o=>a.Shipment.some(r=>r.id===value&&r.orderId===o.id));
    ensure(order,"주문번호 또는 출고 ID를 확인하세요.");
    orders.add(order.id);
    for(const r of all("Shipment"))if(orders.has(r.orderId))ships.add(r.id);
    for(const r of all("ShipmentItem"))if(ships.has(r.shipmentId)){lots.add(r.reagentLotId);items.add(r.id)}
    for(const r of all("Replacement"))if(items.has(r.originalShipmentItemId)||ships.has(r.replacementShipmentId))refs.add(r.id);
    for(const r of all("StockMovement"))if(ships.has(r.refId)||refs.has(r.refId))lots.add(r.reagentLotId);
  }
  const touched=r=>lots.has(r.reagentLotId);
  const scope={
    Order:r=>orders.has(r.id),OrderItem:r=>orders.has(r.orderId),OrderImage:r=>orders.has(r.orderId),
    Shipment:r=>ships.has(r.id),ShipmentItem:r=>items.has(r.id),Replacement:r=>refs.has(r.id),
    ReagentLot:r=>lots.has(r.id),Receiving:touched,StockMovement:touched,WarehouseStock:touched
  };
  const inserts=[];
  for(const t of tables){
    const src=index(t,a[t].filter(scope[t])),dst=index(t,b[t].filter(scope[t]));
    const message=t+" 연관 값이 다릅니다. 덮어쓰지 않고 중단합니다.";
    for(const [k,row] of dst)ensure(same(row,src.get(k)),message);
    for(const [k,row] of src)if(!dst.has(k)){
      const allowed=kind==="재고"?t==="WarehouseStock"&&row.warehouse===warehouse:
        ["Order","OrderItem","OrderImage","Shipment","ShipmentItem","Replacement","WarehouseStock"].includes(t)||
        (t==="StockMovement"&&(ships.has(row.refId)||refs.has(row.refId)));
      ensure(allowed,message);
      inserts.push({table:t,row});
    }
  }
  // Unselected shortage orders, exchanges and other shipments on the same lots must agree.
  for(const [t,filter] of [
    ["Order",r=>!orders.has(r.id)&&ships.has(r.shortageFromShipmentId)],
    ["ShipmentItem",r=>!items.has(r.id)&&touched(r)]
  ]){
    const left=index(t,a[t].filter(filter)),right=index(t,b[t].filter(filter));
    ensure(left.size===right.size&&[...left].every(([k,r])=>same(r,right.get(k))),"관련 출고 또는 부족분 주문이 다릅니다.");
  }
  ensure(a.WarehouseStock.filter(touched).every(r=>r.quantity>=0),"음수 재고는 자동 복구할 수 없습니다.");
  return inserts;
}
export async function insertMissing(db,additions){
  for(const {table,row} of additions){
    ensure(tables.includes(table),"지원하지 않는 테이블입니다.");
    await db.query('INSERT INTO public."'+table+'" SELECT * FROM json_populate_record(NULL::public."'+table+'",$1::json)',[JSON.stringify(row)]);
  }
}
export async function repair(src,target,{kind,value,warehouse,preview,token}){
  ensure(dbName.test(target),"로컬 복원 DB를 선택하세요.");
  const name="reagent_restore_"+new Date().toISOString().replace(/\D/g,"")+"_"+randomBytes(4).toString("hex");
  if(!preview)await use(connection(true),db=>db.query('CREATE DATABASE "'+name+'" TEMPLATE "'+target+'"'));
  try{
    return await inDb(preview?target:name,async db=>{
      await db.query("BEGIN ISOLATION LEVEL REPEATABLE READ"+(preview?" READ ONLY":""));
      const [a,b]=await Promise.all([capture(src),capture(db)]);
      ensure(a.schemaHash===b.schemaHash,"두 DB의 구조가 다릅니다.");
      const original=await snapshot(src);
      const additions=plan(original,await snapshot(db),kind,value,warehouse);
      ensure(additions.length,"누락된 복구 대상이 없습니다.");
      // Parallel UNION ALL queries may return table digests in a different order.
      const fingerprint=x=>[x.schemaHash,Object.keys(x.tables).sort().map(t=>[t,x.tables[t],x.hashes[t]])];
      const digest=createHash("sha256").update(JSON.stringify([fingerprint(a),fingerprint(b),target,kind,value,warehouse])).digest("hex");
      if(!preview){
        ensure(token===digest,"대상이 변경되었습니다. 다시 미리보기를 실행하세요.");
        await insertMissing(db,additions);
        ensure(!plan(original,await snapshot(db),kind,value,warehouse).length,"복구 후 재검증 실패");
        await db.query("COMMIT");
      }
      const summary=Object.entries(Object.groupBy(additions,x=>x.table)).map(([t,rows])=>({table:t,result:"누락 "+rows.length+"건"}));
      return {token:digest,database:preview?undefined:name,rows:summary,message:(preview?"예정 ":"새 DB에서 복구 및 검증 완료 ")+additions.length+"건"};
    });
  }catch(e){if(!preview)await discard(name);throw e}
}
