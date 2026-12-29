import { createHash, randomUUID } from "node:crypto";
import { createReadStream, existsSync, lstatSync, readFileSync, readdirSync, mkdirSync,
  copyFileSync, constants, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {syncReports,removeReports,verifyReports} from "./report-storage.mjs";

const pattern = /^public_\d{17}_[a-f0-9]{8}\.dump$/;
const day = 86400000;
export function dateOf(name) {
  const s = name.slice(7,24);
  return new Date(Date.UTC(+s.slice(0,4), +s.slice(4,6)-1, +s.slice(6,8), +s.slice(8,10),
    +s.slice(10,12), +s.slice(12,14), +s.slice(14)));
}
export function archives(dir) {
  return readdirSync(dir).filter(n => pattern.test(n) && existsSync(join(dir,n+".json"))).sort();
}
function requireValid(ok, reason="INTEGRITY") {
  if (!ok) throw Object.assign(new Error(reason), {code:reason});
}
function folder(dir) {
  if (!existsSync(dir)) mkdirSync(dir);
  requireValid(lstatSync(dir).isDirectory(),"UNSAFE_FOLDER");
}
async function hash(file) {
  requireValid(lstatSync(file).isFile());
  const h = createHash("sha256");
  for await (const chunk of createReadStream(file)) h.update(chunk);
  return h.digest("hex");
}
export async function verify(file, expected) {
  requireValid(lstatSync(file+".json").isFile());
  const meta=JSON.parse(readFileSync(file+".json","utf8"));
  requireValid(meta.rehearsal===false && meta.tables?.['"Order"'] && meta.tables?.['"Shipment"']
    && meta.bytes>0 && lstatSync(file).size===meta.bytes && (!expected || expected===meta.sha256)
    && await hash(file)===meta.sha256);
  return meta.sha256;
}
async function mirror(file,to,digest) {
  // Never overwrite a conflicting backup. A missing half of a pair can be completed.
  for(const suffix of ["",".json"]) {
    const target=to+suffix;
    const expected=suffix ? await hash(file+suffix) : digest;
    if (existsSync(target)) {
      requireValid(await hash(target)===expected,"COPY_CONFLICT");
      continue;
    }
    const tmp=target+"."+randomUUID()+".partial";
    try {
      copyFileSync(file+suffix,tmp,constants.COPYFILE_EXCL);
      requireValid(await hash(tmp)===expected);
      renameSync(tmp,target);
    } finally {
      if(existsSync(tmp)) unlinkSync(tmp);
    }
  }
  await verify(to,digest);
}
function save(path,data) {
  const tmp=path+"."+randomUUID();
  writeFileSync(tmp,JSON.stringify(data,null,2),{flag:"wx"});
  renameSync(tmp,path);
}
function month(date) { return date.getFullYear()*12+date.getMonth(); }
function periodOf(name){return month(dateOf(name))}
function periodLabel(m){return Math.floor(m/12)+"-"+String(m%12+1).padStart(2,"0")}
export function retention(config){
  const months=config.months===undefined?12:config.months;
  requireValid([12,24,36].includes(months),"CONFIG");
  return months;
}
export function destination(config) {
  retention(config);
  requireValid(/^[a-f0-9-]{36}$/.test(config.id) && Number.isInteger(config.days)
    && config.days>=30 && config.days<=3650,"CONFIG");
  requireValid(lstatSync(config.nas,{throwIfNoEntry:false})?.isDirectory(),"NAS_OFFLINE");
  return join(config.nas,"ReagentBackup-"+config.id);
}
function ledgerFor(local,config){
  const path=join(dirname(local),config.id+".json");
  const state=existsSync(path)?JSON.parse(readFileSync(path,"utf8")):{};
  for(const [name,entry] of Object.entries(state)){
    requireValid(pattern.test(name)&&/^[a-f0-9]{64}$/.test(entry.digest),"LEDGER");
  }
  return {path,state};
}
async function checkMonthly(root,name,entry){
  await verify(join(root,"monthly",name),entry.digest);
  await verifyReports(root,name,entry,"monthly");
}
export async function monthlyStatus(local,config,now=new Date()){
  const root=destination(config),dir=join(root,"monthly");
  const {state}=ledgerFor(local,config);
  const current=month(now),months=retention(config);
  const files=archives(local);
  if(existsSync(root))requireValid(lstatSync(root).isDirectory(),"UNSAFE_FOLDER");
  if(existsSync(dir))requireValid(lstatSync(dir).isDirectory(),"UNSAFE_FOLDER");
  const disk=existsSync(dir)?readdirSync(dir).filter(n=>pattern.test(n)):[];
  const tracked=Object.keys(state).filter(n=>state[n].monthly);
  const rows=[];
  for(let i=1;i<=months;i++){
    const m=current-i;
    const candidates=[...new Set([...tracked,...disk])].filter(n=>periodOf(n)===m).sort();
    const available=files.filter(n=>periodOf(n)===m).at(-1);
    const name=candidates.at(-1);
    let status=available?"확정 대기":"백업 없음";
    if(name){
      try{
        requireValid(state[name]?.monthly&&!state[name].expiring);
        await checkMonthly(root,name,state[name]);
        status=candidates.length>1?"중복 확인":available&&available>name?"갱신 대기":"정상";
      }catch{status="파일 확인 필요"}
    }
    rows.push({period:periodLabel(m),status,name});
  }
  return rows;
}
export async function sync(local,config,now=new Date(),allowPrune=true) {
  const names=archives(local);
  requireValid(names.length,"EMPTY");
  const root=destination(config);
  const daily=join(root,"daily"), monthly=join(root,"monthly");
  for(const dir of [root,daily,monthly]) folder(dir);
  const {path:ledger,state}=ledgerFor(local,config);
  const current=month(now),months=retention(config);
  const newest=names.at(-1);
  const stale=now-dateOf(newest)>26*3600000;
  const eligible=m=>m<current && current-m<=months;
  let sent=0,removed=0,monthlyAdded=0,monthlyRemoved=0;
  const selected=new Map(),failures=[];
  let currentReady=false;
  // A retained monthly copy can be newer than any remaining local file.
  for(const [name,entry] of Object.entries(state)){
    const m=periodOf(name);
    if(entry.monthly&&!entry.expiring&&eligible(m)&&name>(selected.get(m)||""))selected.set(m,name);
  }
  for(const name of names){
    const date=dateOf(name);
    requireValid(Number.isFinite(+date) && date<=now,"CLOCK");
  }
  for(const name of names.toReversed()){
    try{
      const src=join(local,name),dst=join(daily,name);
      const d=await verify(src,state[name]?.digest);
      if(!existsSync(dst)||!existsSync(dst+".json"))sent++;
      await mirror(src,dst,d);
      const entry=state[name]??={digest:d};
      await syncReports(local,root,name,entry,"daily");
      const m=periodOf(name);
      if(name===newest&&m===current)currentReady=true;
      if(eligible(m)&&!entry.pruning&&!entry.expiring&&name>=(selected.get(m)||"")){
        // Old DB-only archives remain supported. Data with evidence requires verified reports.
        requireValid(entry.reports||!JSON.parse(readFileSync(src+".json","utf8")).hashes,"REPORT_INTEGRITY");
        selected.set(m,name);
      }
    }catch(e){failures.push(e)}
  }
  // Finalize only after a backup in the new month, never on the last morning.
  if(currentReady&&!stale){
    for(const name of selected.values()){
      const entry=state[name];
      try{
        if(!entry.dailyExpired&&!entry.pruning){
          await mirror(join(local,name),join(monthly,name),entry.digest);
          await syncReports(local,root,name,entry,"monthly");
        }
        await checkMonthly(root,name,entry);
        if(!entry.monthly)monthlyAdded++;
        entry.monthly=true;
      }catch(e){failures.push(e)}
    }
  }
  save(ledger,state);
  if(failures.length)throw failures[0];
  const result=()=>({sent,removed,monthlyAdded,monthlyRemoved,months,...(stale?{stale:true}:{})});
  if(!allowPrune||stale||periodOf(newest)!==current)return result();
  // Preflight old managed copies before deleting anything. Never touch unrelated files.
  const retire=[];
  for(const [name,entry] of Object.entries(state)){
    const m=periodOf(name);
    if(!entry.monthly||m>=current)continue;
    if(entry.expiring||!eligible(m)||selected.get(m)!==name){
      if(!entry.expiring)await checkMonthly(root,name,entry);
      retire.push(name);
    }
  }
  for(const name of retire){
    const entry=state[name];
    entry.expiring=true;
    save(ledger,state);
    await removePair(join(monthly,name),entry.digest);
    await removeReports(root,name,entry,"monthly");
    delete entry.monthly;
    delete entry.expiring;
    if(entry.dailyExpired)delete state[name];
    monthlyRemoved++;
    save(ledger,state);
  }
  for(const [name,entry] of Object.entries(state)){
    if(entry.dailyExpired||name===newest)continue;
    if(!entry.pruning&&now-dateOf(name)<config.days*day)continue;
    if(!entry.pruning){
      await verify(join(daily,name),entry.digest);
      entry.pruning=true;
      save(ledger,state);
    }
    for(const dir of [local,daily])await removePair(join(dir,name),entry.digest);
    await removeReports(root,name,entry,"daily");
    await removeReports(local,name,entry,null);
    entry.dailyExpired=true;
    delete entry.pruning;
    if(!entry.monthly)delete state[name];
    removed++;
    save(ledger,state);
  }
  return result();
}
async function removePair(path,digest) {
  if(existsSync(path)) {
    await verify(path,digest);
    unlinkSync(path);
  }
  if(existsSync(path+".json")) {
    requireValid(lstatSync(path+".json").isFile() && JSON.parse(readFileSync(path+".json","utf8")).sha256===digest);
    unlinkSync(path+".json");
  }
}
