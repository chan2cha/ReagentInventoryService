import ExcelJS from "exceljs";

import { summarize } from "./data.mjs";
import { koreaTime } from "./catalog.mjs";

const blue="FF1A539D", ink="FF153654";
const numeric=/수량$|증감$|^LOT 수$|^차이$/;
const color=value=>({
  정상:"D3F4E5",일치:"D3F4E5",출고완료:"D3F4E5",취소:"FFE2E2",불일치:"FFE2E2",
  "유통기한 만료":"FFE2E2",품절:"FFF0CA","유통기한 임박":"FFF0CA","확인 필요":"FFF0CA",미검증:"E5EAF2"
})[value];
function fill(c){return {type:"pattern",pattern:"solid",fgColor:{argb:c}};}
const font=(bold=false,fg=ink,size=10)=>({name:"맑은 고딕",size,bold,color:{argb:fg}});
function width(key) {
  if(/해시|메모|사유|파일명|출고 ID|시약명|항목|경로|테이블/.test(key))return 37;
  if(/거래처|일시|주문번호|창고|코드|제조번호|세트명|교환번호|검증/.test(key))return 24;
  return 17;
}
function safe(value){
  if(typeof value!=="string")return value;
  if(value.length>32767)throw new Error("Excel cell length exceeded");
  return value;
}
function sheet(book,title,n=2){
  return book.addWorksheet(title,{views:[{state:"frozen",ySplit:1,xSplit:n}],
    pageSetup:{paperSize:9,orientation:"landscape",fitToPage:true,fitToWidth:1,fitToHeight:0,printTitlesRow:"1:1"},
    headerFooter:{oddFooter:"&L"+title+"&R&P / &N"}});
}
function line(ws,values,bg,bold=false) {
  const r=ws.addRow(values);
  r.height=bold?25:20;
  r.eachCell({includeEmpty:true},cell=>{
    cell.font=font(bold,bg===blue?"FFFFFFFF":ink);
    cell.fill=fill(bg);
    cell.alignment={vertical:"middle",horizontal:cell.type===2?"right":"left",indent:1};
  });
  return r;
}
function column(i) {return String.fromCharCode(65+i);}
function dataSheet(book,{title,columns,rows}){
  const ws=sheet(book,title);
  ws.columns=columns.map(h=>({width:width(h)}));
  line(ws,columns,blue,true).commit();
  const totals=columns.map(()=>0);
  for(const [idx,item] of rows.entries()){
    const r=line(ws,columns.map(h=>safe(item[h]??"")),idx%2?"FFF0F5FB":"FFFFFFFF");
    r.eachCell((cell,i)=>{
      const name=columns[i-1],v=cell.value;
      if(typeof v==="number"){
        totals[i-1]+=v;
        cell.numFmt=name.endsWith("증감")?"+#,##0;-#,##0;0":"#,##0";
      }else if(/^\d{4}-\d\d-\d\d( \d\d:\d\d:\d\d)?$/.test(v) && /일시$|일$|유통기한/.test(name)){
        cell.value=new Date(v.replace(" ","T")+(v.length===10?"T00:00:00Z":"Z"));
        cell.numFmt=v.length===10?"yyyy-mm-dd":"yyyy-mm-dd hh:mm:ss";
      }else if(/코드|번호|ID/.test(name)){cell.numFmt="@";}
      if(["상태","결과","내용 검증"].includes(name) && color(v))cell.fill=fill("FF"+color(v));
    });
    r.commit();
  }
  ws.autoFilter="A1:"+column(columns.length-1)+(rows.length+1);
  if(rows.length && columns.some(c=>numeric.test(c))){
    const total=line(ws,columns.map((h,i)=>i===0?"표시 행 소계":numeric.test(h)?
      {formula:`SUBTOTAL(109,${column(i)}2:${column(i)}${rows.length+1})`,result:totals[i]}:""),"FFDCEBFF",true);
    total.eachCell(c=>{c.numFmt="#,##0";});
    total.commit();
  }

}
const sum=(rows,key)=>rows.reduce((n,r)=>n+(r[key]||0),0);
export function highlights(sheets) {
  const of=key=>sheets.find(s=>s.key===key)?.rows;
  const metrics=[];
  const inv=of("inventory"),sales=of("shipments");
  if(inv) {
    metrics.push(["LOT 종류",new Set(inv.map(r=>r._lot)).size],["총재고",sum(inv,"현재 수량")]);
    for(const value of ["유통기한 임박","유통기한 만료"])metrics.push([value,sum(inv.filter(r=>r.상태===value),"현재 수량")]);
  }
  if(sales) metrics.push(["출고 완료 수량",sum(sales,"유효 수량")],["취소 수량",sum(sales,"취소 수량")]);
  if(of("pending"))metrics.push(["출고예정 잔량",sum(of("pending"),"미출고 수량")]);
  if(of("replacements"))metrics.push(["교환 예정",sum(of("replacements"),"교환 예정 수량")]);
  if(inv&&of("balances")&&of("movements")){
    const balance=sum(of("balances"),"현재 수량"),history=sum(of("movements"),"전체 증감");
    metrics.push(["창고 합계",balance],["순증감",history],["재고 대조",balance===history&&balance===sum(inv,"현재 수량")?"일치":"확인 필요"]);
  }
  return metrics;
}
export function splitSheets(sheets,{maxRows=20000,maxBytes=7500000}={}) {
  const parts=[[]];
  let count=0,size=0;
  for(const s of sheets){
    let segment;
    function open(){
      segment={...s,rows:[]};parts.at(-1).push(segment);
    }
    if(!s.rows.length)open();
    for(const row of s.rows){
      const bytes=Buffer.byteLength(JSON.stringify(Object.values(row)));
      if(count && (count>=maxRows || size+bytes>maxBytes)){
        parts.push([]);count=0;size=0;segment=null;
      }
      if(!segment)open();
      segment.rows.push(row);size+=bytes;count++;
    }
  }
  return parts;
}
export async function workbook(sheets,meta,part=sheets){
  const book=new ExcelJS.Workbook();
  const ws=sheet(book,"종합현황",1);
  ws.columns=[30,28,23,24,26,22,22].map(width=>({width}));
  line(ws,[meta.title||"시약관리 업무자료",meta.environment,meta.part||"전체","기준 시각 (KST)",koreaTime(meta.at),meta.user||"자동 백업"],blue,true).commit();
  let index=1;
  for(const [k,v] of Object.entries(meta.details||{})){
    index++;
    ws.mergeCells("B"+index+":G"+index);
    const row=ws.getRow(index);
    row.getCell(1).value=k; row.getCell(2).value=safe(v);
    row.getCell(1).font=font(true);row.getCell(2).font=font();
    row.height=22;row.commit();
  }
  line(ws,["업무자료 · 전체 기준","건수","상세 행","취소 건수","집계 기준","수량","이 파일의 행"],blue,true).commit();
  for(const s of sheets){
    const stat=summarize(s),here=part.find(p=>p.key===s.key);
    const r=line(ws,[...Object.values(stat),here?.rows.length??0],"FFEAF2FF");
    if(here) {
      r.getCell(1).value={formula:`HYPERLINK("#'${s.title}'!A1","${s.title}")`,result:s.title};
      r.getCell(1).font={...font(true,blue),underline:true};
    }
    r.commit();
  }
  line(ws,["수량 기준","취소 주문·출고 제외","상세 소계는 표시 행 기준"],"FFFFF2DA").commit();
  for(const [label,n] of highlights(sheets))line(ws,[label,n],"FFF3F7FB").commit();
  const sales=sheets.find(s=>s.key==="shipments");
  if(sales){
    line(ws,["거래처별 출고","출고 건수","유효 수량","취소 수량"],blue,true).commit();
    const groups=new Map();
    for(const item of sales.rows){
      if(!groups.has(item._client))groups.set(item._client,[]);
      groups.get(item._client).push(item);
    }
    for(const group of groups.values())line(ws,[group[0].거래처,new Set(group.filter(r=>r.상태!=="취소").map(r=>r["출고 ID"])).size,
      sum(group,"유효 수량"),sum(group,"취소 수량")],"FFF3F7FB").commit();
  }

  for(const s of part)dataSheet(book,s);
  return Buffer.from(await book.xlsx.writeBuffer({zip:{compressionOptions:{level:3}}}));
}

