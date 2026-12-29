import {catalog,includeRow,koreaTime} from "./catalog.mjs";

// Only static projections are sent to PostgreSQL. Never fetch image bytes or credentials.
const lot=`JOIN public."ReagentLot" l ON l.id=x."reagentLotId"
  JOIN public."Allergen" a ON a.id=l."allergenId"`;
const warehouse=`LEFT JOIN public."Warehouse" w ON w.code=x.warehouse`;
const wh=`coalesce(w.name,x.warehouse),x.warehouse`;
const product=`a.code,a.name,l."lotNo",l."expirationDate"::date::text`;
const kst=field=>`to_char(${field} + interval '9 hours','YYYY-MM-DD HH24:MI:SS')`;
const orderStatus=`CASE o.status WHEN 'RECEIVED' THEN '접수' WHEN 'READY_TO_SHIP' THEN '준비중' WHEN 'SHIPPED' THEN '출고완료' ELSE '취소' END`;
const active=field=>`CASE WHEN ${field}."isActive" THEN '활성' ELSE '비활성' END`;
const orderJoin=`FROM public."Order" o JOIN public."Client" c ON c.id=o."clientId"
  LEFT JOIN public."OrderItem" i ON i."orderId"=o.id LEFT JOIN public."Allergen" a ON a.id=i."allergenId"
  JOIN public."User" u ON u.id=o."createdBy"`;
