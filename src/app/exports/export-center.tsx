"use client";

import { useRef, useState } from "react";
import { Download, Search } from "lucide-react";
import type { WarehouseOption } from "@/domain/warehouse";
import { catalog, koreaTime } from "@/lib/reports/catalog.mjs";
import { FilteredPair } from "./filtered-pair";
import { VerificationPanel } from "./verification-panel";
import { contentDispositionFileName } from "./export-download-button";

type Row = Record<string,string|number|null>;
type Preview = { rows: Row[]; stats:Row[]; stamp:string; parts:number; digest:string; environment:string };
const empty = {q:"",warehouse:"",from:"",to:"",date:"",scope:"",status:""};
const tabs = ["업무별 내보내기","전체 업무자료","백업 검증","재고·이력 통합"];
function Grid({rows}:{rows:Row[]}) {
  if(!rows.length) return <p className="report-note">조회 조건에 맞는 자료가 없습니다.</p>;
  const keys=Object.keys(rows[0]);
  return <div className="table-wrap"><table className="data-table">
    <thead><tr>{keys.map(k=><th key={k}>{k}</th>)}</tr></thead>
    <tbody>{rows.map((r,i)=><tr key={i}>{keys.map(k=><td key={k} title={String(r[k]??"")}>{typeof r[k]==="number"?r[k].toLocaleString("ko-KR"):r[k]||"-"}</td>)}</tr>)}</tbody>
  </table></div>;
}
export function ExportCenter({warehouses,allowed,admin}:{warehouses:readonly WarehouseOption[];allowed:string[];admin:boolean}) {
  const options=catalog.filter(c=>allowed.includes(c.key));
  const [tab,setTab]=useState(0);
  const [key,setKey]=useState("inventory");
  const [filters,set]=useState(empty);
  const [result,show]=useState<Preview>();
  const [busy,wait]=useState(false);
  const [message,notify]=useState("");
  const pending=useRef(false);
  const def=options.find(d=>d.key===key)!;
  const all=tab===1;
  const invalid=Boolean(filters.from && filters.to && filters.from>filters.to);
  function reset(values=empty) {set(values);show(undefined);notify("");}
  function field(name:keyof typeof empty) {
    return {value:filters[name],onChange:(e:{target:{value:string}})=>reset({...filters,[name]:e.target.value})};
  }
  function period(n:number) {
    const now=koreaTime(new Date()).slice(0,10);
    const d=new Date(now);
    const start=new Date(Date.UTC(d.getUTCFullYear(),n===2?0:d.getUTCMonth()-(n===1?1:0),1));
    reset({...filters,from:n===3?"":start.toISOString().slice(0,10),to:n===3?"":n===1?new Date(Date.parse(now.slice(0,7)+"-01")-86400000).toISOString().slice(0,10):now});
  }
  async function request(part=0) {
    if(pending.current || invalid)return;
    pending.current=true;wait(true);notify("");
    try {
      const params=new URLSearchParams({dataset:all?"all":key});
      if(!all)for(const [k,v] of Object.entries(filters))if(v.trim())params.set(k,v.trim());
      if(part && result){params.set("part",String(part));params.set("digest",result.digest);}
      const r=await fetch("/api/exports/business?"+params,{cache:"no-store"});
      if(!r.ok)throw new Error((await r.json()).message);
      if(!part) {show(await r.json());return;}
      const link=document.createElement("a");
      link.download=contentDispositionFileName(r.headers.get("content-disposition"),"업무자료.xlsx");
      link.href=URL.createObjectURL(await r.blob());
      link.click(); setTimeout(()=>URL.revokeObjectURL(link.href),5000);
    }catch(e){notify(e instanceof Error?e.message:"자료를 가져오지 못했습니다.");}
    finally{pending.current=false;wait(false);}
  }
  return <div className="panel report-center">
    <nav className="shipment-order-tabs" aria-label="내보내기 방식">{tabs.map((title,i)=>
      <button key={title} disabled={busy} aria-current={tab===i?"page":undefined} onClick={()=>{setTab(i);reset();}}>{title}</button>)}</nav>
    {tab===3?<FilteredPair warehouses={warehouses}/>:tab===2?<VerificationPanel/>:<>
    <form onSubmit={e=>{e.preventDefault();void request();}}>
      <fieldset disabled={busy} className="report-filters">
        {all?<div className="report-wide"><strong>전체 업무자료 · 종합현황과 상세 {options.length}종</strong>
          <p>{admin?"기간과 필터 제한 없이 품절·비활성·취소 자료를 포함합니다.":"권한이 있는 업무만 포함하며 출고예정 취소내역은 제외합니다."} 주문 이미지는 첨부 여부와 파일명만 제공합니다.</p>
          <div className="export-selection-summary">{options.map(c=><span key={c.key}>{c.title}</span>)}</div></div>:<>
        <label>자료 구분<select value={key} onChange={e=>{setKey(e.target.value);reset();}}>{options.map(c=><option key={c.key} value={c.key}>{c.title}</option>)}</select></label>
        <label className="report-query">검색어<input type="search" {...field("q")} maxLength={200} placeholder="표시 항목에서 검색"/></label>
        {key==="inventory"&&<label>재고 범위<select {...field("scope")}><option value="">전체 (비활성 포함)</option><option value="active">활성 · 품절 포함</option><option value="stock">보유 재고만</option></select></label>}
        {!!def.statuses.length&&<label>{key==="movements"?"이동 구분":"상태"}<select {...field("status")}><option value="">전체</option>{def.statuses.filter(s=>admin||key!=="pending"||s!=="취소").map(s=><option key={s}>{s}</option>)}</select></label>}
        {def.warehouse&&<label>창고<select {...field("warehouse")}><option value="">전체 창고</option>{warehouses.map(w=><option key={w.code} value={w.code}>{w.name}</option>)}</select></label>}
        {!!def.dates.length&&<>
          <label>날짜 기준<select {...field("date")} value={filters.date||def.dates[0]}>{def.dates.map(d=><option key={d}>{d}</option>)}</select></label>
          <label>시작일<input type="date" {...field("from")} max={filters.to||undefined}/></label>
          <label>종료일<input type="date" {...field("to")} min={filters.from||undefined}/></label>
          <div className="report-period">{["이번 달","지난달","올해","전체 기간"].map((s,i)=><button type="button" className="secondary-button" key={s} onClick={()=>period(i)}>{s}</button>)}</div>
        </>}</>}
        <div className="report-actions">{!all&&<button type="button" className="secondary-button" onClick={()=>reset()}>초기화</button>}
          <button className="primary-button" disabled={invalid} type="submit"><Search size={15}/>{busy?"처리 중…":"조회"}</button></div>
      </fieldset>
    </form>
    {invalid||message?<p role="alert" className="export-filter-error">{invalid?"종료일은 시작일 이후로 선택하세요.":message}</p>:null}
    {result?<><div className="report-head"><strong>{result.environment} · {result.stamp} KST</strong>
      <div className="report-actions">{Array.from({length:result.parts},(_,i)=><button key={i} disabled={busy} className="primary-button" onClick={()=>request(i+1)}><Download size={15}/>엑셀 다운로드{result.parts>1?" "+(i+1)+"/"+result.parts:""}</button>)}</div>
    </div><Grid rows={result.stats}/>
    {!all&&<><h3 className="report-note">조회 결과 미리보기 · 최대 10행</h3><Grid rows={result.rows}/></>}
    {result.parts>1&&<p className="report-note">파일 크기에 따라 나눴습니다. 각 번호를 한 번씩 내려받으세요.</p>}</>
    :<p className="report-note">{all?"전체 자료를 조회한 뒤 시트별 건수를 확인하세요.":"조회하면 건수와 수량, 상세 내역을 확인한 뒤 엑셀로 받을 수 있습니다."}</p>}
    </>}
  </div>;
}
