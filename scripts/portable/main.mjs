import { readFileSync, mkdirSync, appendFileSync, existsSync } from "node:fs";
import { dirname,join,basename } from "node:path";
import { archives, dateOf, sync, verify, destination, monthlyStatus, retention } from "./storage.mjs";
import { connection, runBackup, filename } from "./backup-supabase.mjs";
import {generateReports,reportDir} from "./backup-reports.mjs";
import {syncReports} from "./report-storage.mjs";

const cmd=process.argv[2];
const local=dirname(filename);
const log=join("state","jobs.jsonl");
let stage="CONFIG";
const messages={CONFIG:"설정 및 접속 정보 확인",DB:"DB 백업 실패",LOCAL:"로컬 파일 확인 필요",REPORT:"복원 검증 또는 엑셀 생성 실패",NAS:"NAS 연결·용량·복사본 확인 필요",OK:"정상 완료"};
function record(result) {
  const event={at:new Date(),cmd,stage,...result};
  appendFileSync(log,JSON.stringify(event)+"\n");
}
try {
  if (!["check","run","auto","sync","status","monthly"].includes(cmd) || process.argv.length!==3) throw new Error();
  if(cmd==="check") {
    if(!process.env.SUPABASE_BACKUP_URL) throw new Error();
    connection(false);
  } else {
    const config=JSON.parse(readFileSync("state/config.json","utf8").replace(/^\uFEFF/,""));
    mkdirSync(local,{recursive:true});
    stage="LOCAL";
    let latest=archives(local).at(-1);
    if(cmd==="monthly"){
      stage="NAS";
      const rows=await monthlyStatus(local,config);
      console.log("NAS 월간 현황  ·  최근 "+retention(config)+"개월  ·  정상 "+rows.filter(r=>r.status==="정상").length+"건");
      console.log("이번 달은 다음 달 첫 백업 후 확정됩니다.");
      for(const {period,status,name} of rows){
        const date=name?dateOf(name).toLocaleString("sv-SE").slice(0,16):"";
        console.log(period+"     "+status+"     "+date);
      }
      if(rows.some(r=>!["정상","백업 없음"].includes(r.status)))process.exitCode=1;
    } else if(cmd==="status") {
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
      if(existsSync(reportDir(join(local,latest)))) {
        await syncReports(local,destination(config),latest,{digest:d},"daily",true);
        console.log("검증 및 업무자료 사본 일치");
      } else console.log("기존 백업 · 검증 엑셀 없음");
      if(missing.length) process.exitCode=1;
      console.log("최근 로컬 및 NAS 백업 SHA-256 일치");
      console.log("NAS 월간 보관",retention(config)+"개월 · 월간 현황에서 월별 파일을 확인하세요.");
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
      stage="REPORT";
      let failed;
      for(const name of archives(local).reverse()){
        const path=join(local,name);
        try {
          const meta=JSON.parse(readFileSync(path+".json","utf8"));
          if((name===latest||meta.hashes)&&!existsSync(reportDir(path))) await generateReports(path);
        } catch(error){failed=error;}
      }
      stage="NAS";
      const result=await sync(local,config,new Date(),!failed);
      if(failed){ stage="REPORT"; throw failed; }
      console.log("NAS 신규 전송",result.sent,"일간 정리",result.removed);
      console.log("월간 추가",result.monthlyAdded,"월간 정리",result.monthlyRemoved,"보관",result.months+"개월");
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
  if(!["status","monthly","check"].includes(cmd)) record({code});
  process.exitCode=1;
}
