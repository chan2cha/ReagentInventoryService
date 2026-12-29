import {createHash,randomUUID,randomBytes} from "node:crypto";
import {mkdirSync,writeFileSync,renameSync} from "node:fs";
import {join,basename} from "node:path";
import {backup,connection,tool} from "../backup-supabase.mjs";
import {verify as checksum} from "../portable/storage.mjs";
import {ensure,read,home,withSource,capture,use,valid,dbName} from "./archive.mjs";
import {plan,snapshot,insertMissing} from "./repair.mjs";
import {project} from "./transfer.mjs";

const hash=value=>createHash("sha256").update(JSON.stringify(value)).digest("hex");
const digest=x=>hash([x.schemaHash,Object.keys(x.tables).sort().map(k=>[k,x.tables[k],x.hashes[k]])]);
const minutes=15;
const emergency=join(home,"emergency");
const selection=q=>[q.kind,q.value,q.warehouse||"",q.reason];
const fileName=()=>"public_"+new Date().toISOString().replace(/\D/g,"")+"_"+randomBytes(4).toString("hex")+".dump";
const checkTarget=config=>{
  if(config.host==="127.0.0.1"&&config.port===55432&&dbName.test(config.database))return config.database;
  ensure(config.port===5432&&config.database==="postgres"&&config.ssl?.rejectUnauthorized,"대상 DB 설정이 잘못되었습니다.");
  return project(config);
};
function validate(q,config){
  const ref=checkTarget(config);
  ensure(q.project===ref,"입력한 프로젝트 ID와 설정된 대상이 다릅니다.");
  ensure(q.paused===true&&q.trusted===true,"업무 중단 및 백업 출처 확인이 필요합니다.");
  ensure(["주문","출고","재고"].includes(q.kind)&&q.value?.trim()&&
    (q.kind!=="재고"||q.warehouse?.trim())&&q.reason?.trim().length>=3&&q.reason.length<=200,
    "항목과 사유(3~200자)를 확인하세요.");
  return ref;
}
function summarize(additions){
  return additions.map(({table,row})=>{
    const key=row.orderNo||row.id||row.reagentLotId+" / "+row.warehouse;
    const fields=["orderNo","orderId","allergenId","shipmentId","reagentLotId","warehouse","quantity","status","type","confirmedQuantity","refId","byteSize"];
    const after=fields.filter(k=>row[k]!=null).map(k=>k+"="+row[k]).join(" · ");
    return {table,key,before:"없음",after:after||"행 추가",result:"추가"};
  });
}
async function assess(db,source,baseline,q){
  const before=await capture(db);
  ensure(before.schemaHash===source.meta.schemaHash,"스키마가 다릅니다. 마이그레이션 이력을 확인하세요.");
  ensure(digest(before)===baseline,"긴급 백업 후 대상이 변경됐습니다. 다시 사전점검하세요.");
  const current=await snapshot(db);
  const additions=plan(source.data,current,q.kind,q.value,q.warehouse);
  ensure(additions.length,"선택한 항목에 누락된 행이 없습니다.");
  const references=await db.query("SELECT count(*)::int AS n FROM pg_trigger WHERE NOT tgisinternal AND tgrelid IN (SELECT oid FROM pg_class WHERE relnamespace='public'::regnamespace)");
  ensure(references.rows[0].n===0,"사용자 정의 트리거가 있어 자동 복구를 중단했습니다.");
  const details=summarize(additions);
  const rows=Object.entries(Object.groupBy(additions,x=>x.table)).map(([name,items])=>{
    const original=Number(before.tables['"'+name+'"']);
    return {table:name,source:original,restored:original+items.length,result:"+"+items.length};
  });
  return {additions,rows,details};
}
async function applyRows(db,source,q,changes){
  await insertMissing(db,changes.additions);
  await db.query("SET CONSTRAINTS ALL IMMEDIATE");
  ensure(!plan(source.data,await snapshot(db),q.kind,q.value,q.warehouse).length,"복구 후 연관 데이터 검증 실패");
  return digest(await capture(db));
}
export async function sourceData(src,meta){
  ensure(meta.hashes&&meta.schemaHash&&meta.snapshotAt&&Object.keys(meta.tables).length>0&&Object.keys(meta.tables).every(n=>meta.hashes[n]),"모든 테이블 해시와 백업 시각이 있는 백업만 지원합니다.");
  const actual=await capture(src);
  ensure(digest(meta)===digest(actual),"복원 원본이 변경되었습니다.");
  return {data:await snapshot(src),meta};
}

