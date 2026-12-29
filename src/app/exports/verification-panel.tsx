"use client";

import { useState } from "react";

type Entry={ table:string; source:number|null; restored:number|null; result:string };
type Report={archive:string;time:string;rows:Entry[];schema:string;verified:boolean};
export function VerificationPanel(){
  const [report,setReport]=useState<Report>();
  const [error,setError]=useState("");
  async function read(file?:File){
    setReport(undefined);setError("");
    if(!file)return;
    try{
      if(file.size>1000000)throw new Error();
      const value=JSON.parse(await file.text());
      const restored=value.kind==="restore-v1";
      const entries:Entry[]=restored?value.rows:Object.entries(value.tables??{}).map(([table,n])=>({
        table:table.replaceAll('"',""),source:Number(n),restored:null,result:"미검증"
      }));
      if(!Array.isArray(entries)||!entries.length||entries.length>500||!entries.every(r=>typeof r.table==="string" &&
        (r.source===null||Number.isSafeInteger(r.source)) && (r.restored===null||Number.isSafeInteger(r.restored))&&
        ["정상","불일치","미검증","확인 필요"].includes(r.result)))throw new Error();
      setReport({archive:String(value.archive||file.name),time:String(value.checkedAt||value.snapshotAt||""),
        schema:restored?String(value.schema):"미검증",verified:restored&&value.schema==="정상"&&entries.every(e=>e.result==="정상"&&e.source===e.restored),rows:entries});
    }catch{setError("백업 프로그램에서 만든 검증 JSON 또는 dump.json 파일을 선택하세요.");}
  }
  return <section>
    <div className="report-note"><strong>백업 프로그램의 복원 검증 결과 확인</strong>
      <p>검증결과 폴더의 verification.json을 선택하세요. 원본 dump.json은 백업 건수만 표시합니다. 파일은 이 브라우저에서만 읽습니다.</p>
      <input type="file" aria-label="백업 검증 결과" accept=".json" onChange={e=>read(e.target.files?.[0])}/>
      <p>실제 복원 검사와 검증 엑셀 생성은 백업 담당 PC에서 진행합니다. 이 화면은 저장된 결과를 표시합니다.</p>
    </div>
    {error&&<p role="alert" className="export-filter-error">{error}</p>}
    {report&&<><div className="report-note"><strong>{report.verified?"정상 · 복원 검증 완료":"확인 필요"}</strong> · 구조 {report.schema} · {report.archive} · {report.time}</div>
    <div className="table-wrap"><table className="data-table"><thead><tr>{["테이블","백업 당시","복원 결과","차이","검증 결과"].map(s=><th key={s}>{s}</th>)}</tr></thead>
    <tbody>{report.rows.map(r=><tr key={r.table}><td>{r.table}</td><td>{r.source??"-"}</td><td>{r.restored??"-"}</td>
      <td>{r.restored===null||r.source===null?"-":r.restored-r.source}</td>
      <td style={{color:r.result==="정상"?"var(--ok)":r.result==="불일치"?"var(--danger)":"var(--warning)"}}>{r.result}</td></tr>)}</tbody></table></div></>}
  </section>;
}
