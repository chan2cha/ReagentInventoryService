import test from "node:test";
import assert from "node:assert/strict";
import { createHash,randomUUID } from "node:crypto";
import { existsSync,readFileSync,mkdirSync,mkdtempSync,writeFileSync,unlinkSync,renameSync,rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { archives,destination,sync,monthlyStatus,retention } from "./storage.mjs";

function setup(t) {
  const base=mkdtempSync(join(tmpdir(),"reagent-test-"));
  t.after(()=>rmSync(base,{recursive:true,force:true}));
  const local=join(base,"local"), nas=join(base,"가상 NAS");
  mkdirSync(local); mkdirSync(nas);
  const config={id:randomUUID(),nas,days:30};
  const root=destination(config);
  const run=now=>sync(local,config,now);
  function add(when) {
    const name="public_"+when.toISOString().replace(/\D/g,"")+"_"+randomUUID().slice(0,8)+".dump";
    writeFileSync(join(local,name),name);
    writeFileSync(join(local,name+".json"),JSON.stringify({bytes:name.length,rehearsal:false,
      tables:{'"Order"':"1",'"Shipment"':"2"},sha256:createHash("sha256").update(name).digest("hex")}));
    return name;
  }
  return {local,nas,root,run,add,config};
}
test("offline backlog, missing manifest, retry and conflict",async t=>{
  const {local,nas,root,run,add}=setup(t);
  const now=new Date(2026,9,8,10);
  const a=add(new Date(2026,9,7)),b=add(now);
  renameSync(nas,nas+"off");
  await assert.rejects(run(now));
  assert.deepEqual(archives(local),[a,b]);
  renameSync(nas+"off",nas);
  assert.equal((await run(now)).sent,2);
  const dest=join(root,"daily",a);
  unlinkSync(dest+".json");
  assert.equal((await run(now)).sent,1);
  assert.equal((await run(now)).sent,0);
  writeFileSync(dest,"conflict");
  await assert.rejects(run(now),{code:"COPY_CONFLICT"});
  assert.equal(readFileSync(dest,"utf8"),"conflict");
  assert.equal(readFileSync(join(local,a),"utf8"),a);
});
test("missed month, 30 day cutoff, monthly expiry, unrelated files",async t=>{
  const {local,root,run,add}=setup(t);
  const old=add(new Date(2025,11,28));
  const keep=add(new Date(2026,0,5));
  const now=new Date(2026,0,30);
  add(now);
  await run(now);
  assert.deepEqual(archives(join(root,"monthly")),[old]);
  assert.ok(!existsSync(join(local,old)));
  assert.ok(existsSync(join(local,keep)));
  const extra=join(root,"daily","public_20000101000000000_aaaaaaaa.dump");
  writeFileSync(extra,"unrelated");
  const next=new Date(2026,11,31);
  const end=add(next);
  await run(next);
  assert.ok(existsSync(join(root,"monthly",old)));
  assert.ok(!archives(join(root,"monthly")).includes(end));
  assert.ok(existsSync(extra));
  assert.deepEqual(archives(local),[end]);
  const jan=new Date(2027,0,1);
  add(jan);await run(jan);
  assert.ok(!existsSync(join(root,"monthly",old)));
  assert.ok(archives(join(root,"monthly")).includes(end));
});
test("stale or damaged backups cannot trigger cleanup",async t=>{
  const {local,run,add}=setup(t);
  const old=add(new Date(2026,0,1));
  const now=new Date(2026,4,1);
  assert.ok((await run(now)).stale);
  writeFileSync(join(local,add(now)),"bad");
  await assert.rejects(run(now),{code:"INTEGRITY"});
  assert.ok(existsSync(join(local,old)));
});

test("Excel and verification sidecars follow NAS retries, conflicts and retention",async t=>{
  const {local,root,run,add}=setup(t);
  const now=new Date(2026,0,31,12);
  const name=add(now),stem=name.slice(0,-5);
  const dir=join(local,"reports",stem);
  mkdirSync(dir,{recursive:true});
  const items={};
  const filename="전체업무자료_1of1.xlsx";
  for(const key of [filename,"복원검증.xlsx","verification.json"]){
    writeFileSync(join(dir,key),key);
    items[key]=createHash("sha256").update(key).digest("hex");
  }
  writeFileSync(join(dir,"files.json"),JSON.stringify({items,sha256:createHash("sha256").update(name).digest("hex")}));
  await run(now);
  const daily=join(root,"업무자료","daily",stem,filename);
  const monthly=join(root,"업무자료","monthly",stem,filename);
  const evidence=join(root,"검증결과","daily",stem,"verification.json");
  assert.ok(!existsSync(monthly)&&existsSync(evidence));
  const feb=new Date(2026,1,1,9);
  add(feb);await run(feb);
  assert.ok(existsSync(monthly));
  unlinkSync(daily);
  await run(feb);
  assert.equal(readFileSync(daily,"utf8"),filename);
  writeFileSync(daily,"changed");
  const next=new Date(2026,2,5);
  add(next);
  await assert.rejects(run(next),{code:"REPORT_INTEGRITY"});
  assert.ok(existsSync(join(local,name)));
  writeFileSync(daily,filename);
  await run(next);
  assert.ok(!existsSync(daily)&&!existsSync(evidence)&&existsSync(monthly));
  const year=new Date(2027,2,5);
  add(year);await run(year);
  assert.ok(!existsSync(monthly));
});

test("month closes once on next backup, including late manual and offline retry",async t=>{
  const {config,add,run,root,local,nas}=setup(t);
  const am=new Date(2028,1,29,9),pm=new Date(2028,1,29,23,59),next=new Date(2028,2,1,0,1);
  add(am);await run(am);
  const last=add(pm);await run(pm);
  const monthly=join(root,"monthly");
  assert.deepEqual(archives(monthly),[]);
  const midnight=add(next);
  renameSync(nas,nas+"-offline");
  await assert.rejects(run(next),{code:"NAS_OFFLINE"});
  renameSync(nas+"-offline",nas);
  assert.equal((await run(next)).monthlyAdded,1);
  assert.deepEqual(archives(monthly),[last]);
  assert.equal((await run(next)).monthlyAdded,0);
  const status=await monthlyStatus(local,config,next);
  assert.equal(status[0].period,"2028-02");
  assert.equal(status[0].status,"정상");
  assert.equal(status[1].status,"백업 없음");
  assert.ok(!archives(monthly).includes(midnight));
  unlinkSync(join(monthly,last+".json"));
  assert.equal((await monthlyStatus(local,config,next))[0].status,"파일 확인 필요");
  await run(next);
  assert.equal((await monthlyStatus(local,config,next))[0].status,"정상");
});

for(const months of [12,24,36])test("keep exactly "+months+" closed months independent of ten-year daily retention",async t=>{
  const {config,add,run,root,local}=setup(t);
  assert.equal(retention(config),12);
  config.months=months;
  config.days=3650;
  const first=add(new Date(2024,0,25));
  for(let i=1;i<=months;i++)add(new Date(2024,i,1));
  await run(new Date(2024,months,1,1));
  assert.equal(archives(join(root,"monthly")).length,months);
  assert.ok(existsSync(join(root,"monthly",first)));
  const next=new Date(2024,months+1,1);
  add(next);await run(next);
  assert.equal(archives(join(root,"monthly")).length,months);
  assert.ok(!existsSync(join(root,"monthly",first))&&existsSync(join(root,"daily",first))&&existsSync(join(local,first)));
  config.months=12;
  await run(next);
  assert.equal(archives(join(root,"monthly")).length,12);
  config.months=6;
  await assert.rejects(run(next),{code:"CONFIG"});
});

test("upgrade deduplicates verified managed month only, preserving unknown files",async t=>{
  const {config,add,run,root,local}=setup(t);
  const first=add(new Date(2026,10,20));
  const next=new Date(2026,11,3);
  add(next);await run(next);
  const last=add(new Date(2026,10,30,16));
  const monthly=join(root,"monthly");
  const extra=join(monthly,"public_20261101000000000_aaaaaaaa.dump");
  writeFileSync(extra,"unrelated");
  await run(next);
  assert.deepEqual(archives(monthly),[last]);
  assert.ok(existsSync(extra)&&existsSync(join(local,first)));
  assert.equal((await monthlyStatus(local,config,next))[0].status,"중복 확인");
});

test("a damaged latest file cannot replace a safe copy or cause deletion",async t=>{
  const {add,run,root,local}=setup(t);
  const first=add(new Date(2026,0,2));
  const bad=add(new Date(2026,0,31,17));
  writeFileSync(join(local,bad),"bad");
  const next=new Date(2026,1,3);add(next);
  await assert.rejects(run(next),{code:"INTEGRITY"});
  assert.deepEqual(archives(join(root,"monthly")),[first]);
  assert.ok(existsSync(join(local,first)));
});

test("after daily expiry, old duplicates are pruned only after verifying the winner",async t=>{
  const {config,add,run,local,root}=setup(t);
  const first=add(new Date(2026,0,29)),last=add(new Date(2026,0,30));
  const feb=new Date(2026,1,1);add(feb);await run(feb);
  const ledger=join(local,"..",config.id+".json");
  const state=JSON.parse(readFileSync(ledger));
  const monthly=join(root,"monthly");
  state[first].monthly=true;
  for(const suffix of ["",".json"])writeFileSync(join(monthly,first+suffix),readFileSync(join(local,first+suffix)));
  writeFileSync(ledger,JSON.stringify(state));
  writeFileSync(join(monthly,last),"damaged");
  await assert.rejects(run(feb),{code:"COPY_CONFLICT"});
  assert.ok(existsSync(join(monthly,first)));
  writeFileSync(join(monthly,last),last);
  const mar=new Date(2026,2,7);
  add(mar);await run(mar);
  assert.ok(!existsSync(join(monthly,first))&&!existsSync(join(local,last)));
  assert.equal((await monthlyStatus(local,config,mar))[1].status,"정상");
  writeFileSync(join(monthly,last),"damaged");
  assert.equal((await monthlyStatus(local,config,mar))[1].status,"파일 확인 필요");
});