// Prepare against a disposable restore of the emergency backup. No live writes here.
export async function prepare(config,source,q,info,dir=emergency){
  const ref=validate(q,config);
  const id=randomUUID(),folder=join(dir,id);
  mkdirSync(folder,{recursive:true,mode:0o700});
  const path=join(folder,fileName());
  info.emergency=path;
  await backup(config,path);
  const meta=read(path+".json");
  await checksum(path,meta.sha256);
  ensure(Date.parse(source.meta.snapshotAt)<=Date.parse(meta.snapshotAt),"원본 백업 시각이 대상보다 늦습니다.");
  const baseline=digest(meta);
  const {rows,details,expected}=await withSource(path,async db=>{
    await db.query("BEGIN");
    try{
      const changes=await assess(db,source,baseline,q);
      const expected=await applyRows(db,source,q,changes);
      return {...changes,expected};
    }finally{await db.query("ROLLBACK")}
  });
  const challenge=randomBytes(4).toString("hex").toUpperCase();
  const ticket={ref,sha:source.meta.sha256,selection:selection(q),before:baseline,expected,
    archive:basename(path),checksum:meta.sha256,challenge,expires:Date.now()+minutes*60000};
  const json=JSON.stringify(ticket);
  writeFileSync(join(folder,"pending.json"),json,{flag:"wx",mode:0o600});
  return {ticket:id,token:hash(json),challenge,rows,details,
    message:"긴급 백업 및 로컬 시험 복구 정상 · 추가 예정 "+details.length+"건 · 승인 유효 시간 "+minutes+"분"};
}
export async function approve(config,source,q,info,dir=emergency){
  const ref=validate(q,config);
  ensure(/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(q.ticket),"사전점검을 다시 실행하세요.");
  const folder=join(dir,q.ticket),pending=join(folder,"pending.json");
  const t=read(pending);
  ensure(hash(JSON.stringify(t))===q.token&&t.ref===ref&&t.sha===source.meta.sha256&&
    hash(t.selection)===hash(selection(q))&&valid.test(t.archive)&&t.expires>Date.now(),
    "승인이 만료되었거나 복구 조건이 변경되었습니다.");
  ensure(q.confirmed===true&&q.approval==="복구 "+t.challenge,"승인 문구와 최종 확인이 필요합니다.");
  info.emergency=join(folder,t.archive);
  await checksum(info.emergency,t.checksum);
  ensure(digest(read(info.emergency+".json"))===t.before,"긴급 백업 정보가 변경되었습니다.");
  tool("pg_restore",["--list",info.emergency]);
  // Atomic consumption makes concurrent or repeated approvals fail closed.
  renameSync(pending,join(folder,"used.json"));
  return use(config,db=>commitRecovery(db,source,q,t,info));
}
export async function commitRecovery(db,source,q,t,info){
  const lockTables=Object.keys(source.meta.tables).sort();
  ensure(lockTables.every(n=>/^("[A-Za-z]+"|_prisma_migrations)$/.test(n)),"지원하지 않는 테이블입니다.");
  await db.query("BEGIN ISOLATION LEVEL REPEATABLE READ");
  let committing=false;
  try{
    await db.query("SET LOCAL statement_timeout='45s'; SET LOCAL lock_timeout='2s'; SET LOCAL idle_in_transaction_session_timeout='60s'");
    await db.query("LOCK TABLE "+lockTables.map(t=>"public."+t).join(",")+" IN SHARE ROW EXCLUSIVE MODE NOWAIT");
    ensure(t.expires>Date.now(),"승인 시간이 지났습니다.");
    const changes=await assess(db,source,t.before,q);
    info.changes=changes.details.length;
    const actual=await applyRows(db,source,q,changes);
    ensure(actual===t.expected,"시험 복구와 결과가 다릅니다.");
    committing=true;
    const result=await db.query("COMMIT");
    ensure(result.command==="COMMIT","커밋 상태를 확인하세요.");
    info.outcome="커밋 확인";
    return {rows:changes.rows,details:changes.details,message:"선택 복구 완료 · "+info.changes+"건 추가 · 전체 해시 검증 정상"};
  }catch(e){
    const rolled=await db.query("ROLLBACK").then(r=>r.command==="ROLLBACK").catch(()=>false);
    info.outcome=!committing&&rolled?"롤백 확인":"결과 미확정 · 재시도 전 DB 확인 필요";
    throw e;
  }
}
export async function operation(src,meta,q,info){
  const config=connection(false);
  ensure(project(config)===q.project,"운영 프로젝트 ID를 확인하세요.");
  const source=await sourceData(src,meta);
  return q.mode==="preflight"?prepare(config,source,q,info):approve(config,source,q,info);
}