const orderCols=`o."orderNo",c.name,${kst('o."createdAt"')},${orderStatus},a.code,a.name,i.quantity`;
const orderTitles="주문번호|거래처|주문일시|상태|시약 코드|시약명|주문 수량";
const queries={
  inventory:["시약 코드|시약명|제조번호|유통기한|창고|창고 코드|현재 수량|활성 여부|입고일|분류|메모|_lot",
    `SELECT ${product},${wh},x.quantity,${active("l")},l."receivedDate"::date::text,a.category,l.memo,l.id
      FROM public."WarehouseStock" x ${lot} ${warehouse} ORDER BY a.code,l.id,x.warehouse`],
  balances:["창고|창고 코드|LOT 수|현재 수량|활성 여부",
    `SELECT w.name,w.code,count(x."reagentLotId")::int,coalesce(sum(x.quantity),0)::bigint,${active("w")}
     FROM public."Warehouse" w LEFT JOIN public."WarehouseStock" x ON x.warehouse=w.code
     GROUP BY w.id ORDER BY w.name,w.code`],
  receipts:["입고일|등록일시|상태|시약 코드|시약명|제조번호|유통기한|창고|창고 코드|기록 수량|유효 수량|메모|취소 사유|처리자",
    `SELECT x."receivedDate"::date::text,${kst('x."createdAt"')},CASE x.status WHEN 'ACTIVE' THEN '입고' ELSE '취소' END,
       ${product},${wh},x.quantity,CASE WHEN x.status='ACTIVE' THEN x.quantity ELSE 0 END,x.memo,x."cancellationReason",u.name
     FROM public."Receiving" x ${lot} ${warehouse} LEFT JOIN public."User" u ON u.id=x."createdBy"
     ORDER BY x."receivedDate" DESC,x.id`],
  orders:[orderTitles+"|등록 구분|담당자|주문 메모|등록자|이미지 첨부|첨부 파일명",
    `SELECT ${orderCols},CASE o.origin WHEN 'MANUAL' THEN '신규주문' ELSE '출고예정' END,
      c."managerName",o.memo,u.name,CASE WHEN img.id IS NULL THEN '없음' ELSE '있음' END,img."fileName"
      ${orderJoin} LEFT JOIN public."OrderImage" img ON img."orderId"=o.id ORDER BY o."createdAt" DESC,o.id,a.code`],
  pending:[orderTitles+"|미출고 수량|원주문번호|수정 여부|변경·취소 사유|주문 메모|등록자",
    `SELECT ${orderCols},CASE WHEN o.status IN ('RECEIVED','READY_TO_SHIP') THEN i.quantity ELSE 0 END,
      parent."orderNo",CASE WHEN o."shortageAdjusted" THEN '수정' ELSE '기본' END,o."shortageReason",o.memo,u.name
      ${orderJoin} LEFT JOIN public."Shipment" s ON s.id=o."shortageFromShipmentId"
      LEFT JOIN public."Order" parent ON parent.id=s."orderId"
      WHERE o.origin='SHORTAGE_REORDER' ORDER BY o."createdAt" DESC,o.id,a.code`],
  shipments:["주문번호|거래처|실제 출고일|등록일시|상태|출고 구분|처리 구분|시약 코드|시약명|제조번호|유통기한|창고|창고 코드|기록 수량|유효 수량|취소 수량|출고 메모|처리자|출고 ID|_client",
    `SELECT o."orderNo",c.name,s."shipmentDate"::text,${kst('s."shippedAt"')},
      CASE s.status WHEN 'SHIPPED' THEN '출고완료' ELSE '취소' END,
      CASE s.purpose WHEN 'ORDER' THEN '일반' ELSE '교환' END,
      CASE s."fulfillmentStatus" WHEN 'PARTIAL' THEN '부분출고' ELSE '정상' END,
      ${product},${wh},x.quantity,CASE WHEN s.status='SHIPPED' THEN x.quantity ELSE 0 END,
      CASE WHEN s.status='CANCELLED' THEN x.quantity ELSE 0 END,s.memo,u.name,s.id,c.id
      FROM public."ShipmentItem" x JOIN public."Shipment" s ON s.id=x."shipmentId"
      JOIN public."Order" o ON o.id=s."orderId" JOIN public."Client" c ON c.id=o."clientId"
      JOIN public."User" u ON u.id=s."shippedBy" ${lot} ${warehouse}
      ORDER BY s."shipmentDate" DESC,s."shippedAt" DESC,s.id,x.id`],
  movements:["처리일시|실제 출고일|구분|시약 코드|시약명|제조번호|유통기한|처리·출발 창고|창고 코드|도착 창고|도착 코드|기록 수량|처리·출발 증감|도착 증감|전체 증감|주문번호|거래처|사유|처리자",
    `SELECT ${kst('x."createdAt"')},s."shipmentDate"::text,
      CASE x.type WHEN 'IN' THEN '입고' WHEN 'OUT' THEN '출고' WHEN 'TRANSFER' THEN '창고이동'
       WHEN 'ADJUST' THEN '조정' WHEN 'DISPOSE' THEN '폐기' ELSE '출고취소/복구' END,
      ${product},${wh},coalesce(dw.name,x."destinationWarehouse"),x."destinationWarehouse",x.quantity,
      t.delta,CASE WHEN x.type='TRANSFER' THEN abs(x.quantity) ELSE 0 END,
      CASE WHEN x.type='TRANSFER' THEN 0 ELSE t.delta END,o."orderNo",c.name,x.reason,u.name
      FROM public."StockMovement" x ${lot} ${warehouse}
      CROSS JOIN LATERAL (SELECT CASE WHEN x.type IN ('TRANSFER','OUT') THEN -abs(x.quantity)
        WHEN x.type IN ('IN','REVERSE') THEN abs(x.quantity) ELSE x.quantity END AS delta) t
      JOIN public."User" u ON u.id=x."createdBy" LEFT JOIN public."Warehouse" dw ON dw.code=x."destinationWarehouse"
      LEFT JOIN public."Replacement" r ON x."refType"='REPLACEMENT' AND r.id=x."refId"
      LEFT JOIN public."ShipmentItem" oi ON oi.id=r."originalShipmentItemId"
      LEFT JOIN public."Shipment" s ON s.id=CASE WHEN x."refType"='REPLACEMENT' THEN r."replacementShipmentId"
        WHEN x."refType" LIKE 'SHIPMENT%' THEN x."refId" END
      LEFT JOIN public."Shipment" os ON os.id=oi."shipmentId"
      LEFT JOIN public."Order" o ON o.id=coalesce(s."orderId",os."orderId")
      LEFT JOIN public."Client" c ON c.id=o."clientId" ORDER BY x."createdAt" DESC,x.id`],
  replacements:["교환번호|주문번호|거래처|상태|원출고일|확인일시|교환출고일|교환 구분|시약 코드|시약명|제조번호|유통기한|원출고 창고|창고 코드|처리 수량|교환 예정 수량|사유|제외 사유|취소 사유|반품 처리일|반품 메모|처리자",
    `SELECT r."replacementNo",o."orderNo",c.name,CASE r.status WHEN 'CONFIRMED' THEN '교환확정'
      WHEN 'COMPLETED' THEN '완료' WHEN 'EXCLUDED' THEN '제외' ELSE '취소' END,
      s."shipmentDate"::text,${kst('r."createdAt"')},rs."shipmentDate"::text,
      CASE r.origin WHEN 'EXPIRY' THEN '유통기한' ELSE '제품하자' END,${product},${wh},
      r."confirmedQuantity",CASE WHEN r.status='CONFIRMED' THEN r."confirmedQuantity" ELSE 0 END,
      r.reason,r."exclusionReason",r."cancellationReason",r."returnProcessedAt"::text,r."returnNote",u.name
      FROM public."Replacement" r JOIN public."ShipmentItem" x ON x.id=r."originalShipmentItemId"
      JOIN public."Shipment" s ON s.id=x."shipmentId" JOIN public."Order" o ON o.id=s."orderId"
      JOIN public."Client" c ON c.id=o."clientId" JOIN public."User" u ON u.id=r."createdBy"
      LEFT JOIN public."Shipment" rs ON rs.id=r."replacementShipmentId" ${lot} ${warehouse} ORDER BY r."createdAt" DESC,r.id`],
  clients:["거래처|지역|담당자|배송 부서|상태|메모",`SELECT c.name,c.region,c."managerName",c."deliveryDepartment",${active("c")},c.memo FROM public."Client" c ORDER BY c.name,c.id`],
  reagents:["시약 코드|시약명|분류|상태",`SELECT a.code,a.name,a.category,${active("a")} FROM public."Allergen" a ORDER BY a.code`],
  warehouses:["창고 코드|창고|상태",`SELECT w.code,w.name,${active("w")} FROM public."Warehouse" w ORDER BY w.name,w.code`],
  sets:["세트명|상태|시약 코드|시약명|구성 수량",`SELECT s.name,${active("s")},a.code,a.name,i.quantity
    FROM public."OrderSet" s LEFT JOIN public."OrderSetItem" i ON i."orderSetId"=s.id
    LEFT JOIN public."Allergen" a ON a.id=i."allergenId" ORDER BY s.name,i.position,a.code`]
};

