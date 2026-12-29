// The first date is the default business date. All timestamps in reports are KST.
const order = ["접수","준비중","출고완료","취소"];
const active = ["활성","비활성"];
export const catalog = [
  ["inventory","재고현황",["입고일","유통기한"],["정상","품절","유통기한 임박","유통기한 만료"],true],
  ["balances","창고별재고",[],[],true],
  ["receipts","입고내역",["입고일","등록일시"],["입고","취소"],true],
  ["orders","주문내역",["주문일시"],order,false],
  ["pending","출고예정",["주문일시"],order,false],
  ["shipments","출고내역",["실제 출고일","등록일시"],["출고완료","취소"],true],
  ["movements","재고이동이력",["처리일시","실제 출고일"],["입고","출고","조정","폐기","출고취소/복구","창고이동"],true],
  ["replacements","사후관리",["확인일시","원출고일","교환출고일"],["교환확정","완료","제외","취소"],true],
  ["clients","거래처",[],active,false],
  ["reagents","시약목록",[],active,false],
  ["warehouses","창고목록",[],active,false],
  ["sets","주문세트",[],active,false]
].map(([key,title,dates,statuses,warehouse])=>({key,title,dates,statuses,warehouse}));

export function koreaTime(date) {
  return new Date(+new Date(date)+32400000).toISOString().slice(0,19).replace("T"," ");
}
export function includeRow(row,filter) {
  const {scope,warehouse,status,date,from,to,q}=filter;
  if(scope==="stock" && !(row["현재 수량"]>0 && row["활성 여부"]==="활성")) return false;
  if(scope==="active" && row["활성 여부"]!=="활성") return false;
  if(warehouse && ![row["창고 코드"],row["도착 코드"]].includes(warehouse)) return false;
  if(status && (row["상태"]??row["구분"])!==status) return false;
  if(date && (from||to)) {
    const day=row[date]?.slice(0,10);
    if(!day || (from&&day<from) || (to&&day>to)) return false;
  }
  return !q || Object.entries(row).some(([k,v])=>!k.startsWith("_") && typeof v==="string" && v.toLowerCase().includes(q.toLowerCase()));
}
