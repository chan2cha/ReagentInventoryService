import {execFileSync} from "node:child_process";
import {randomUUID} from "node:crypto";
import {appendFileSync,existsSync,readFileSync} from "node:fs";
import {createServer} from "node:net";
import {basename,join} from "node:path";
import ExcelJS from "exceljs";
import {home,read,scan,staged,withSource,inDb,use,ensure,dbName,local} from "./archive.mjs";
import {connection,verify} from "../backup-supabase.mjs";
import {repair} from "./repair.mjs";
import {differences,publish} from "./transfer.mjs";
import {refresh} from "../local-qa.mjs";
import {operation} from "./operations.mjs";

const names={verify:"무결성 검사",restore:"로컬 복원",qa:"QA 복원",compare:"로컬 비교",live:"운영 비교",preview:"복구 미리보기",repair:"선택 복구",publish:"신규 Supabase"};
Object.assign(names,{preflight:"운영 긴급 백업 및 사전점검",apply:"운영 선택 복구",checklist:"운영 전환 점검"});
const checklist=["업무 입력 중단 및 기존 연결 정보 보관","긴급 백업과 복원 검증 결과 확인","복구 대상·Prisma 이력·접근 권한 확인","Vercel Production의 DATABASE_URL · DIRECT_URL 확인","재배포 및 로그인·주문·출고·재고 확인","개발 PC와 회사 NAS 백업 접속 정보 확인","즉시 백업 검증 및 다음 오전 9시 예약 확인","업무 재개 안내 및 기존 DB 보존 확인"];
const log=join(home,"history.jsonl");
const events=()=>existsSync(log)?readFileSync(log,"utf8").trim().split(/\r?\n/).filter(Boolean).map(s=>JSON.parse(s)).reverse():[];
const time=()=>new Date().toLocaleString("sv-SE",{timeZone:"Asia/Seoul"});
const record=data=>appendFileSync(log,JSON.stringify({time:time(),...data})+"\n",{mode:0o600});
const columns={time:"시각 (KST)",action:"작업",status:"상태",file:"백업 파일",database:"결과 DB",target:"비교·복구 기준",selection:"선택 항목",message:"결과",sha:"SHA-256",table:"테이블",source:"백업",restored:"대상",result:"검증 결과",key:"식별값",report:"보고서"};
Object.assign(columns,{operator:"작업 계정",reason:"복구 사유",emergency:"긴급 백업",outcome:"트랜잭션 결과",changes:"추가 시도 건수",before:"변경 전",after:"변경 후",step:"전환 점검 항목",ticket:"점검 번호"});
async function excel(id,info,result){
  const wb=new ExcelJS.Workbook();
  function add(name,rows){
    if(!rows?.length)return;
    const ws=wb.addWorksheet(name,{views:[{state:"frozen",ySplit:1}]});
    const keys=Object.keys(columns).filter(k=>rows.some(r=>r[k]!=null));
    const headers=info.ticket?{...columns,source:"복구 전 건수",restored:info.outcome==="커밋 확인"?"복구 후 건수":"예상 건수"}:columns;
    ws.columns=keys.map(k=>({key:k,header:headers[k],width:["file","message","database","target","sha","key","report","step","after","emergency","reason","selection"].includes(k)?55:24}));
    ws.addRows(rows);
    for(const key of ["step","after","reason","message","emergency"])if(keys.includes(key))ws.getColumn(key).alignment={wrapText:true,vertical:"middle"};
    ws.getRow(1).eachCell(c=>{c.font={bold:true,color:{argb:"FFFFFFFF"}};c.fill={type:"pattern",pattern:"solid",fgColor:{argb:"FF24589E"}}});
    ws.autoFilter={from:"A1",to:{row:1,column:keys.length}};
  }
  add("작업 결과",[info]);add("테이블 검증",result.rows);add("변경 내역",result.details);
  add("운영 전환",result.checks);
  add("복원 이력",events().filter(x=>x.status!=="시작"));
  const path=join(home,id+".xlsx");
  await wb.xlsx.writeFile(path);
  return path;
}
async function run(q){
  const {mode,file,sha,target}=q;
  if(mode==="scan"){
    const history=events();
    return {files:scan(q.folder||local),history:history.slice(0,100),checklist,
      saved:history.filter(h=>h.action===names.checklist&&h.status==="성공").slice(0,100),
      targets:[...new Set(history.filter(h=>h.status==="성공"&&dbName.test(h.database)).map(h=>h.database))]};
  }
  if(mode==="history")return {report:await excel(randomUUID(),{time:time(),action:"복원 이력"},{}),message:"이력 엑셀 저장 완료"};
  ensure(Object.hasOwn(names,mode),"지원하지 않는 작업입니다.");
  const id=randomUUID();
  const production=["preflight","apply"].includes(mode);
  const info={id,action:names[mode],file:basename(file),sha,operator:process.env.USERNAME,
    target:["repair","preview","compare"].includes(mode)?target:undefined,
    selection:["repair","preview"].includes(mode)||production?[q.kind,q.value,q.warehouse].join(" "):undefined};
  if(production)Object.assign(info,{target:q.project,reason:q.reason,ticket:q.ticket});
  record({...info,status:"시작"});
  let result;
  try{
    if(mode==="checklist"){
      ensure(/^[a-z0-9]{20}$/.test(q.project)&&Array.isArray(q.steps)&&q.steps.length===checklist.length&&q.steps.every(v=>typeof v==="boolean"),"점검 대상 프로젝트 ID와 항목을 확인하세요.");
      Object.assign(info,{target:q.project,steps:q.steps});
      result={message:"전환 점검 저장 · "+q.steps.filter(Boolean).length+"/"+checklist.length+" 완료",
        checks:checklist.map((step,i)=>({step,result:q.steps[i]?"확인":"미확인"}))};
    }else result=await staged(file,sha,async(path,meta)=>{
      const strong=meta.hashes&&meta.schemaHash;
      if(mode==="verify")return {message:"크기 · SHA-256 · 아카이브 목록 일치"+(strong?"":" (구형 백업)"),rows:Object.entries(meta.tables).map(([table,source])=>({table,source}))};
      if(mode==="restore"||mode==="qa"){
        if(mode==="qa"){
          const available=await new Promise(done=>{
            const probe=createServer();
            probe.once("error",()=>done(false));
            probe.listen(3100,"127.0.0.1",()=>probe.close(()=>done(true)));
          });
          ensure(available,"3100 포트가 사용 중입니다. QA 서버를 종료하고 다시 실행하세요.");
        }
        let rows;
        const verified=check=>{rows=check.rows};
        const database=mode==="qa"?await refresh(basename(file),path,undefined,verified):(await verify(false,path,false,undefined,verified)).database;
        return {database,message:(strong?"구조·내용 일치":"구형 · 건수만 확인")+" / Prisma 정상"+(mode==="qa"?" · 테스트 계정 적용":""),rows};
      }
      if(["repair","preview","publish"].includes(mode))ensure(strong,"구형 백업은 선택 복구 및 원격 복원을 지원하지 않습니다.");
      if(["repair","preview","compare"].includes(mode))ensure(events().some(x=>x.status==="성공"&&x.database===target&&dbName.test(target)),"먼저 기준 백업을 로컬 복원하세요.");
      return withSource(path,async src=>{
        await src.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
        if(production)return operation(src,meta,q,info);
        if(mode==="compare")return inDb(target,db=>differences(src,db));
        if(mode==="live")return use({...connection(false),options:"-c default_transaction_read_only=on"},db=>differences(src,db));
        if(mode==="publish"){
          const check=await publish(src,path,meta,q);
          return {database:q.ref,rows:check.rows,message:"신규 DB 복원 및 검증 완료"};
        }
        return repair(src,target,{...q,preview:mode==="preview"});
      });
    });
  }catch(e){
    const message=e.safe?e.message:({INTEGRITY:"파일 크기 또는 해시 불일치",ENOENT:"파일 또는 도구 누락",ECONNREFUSED:"DB 연결 거절", "55006":"기준 DB의 다른 연결을 종료하세요.","55P03":"다른 쓰기 작업이 진행 중입니다. 업무 중단 후 다시 점검하세요.","23503":"관련 데이터가 누락됐습니다. 참조 관계를 확인하세요.","23505":"기존 행과 고유 키가 중복됩니다.","57014":"실행 시간이 초과됐습니다."}[e.code]||"실패 · 파일, DB 연결 및 스키마를 확인하세요. "+(e.code||e.name));
    const error=[info.outcome,message].filter(Boolean).join(" · ");
    const failed={...info,time:time(),status:info.outcome==="커밋 확인"?"반영 후 오류":"실패",message:error,report:id+".xlsx"};
    record(failed);
    const report=await excel(id,failed,{}).catch(()=>null);
    return {error,report,history:events().slice(0,100)};
  }
  if(result.ticket)info.ticket=result.ticket;
  const final={...info,time:time(),message:result.message,database:result.database,status:"성공",report:id+".xlsx"};
  record(final);
  try{result.report=await excel(id,final,result)}catch{result.message+=" · 엑셀 저장 실패";record({...final,status:"엑셀 실패"})}
  return {message:result.message,database:result.database,report:result.report,rows:result.rows,token:result.token,history:events().slice(0,100),
    ticket:result.ticket,challenge:result.challenge,details:production?result.details:undefined,
    saved:mode==="checklist"?events().filter(h=>h.action===names.checklist&&h.status==="성공").slice(0,100):undefined};
}
const send=value=>process.stdout.write(JSON.stringify(value));
console.log=()=>{};
try{
  const sid=execFileSync(join(process.env.SystemRoot,"System32/whoami.exe"),["/user","/fo","csv","/nh"],{windowsHide:true,encoding:"utf8"}).match(/S-1-5-[\d-]+/)?.[0];
  ensure(sid&&sid===read(join(home,"owner.json")).sid,"개발자 Windows 계정만 실행할 수 있습니다.");
  ensure(!process.env.SUPABASE_BACKUP_URL,"접속 주소 환경변수 재정의가 감지됐습니다.");
  const q=JSON.parse(Buffer.from(readFileSync(0,"ascii").trim(),"base64").toString());
  const result=await run(q);
  if(result.error)process.exitCode=1;
  send(result);
}catch(e){send({error:e.safe?e.message:"개발자 설정 또는 파일 경로를 확인하세요."});process.exitCode=1}