const ids={orders:"주문번호",pending:"주문번호",shipments:"출고 ID",sets:"세트명"};
const quantities={inventory:"현재 수량",balances:"현재 수량",receipts:"유효 수량",orders:"주문 수량",
  pending:"미출고 수량",shipments:"유효 수량",movements:"전체 증감",replacements:"교환 예정 수량",sets:"구성 수량"};
export function summarize({key,title,rows}) {
  const qty=quantities[key];
  const cancelled=rows.filter(r=>r.상태==="취소");
  const count=items=>ids[key]?new Set(items.map(r=>r[ids[key]])).size:items.length;
  return {자료:title,건수:count(rows),"상세 행":rows.length,"취소 건수":count(cancelled),"집계 기준":qty??"-",
    수량:qty?rows.reduce((n,r)=>n+(key==="orders"&&r.상태==="취소"?0:r[qty]??0),0):null};
}
export async function collect(query,dataset,filters={},now=new Date(),allowed=null,admin=true) {
  const sheets=[];
  const today=Date.parse(koreaTime(now).slice(0,10));
  for(const {key,title} of catalog) {
    if(allowed&&!allowed.includes(key))continue;
    if(dataset!=="all" && dataset!==key) continue;
    const [titles,sql]=queries[key];
    const headers=titles.split("|");
    const columns=headers.filter(h=>!h.startsWith("_"));
    if(key==="inventory") columns.push("상태");
    const rows=[];
    // Positional projection keeps duplicate DB column names unambiguous.
    const data=await query("SELECT row_to_json(t)::text AS payload FROM ("+sql+") AS t("+headers.map((_,i)=>"f"+i).join(",")+")");
    for(const {payload} of data) {
      const values=Object.values(JSON.parse(payload));
      if(values.length!==headers.length) throw new Error("Report column mismatch "+key);
      const row=Object.fromEntries(headers.map((h,i)=>[h,values[i]]));
      if(!admin && row.상태==="취소" && (key==="pending" || row["등록 구분"]==="출고예정")) continue;
      if(key==="inventory"){
        const days=(Date.parse(row.유통기한)-today)/86400000;
        row.상태=row["현재 수량"]===0?"품절":days<0?"유통기한 만료":days<=30?"유통기한 임박":"정상";
      }
      if(key==="shipments") row["출고 메모"]=row["출고 메모"]?.replace(/^(수동 LOT 배정 출고|유통기한 빠른 순 자동 출고)( \/ (메모: )?|$)/,"")||"-";
      if(includeRow(row,filters)) rows.push(row);
    }
    sheets.push({key,title,columns,rows});
  }
  return sheets;
}
