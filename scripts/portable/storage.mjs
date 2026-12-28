import { createHash, randomUUID } from "node:crypto";
import { createReadStream, existsSync, lstatSync, readFileSync, readdirSync, mkdirSync,
  copyFileSync, constants, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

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
export function destination(config) {
  requireValid(/^[a-f0-9-]{36}$/.test(config.id) && Number.isInteger(config.days)
    && config.days>=30 && config.days<=3650,"CONFIG");
  requireValid(lstatSync(config.nas).isDirectory(),"NAS_OFFLINE");
  return join(config.nas,"ReagentBackup-"+config.id);
}
export async function sync(local,config,now=new Date()) {
  const names=archives(local);
  requireValid(names.length,"EMPTY");
  const root=destination(config);
  const daily=join(root,"daily"), monthly=join(root,"monthly");
  for(const dir of [root,daily,monthly]) folder(dir);
  const ledger=join(dirname(local),config.id+".json");
  const state=existsSync(ledger)?JSON.parse(readFileSync(ledger,"utf8")):{};
  let sent=0,removed=0;
  const selected=new Map();
  for(const name of names) {
    const date=dateOf(name);
    requireValid(Number.isFinite(+date) && date<=now,"CLOCK");
    if(now>=new Date(date.getFullYear(),date.getMonth()+1,0)) selected.set(month(date),name);
  }
  // Prioritize the latest backup. A conflict keeps all originals and blocks cleanup.
  const failures=[];
  for(const name of names.toReversed()) {
    try {
      const src=join(local,name), dst=join(daily,name);
      const d=await verify(src,state[name]?.digest);
      if(!existsSync(dst) || !existsSync(dst+".json")) sent++;
      await mirror(src,dst,d);
      state[name]??={digest:d};
      if(selected.get(month(dateOf(name)))===name && month(now)-month(dateOf(name))<12) {
        await mirror(src,join(monthly,name),d);
        state[name].monthly=true;
      }
    } catch(e) { failures.push(e); }
  }
  save(ledger,state);
  if(failures.length) throw failures[0];
  // No pruning with stale data. Only files in this installation's local ledger qualify.
  const newest=names.at(-1);
  if(now-dateOf(newest)>26*3600000) return {sent,removed,stale:true};
  for(const [name,entry] of Object.entries(state)) {
    requireValid(pattern.test(name) && /^[a-f0-9]{64}$/.test(entry.digest),"LEDGER");
    if(name===newest || now-dateOf(name)<config.days*day) continue;
    if(entry.monthly && !entry.expiring) await verify(join(monthly,name),entry.digest);
    if(!entry.dailyExpired) {
      if(!entry.pruning) {
        await verify(join(daily,name),entry.digest);
        entry.pruning=true;
        save(ledger,state);
      }
      for(const dir of [local,daily]) await removePair(join(dir,name),entry.digest);
      entry.dailyExpired=true;
      removed++;
    }
    if(entry.monthly && month(now)-month(dateOf(name))>=12) {
      entry.expiring=true;
      save(ledger,state);
      await removePair(join(monthly,name),entry.digest);
      entry.monthly=false;
    }
    if(!entry.monthly) delete state[name];
    save(ledger,state);
  }
  return {sent,removed};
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
