// Offline integration test. No outbound database connections.
import assert from "node:assert/strict";
import {join} from "node:path";
import {copyFileSync,mkdtempSync,mkdirSync,appendFileSync,rmSync} from "node:fs";
import {randomBytes} from "node:crypto";
import {home,scan,staged,withSource,inDb,discard,use,read} from "./archive.mjs";
import {repair} from "./repair.mjs";
import {transfer,differences,newProject} from "./transfer.mjs";
import {connection} from "../backup-supabase.mjs";
import {refresh} from "../local-qa.mjs";
mkdirSync(home,{recursive:true});
const trial=mkdtempSync(join(home,"test-"));
console.log(trial);
const nas=join(trial,"가상 NAS","ReagentBackup-abc","daily");
mkdirSync(nas,{recursive:true});
const local=scan().find(a=>a.level==="내용 검증 가능");
assert.ok(local);
const path=join(nas,local.name);
for(const s of ["",".json"])copyFileSync(local.path+s,path+s);
const remote=scan(join(trial,"가상 NAS"))[0];
assert.equal(remote.sha,local.sha);
appendFileSync(path,"wrong");
await assert.rejects(staged(path,remote.sha,()=>{}),/INTEGRITY/);
copyFileSync(local.path,path);
const prod={host:"aws-0-sample.pooler.supabase.com",user:"postgres.aaaaaaaaaaaaaaaaaaaa",ssl:{rejectUnauthorized:true}};
const url="postgresql://postgres:test@db.aaaaaaaaaaaaaaaaaaaa.supabase.co:5432/postgres";
assert.throws(()=>newProject(url,"aaaaaaaaaaaaaaaaaaaa",prod),/차단/);
assert.throws(()=>newProject(url.replace("a".repeat(20),"b".repeat(20)),"wrong",prod),/차단/);
assert.equal(newProject(url.replace("a".repeat(20),"b".repeat(20)),"b".repeat(20),prod).host,"db.bbbbbbbbbbbbbbbbbbbb.supabase.co");
const created=[];
try{
  await staged(local.path,local.sha,file=>withSource(file,async src=>{
    await src.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const name="reagent_restore_"+new Date().toISOString().replace(/\D/g,"")+"_"+randomBytes(4).toString("hex");
    await use(connection(true),db=>db.query('CREATE DATABASE "'+name+'" TEMPLATE template0'));
    created.push(name);
    await staged(path,remote.sha,async (copy,meta)=>{
      await inDb(name,async dst=>{
        await assert.rejects(transfer(src,dst,copy,{...meta,schemaHash:"changed"}),/다릅니다/);
        const result=await transfer(src,dst,copy,meta);
        console.log("new empty database verified",result.rows.length,result.schema);
        await assert.rejects(transfer(src,dst,copy,meta),/비어/);
      });
    });
    const cases=await inDb(name,async db=>{
      const order=(await db.query('SELECT o."orderNo",i.id FROM "Order" o JOIN "OrderItem" i ON i."orderId"=o.id LIMIT 1')).rows[0];
      const item=(await db.query('SELECT "shipmentId",id FROM "ShipmentItem" WHERE id NOT IN (SELECT "originalShipmentItemId" FROM "Replacement") LIMIT 1')).rows[0];
      const stock=(await db.query('SELECT * FROM "WarehouseStock" WHERE quantity > 0 LIMIT 1')).rows[0];
      return [["주문",order.orderNo,"",'DELETE FROM "OrderItem" WHERE id=$1',[order.id]],
      ["출고",item.shipmentId,"",'DELETE FROM "ShipmentItem" WHERE id=$1',[item.id]],
      ["재고",stock.reagentLotId,stock.warehouse,'DELETE FROM "WarehouseStock" WHERE "reagentLotId"=$1 AND warehouse=$2',[stock.reagentLotId,stock.warehouse]]];
    });
    let current=name;
    for(const [kind,value,warehouse,sql,args] of cases){
      await inDb(current,async db=>assert.equal((await db.query(sql,args)).rowCount,1));
      const diff=await inDb(current,db=>differences(src,db));
      assert.equal(diff.details.length,1);
      const req={kind,value,warehouse};
      const {token}=await repair(src,current,{...req,preview:true});
      if(kind==="주문")await assert.rejects(repair(src,current,{...req,token:"stale"}),/미리보기/);
      const fixed=await repair(src,current,{...req,token});
      created.push(fixed.database);
      current=fixed.database;
      const after=await inDb(current,db=>differences(src,db));
      assert.equal(after.details.length,0);
      console.log(kind,"preview + recovery + all rows verified");
    }
    const [,value,warehouse]=cases[2];
    await inDb(current,db=>db.query('UPDATE "WarehouseStock" SET quantity=quantity+1 WHERE "reagentLotId"=$1 AND warehouse=$2',[value,warehouse]));
    await assert.rejects(repair(src,current,{kind:"재고",value,warehouse}),/덮어/);
    console.log("conflict blocked");
  }));
  const qa=join(trial,"qa");
  const name=await staged(path,remote.sha,file=>refresh(remote.name,file,qa));
  const auth=read(join(qa,"active.json"));
  assert.equal(auth.name,name);
  console.log("isolated QA OK",name);
  assert.match(name,/^reagent_qa_\d{17}_[a-f0-9]{8}$/);
  await use(connection(true),async db=>{
    await db.query('DROP DATABASE "'+name+'"');
    await db.query('DROP ROLE "'+name+'"');
  });
  rmSync(trial,{recursive:true,maxRetries:3});
}finally{for(const db of created.reverse())await discard(db)}