export async function verificationBook(report) {
  const book=new ExcelJS.Workbook();
  const home=sheet(book,"검증요약",1);
  home.columns=[{width:28},{width:84}];
  const verdict=report.rows.some(r=>r.result==="불일치")||report.schema==="불일치"?"불일치":
    report.schema==="정상"&&report.rows.every(r=>r.result==="정상")?"정상":"확인 필요";
  line(home,["복원 검증","원본 백업 기준 · QA 계정 변경 전"],blue,true);
  for(const [key,value] of Object.entries({"전체 결과":verdict,"백업 파일":report.archive,
    "백업 시점 (KST)":report.snapshotAt?koreaTime(report.snapshotAt):"미기록","검증 시각 (KST)":koreaTime(report.checkedAt),
    "파일 SHA-256":report.sha256,"구조 검증":report.schema,"검증 범위":"public · 컬럼, 제약조건, 인덱스, 열거형, 사용자 트리거 및 테이블별 전체 행",
    "확인 필요":"과거 백업 등 원본 해시가 없는 경우에는 건수만 비교합니다."})){
    line(home,[key,value],color(value)?"FF"+color(value):"FFF0F5FB");
  }
  dataSheet(book,{title:"테이블별 검증",columns:["테이블","백업 당시","복원 결과","차이","내용 검증"],
    rows:report.rows.map(r=>({"테이블":r.table,"백업 당시":r.source,"복원 결과":r.restored,
      "차이":r.source===null||r.restored===null?null:r.restored-r.source,"내용 검증":r.result}))});
  return Buffer.from(await book.xlsx.writeBuffer());
}
