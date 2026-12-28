import test from "node:test";
import assert from "node:assert/strict";
import { createHash,randomUUID } from "node:crypto";
import { existsSync,readFileSync,mkdirSync,mkdtempSync,writeFileSync,unlinkSync,renameSync,rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { archives,destination,sync } from "./storage.mjs";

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
  return {local,nas,root,run,add};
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
  assert.ok(!existsSync(join(root,"monthly",old)));
  assert.ok(archives(join(root,"monthly")).includes(end));
  assert.ok(existsSync(extra));
  assert.deepEqual(archives(local),[end]);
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
