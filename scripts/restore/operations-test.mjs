import assert from "node:assert/strict";
import {join} from "node:path";
import {mkdirSync,copyFileSync,mkdtempSync,rmSync} from "node:fs";
import {scan,staged,home,withSource,use,capture,read,discard} from "./archive.mjs";
import {verify,connection} from "../backup-supabase.mjs";
import {sourceData,prepare,approve,commitRecovery} from "./operations.mjs";

mkdirSync(home,{recursive:true});
const root=mkdtempSync(join(home,"recovery-test-"));
const nas=join(root,"가상 NAS","ReagentBackup-abc","daily");
mkdirSync(nas,{recursive:true});
const original=scan().find(x=>x.level==="내용 검증 가능");
assert.ok(original);
for(const s of ["",".json"])copyFileSync(original.path+s,join(nas,original.name+s));
const copy=scan(join(root,"가상 NAS"))[0];
const config=connection(true);
assert.equal(config.host,"127.0.0.1");
assert.equal(config.port,55432);
let created;
try{
  const target=await verify(false,original.path,false,n=>{created=n});
  assert.notEqual(target.database,config.database);
  const inspect=()=>use(target,async db=>{
    await db.query("BEGIN READ ONLY");
    return capture(db);
  });
  const before=await inspect();
  const fixtures=await use(target,async db=>{
    const order=(await db.query('SELECT o."orderNo",o.id FROM "Order" o JOIN "OrderItem" i ON i."orderId"=o.id GROUP BY o.id HAVING count(*)>=2 LIMIT 1')).rows[0];
    const shipment=(await db.query('SELECT "shipmentId",id FROM "ShipmentItem" WHERE id NOT IN (SELECT "originalShipmentItemId" FROM "Replacement") LIMIT 1')).rows[0];
    const stock=(await db.query('SELECT * FROM "WarehouseStock" WHERE quantity>0 LIMIT 1')).rows[0];
    return [["주문",order.orderNo,"",'DELETE FROM "OrderItem" WHERE "orderId"=$1',[order.id],original],
      ["출고",shipment.shipmentId,"",'DELETE FROM "ShipmentItem" WHERE id=$1',[shipment.id],copy],
      ["재고",stock.reagentLotId,stock.warehouse,'DELETE FROM "WarehouseStock" WHERE "reagentLotId"=$1 AND warehouse=$2',[stock.reagentLotId,stock.warehouse],copy]];
  });
  for(const [kind,value,warehouse,sql,args,file] of fixtures){
    const n=await use(target,async db=>(await db.query(sql,args)).rowCount);
    const missing=await inspect();
    await staged(file.path,file.sha,(path,meta)=>withSource(path,async src=>{
      await src.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
      const source=await sourceData(src,meta);
      const q={project:created,kind,value,warehouse,reason:"로컬 복구 시험",trusted:true,paused:true};
      const info={};
      const preview=await prepare(target,source,q,info,root);
      assert.equal(preview.details.length,n);
      assert.deepEqual(await inspect(),missing);
      const ticket=read(join(root,preview.ticket,"pending.json"));
      const confirmed={...q,ticket:preview.ticket,token:preview.token,confirmed:true,approval:"복구 "+preview.challenge};
      await assert.rejects(approve(target,source,{...confirmed,approval:""},info,root),/승인/);
      await assert.rejects(approve(target,source,{...confirmed,project:"wrong"},info,root),/프로젝트/);
      await assert.rejects(approve(target,source,{...confirmed,reason:"다른 사유"},info,root),/변경/);
      if(kind==="주문")assert.ok(n>=2);
      {
        await use(target,async db=>{
          const query=db.query.bind(db);
          let inserted=0;
          db.query=async(sql,...args)=>{
            const result=await query(sql,...args);
            if(sql.startsWith("INSERT INTO")&&++inserted===1)await query("SELECT 1/0");
            return result;
          };
          const failure={};
          await assert.rejects(commitRecovery(db,source,q,ticket,failure),{code:"22012"});
          assert.equal(inserted,1);
          assert.equal(failure.outcome,"롤백 확인");
        });
        assert.deepEqual(await inspect(),missing);
        console.log(kind,file===copy?"NAS":"local","after first INSERT SQL error rolled back, all tables unchanged");
      }
      if(kind==="주문"){
        await use(target,async db=>{
          await db.query('BEGIN; LOCK TABLE public."Order" IN SHARE ROW EXCLUSIVE MODE');
          await assert.rejects(use(target,d=>commitRecovery(d,source,q,ticket,{})),{code:"55P03"});
          await db.query("ROLLBACK");
        });
        await assert.rejects(use(target,d=>commitRecovery(d,source,q,{...ticket,before:"changed"},{})),/변경/);
        await assert.rejects(use(target,d=>commitRecovery(d,source,q,{...ticket,expected:"mismatch"},{})),/다릅니다/);
        assert.deepEqual(await inspect(),missing);
        console.log("lock contention, stale preview and post-write mismatch blocked");
      }
      const ok=await approve(target,source,confirmed,info,root);
      assert.equal(info.outcome,"커밋 확인");
      await assert.rejects(approve(target,source,confirmed,{},root),{code:"ENOENT"});
      assert.deepEqual(await inspect(),before);
      console.log(kind,ok.message,file===copy?"NAS":"local",Object.keys(before.tables).length);
    }));
  }
}finally{
  if(created)await discard(created);
  rmSync(root,{recursive:true,maxRetries:3});
}
