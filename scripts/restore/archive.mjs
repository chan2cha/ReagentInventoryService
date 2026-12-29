import {mkdirSync,readFileSync,readdirSync,statSync,copyFileSync,mkdtempSync,rmSync,constants} from "node:fs";
import {basename,join,resolve} from "node:path";
import {verify as checksum,dateOf} from "../portable/storage.mjs";
import {tool,connection,verify,counts} from "../backup-supabase.mjs";
import {compare,evidence} from "../backup-evidence.mjs";
import pg from "pg";
export const home=resolve("data/restore");
export const local=resolve("backups/supabase");
export const read=p=>JSON.parse(readFileSync(p,"utf8").replace(/^\uFEFF/,""));
export const valid=/^public_\d{17}_[a-f0-9]{8}\.dump$/;
export const dbName=/^reagent_restore_\d{17}_[a-f0-9]{8}$/;
export function ensure(ok,message){if(!ok)throw Object.assign(new Error(message),{safe:true})}
export function scan(root=local){
  const files=[];
  function visit(dir,depth){
    for(const entry of readdirSync(dir,{withFileTypes:true})){
      const path=join(dir,entry.name);
      if(entry.isDirectory()&&depth<5&&/^(ReagentBackup-[\da-f-]+|monthly|daily|\d{4}-\d\d|backups|supabase|ReagentBackup)$/i.test(entry.name))visit(path,depth+1);
      if(!entry.isFile()||!valid.test(entry.name))continue;
      const file={path,name:entry.name,size:statSync(path).size,at:dateOf(entry.name).toISOString(),count:0,level:"JSON 누락 또는 오류"};
      try{
        const meta=read(path+".json");
        file.count=Object.keys(meta.tables).length;
        file.at=new Date(meta.snapshotAt||file.at).toISOString();
        file.sha=meta.sha256;
        file.level=meta.bytes!==file.size?"크기 불일치":meta.hashes&&meta.schemaHash?"내용 검증 가능":"구형 · 건수만";
      }catch{}
      file.label=new Date(file.at).toLocaleString("sv-SE",{timeZone:"Asia/Seoul"})+"  ·  "+file.level+"  ·  "+file.name.slice(-13);
      files.push(file);
    }
  }
  visit(resolve(root),0);
  return files.sort((a,b)=>b.at.localeCompare(a.at));
}
export async function staged(file,sha,fn){
  ensure(valid.test(basename(file))&&/^[a-f0-9]{64}$/.test(sha),"백업과 JSON을 다시 선택하세요.");
  mkdirSync(home,{recursive:true});
  const dir=mkdtempSync(join(home,"check-")),path=join(dir,basename(file));
  try{
    for(const suffix of ["",".json"])copyFileSync(file+suffix,path+suffix,constants.COPYFILE_EXCL);
    await checksum(path,sha);
    tool("pg_restore",["--list",path]);
    return await fn(path,read(path+".json"));
  }finally{rmSync(dir,{recursive:true,force:true,maxRetries:3})}
}
export async function use(config,fn){
  const db=new pg.Client(config);
  await db.connect();
  try{return await fn(db)}finally{await db.end()}
}
export async function inDb(name,fn){
  ensure(dbName.test(name),"복원 전용 DB만 선택할 수 있습니다.");
  return use({...connection(true),database:name},fn);
}
export async function discard(name){
  ensure(dbName.test(name),"임시 DB 이름 오류");
  await use(connection(true),db=>db.query('DROP DATABASE "' +name+ '"'));
}
export async function withSource(path,fn){
  let created;
  try{
    const src=await verify(false,path,false,n=>{created=n});
    return await use(src,fn);
  }finally{if(created)await discard(created)}
}
export async function capture(db){
  const tables=await counts(db);
  return {tables,...await evidence(db,tables)};
}
export async function checkCopy(db,meta){
  const check=compare("",meta,await capture(db));
  ensure(check.schema==="정상"&&check.rows.every(r=>r.result==="정상"),"복원된 구조 또는 내용이 원본과 다릅니다.");
  return check;
}
