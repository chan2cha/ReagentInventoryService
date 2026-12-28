import { readFileSync, mkdirSync, appendFileSync, existsSync } from "node:fs";
import { dirname,join,basename } from "node:path";
import { archives, dateOf, sync, verify, destination } from "./storage.mjs";
import { connection, runBackup, filename } from "./backup-supabase.mjs";

const cmd=process.argv[2];
const local=dirname(filename);
const log=join("state","jobs.jsonl");
let stage="CONFIG";
const messages={CONFIG:"설정 및 접속 정보 확인",DB:"DB 백업 실패",LOCAL:"로컬 파일 확인 필요",NAS:"NAS 연결·용량·복사본 확인 필요",OK:"정상 완료"};
function record(result) {
  const event={at:new Date(),cmd,stage,...result};
  appendFileSync(log,JSON.stringify(event)+"\n");
}
try {
  if (!["check","run","auto","sync","status"].includes(cmd) || process.argv.length!==3) throw new Error();
  if(cmd==="check") {
    if(!process.env.SUPABASE_BACKUP_URL) throw new Error();
    connection(false);
  } else {
    const config=JSON.parse(readFileSync("state/config.json","utf8").replace(/^\uFEFF/,""));
    mkdirSync(local,{recursive:true});
    stage="LOCAL";
    let latest=archives(local).at(-1);
    if(cmd==="status") {
      console.log("로컬 백업 폴더",local,"\nNAS 경로",config.nas,"\n일간 보관일",config.days);
      if(existsSync(log)) {
        const last=JSON.parse(readFileSync(log,"utf8").trim().split("\n").at(-1));
        console.log("최근 작업",new Date(last.at).toLocaleString("ko-KR"),messages[last.stage],last.code||"");
        if(last.stage!=="OK") process.exitCode=1;
      }
      if(!latest) throw Object.assign(new Error(),{code:"EMPTY"});
      const d=await verify(join(local,latest));
      console.log("최근 백업",latest);
      const age=Date.now()-dateOf(latest);
      if(age<0 || age>26*3600000) { console.error("백업 시각 확인 필요"); process.exitCode=1; }
      stage="NAS";
      const remote=join(destination(config),"daily");
      const pairs=new Set(archives(remote));
      const missing=archives(local).filter(n=>!pairs.has(n));
      console.log("미복사 파일",missing.length);
      await verify(join(remote,latest),d);
      if(missing.length) process.exitCode=1;
      console.log("최근 로컬 및 NAS 백업 SHA-256 일치");
    } else {
      let today=false;
      if(cmd==="auto" && latest && dateOf(latest).toDateString()===new Date().toDateString()) {
        try { await verify(join(local,latest)); today=true; } catch { today=false; }
      }
      if(cmd==="run" || (cmd==="auto" && !today)) {
        stage="DB";
        if(!process.env.SUPABASE_BACKUP_URL) throw new Error();
        await runBackup(connection(false),false);
        latest=basename(filename);
        stage="LOCAL";
        await verify(filename);
      }
      stage="NAS";
      const result=await sync(local,config);
      console.log("NAS 신규 전송",result.sent,"일간 정리",result.removed);
      if(result.stale) { stage="LOCAL"; throw new Error(); }
      stage="OK";
      record({latest,...result});
      console.log(messages.OK);
    }
  }
} catch(e) {
  const code=e.code||"CHECK";
  if(process.env.REAGENT_BACKUP_GUI==="1") {
    console.log(code==="EMPTY" ? "아직 백업 파일이 없습니다. 지금 백업을 눌러 첫 백업을 만들어 주세요." : messages[stage]+" "+code);
  } else console.error(messages[stage],code);
  if(cmd!=="status" && cmd!=="check") record({code});
  process.exitCode=1;
}
