import {createHash,randomBytes} from "node:crypto";
import {cpSync,createReadStream,existsSync,mkdirSync,mkdtempSync,readFileSync,renameSync,rmSync,unlinkSync,writeFileSync,realpathSync} from "node:fs";
import {basename,dirname,join,resolve} from "node:path";
import {tmpdir} from "node:os";
import {createServer} from "node:net";
import {execFileSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import pg from "pg";
import {collect} from "../src/lib/reports/data.mjs";
import {workbook,splitSheets,verificationBook} from "../src/lib/reports/book.mjs";
import {evidence,compare} from "./backup-evidence.mjs";
import {counts,tool} from "./backup-supabase.mjs";

const bundled=fileURLToPath(new URL("./postgres/bin/",import.meta.url));
const bin=existsSync(bundled)?bundled:resolve("data/local-postgres/tools/package/native/bin");
async function freePort(){
  const server=createServer();
  return new Promise((done,reject)=>{
    server.once("error",reject);
    server.listen(0,"127.0.0.1",()=>{
      const port=server.address().port;
      server.close(()=>done(port));
    });
  });
}
async function restore(path,report){
  const dir=mkdtempSync(join(realpathSync(tmpdir()),"reagent-verify-"));
  const data=join(dir,"cluster"),pw=join(dir,"password");
  const config={host:"127.0.0.1",user:"qa_restore",database:"postgres",password:randomBytes(32).toString("hex"),
    ssl:false,port:await freePort(),connectionTimeoutMillis:10000};
  const db=new pg.Client(config);
  let started=false;
  // Windows initdb embeds its installation path in UTF-8 bootstrap SQL using the system code page.
  const stageTools=process.platform==="win32" && /[^\x00-\x7f]/.test(bin);
  const tools=stageTools?join(dir,"postgres","bin"):bin;
  const execute=(name,args)=>execFileSync(join(tools,name+".exe"),args,{cwd:dir,windowsHide:true,stdio:name==="pg_ctl"?"ignore":"pipe",timeout:90000});
  try{
    if(stageTools) cpSync(dirname(resolve(bin)),dirname(tools),{recursive:true});
    writeFileSync(pw,config.password+"\n",{flag:"wx",mode:0o600});
    execute("initdb",["-D",data,"--encoding=UTF8","--locale=C","-U",config.user,"-A","scram-sha-256","--pwfile="+pw]);
    unlinkSync(pw);
    execute("pg_ctl",["-D",data,"-o","-h 127.0.0.1 -p "+config.port,"-l",join(dir,"local.log"),"-w","start"]);
    started=true;
    await db.connect();
    // Only allow the newly started local instance, never an existing DB.
    const actual=(await db.query("SHOW data_directory")).rows[0].data_directory;
    if(realpathSync(actual)!==realpathSync(data)) throw new Error("Wrong restore target");
    tool("pg_restore",["--no-password","--no-owner","--no-acl","--schema=public","--single-transaction","--exit-on-error","--dbname=postgres",path],config);
    await db.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const tables=await counts(db);
    const result=compare(basename(path),report,{tables,...await evidence(db,tables)});
    const at=report.snapshotAt?new Date(report.snapshotAt):new Date();
    const sheets=await collect(async sql=>(await db.query(sql)).rows,"all",{},at);
    return {result,sheets,at};
  }finally{
    await db.end().catch(()=>{});
    if(started && existsSync(join(data,"postmaster.pid")))execute("pg_ctl",["-D",data,"-m","fast","-w","stop"]);
    if(dirname(dir)===realpathSync(tmpdir()) && basename(dir).startsWith("reagent-verify-") &&
      realpathSync(dir)===dir && !existsSync(join(data,"postmaster.pid"))) rmSync(dir,{recursive:true,force:true,maxRetries:4});
  }
}
export async function fileHash(path){
  const h=createHash("sha256");
  for await(const data of createReadStream(path))h.update(data);
  return h.digest("hex");
}
export function reportDir(path){return join(dirname(path),"reports",basename(path,".dump"));}
export async function generateReports(path,environment="운영 백업"){
  const report=JSON.parse(readFileSync(path+".json","utf8"));
  if(await fileHash(path)!==report.sha256)throw new Error("Backup SHA-256 mismatch");
  const dest=reportDir(path);
  if(existsSync(dest)){
    const files=JSON.parse(readFileSync(join(dest,"files.json"),"utf8"));
    if(files.sha256!==report.sha256)throw new Error("Report conflict");
    for(const [key,hash] of Object.entries(files.items)){
      if(basename(key)!==key||await fileHash(join(dest,key))!==hash)throw new Error("Report integrity failure");
    }
    return;
  }
  const {result,sheets,at}=await restore(path,report);
  mkdirSync(dirname(dest),{recursive:true});
  const stage=mkdtempSync(dest+".partial-");
  const items={};
  const write=(name,bytes)=>{
    writeFileSync(join(stage,name),bytes,{flag:"wx",mode:0o600});
    items[name]=createHash("sha256").update(bytes).digest("hex");
  };
  write("verification.json",JSON.stringify(result,null,2));
  write("복원검증.xlsx",await verificationBook(result));
  if(result.schema==="불일치"||result.rows.some(r=>r.result==="불일치")){
    console.error("복원 불일치",stage);
    throw new Error("Verification mismatch");
  }
  const parts=splitSheets(sheets);
  for(const [index,part] of parts.entries()){
    const label=(index+1)+"of"+parts.length;
    write("전체업무자료_"+label+".xlsx",await workbook(sheets,{environment,at,part:label,
      details:{"원본 파일":basename(path),"복원 검증":result.schema==="미검증"?"건수만 확인":"구조 및 내용 일치"}},part));
  }
  writeFileSync(join(stage,"files.json"),JSON.stringify({sha256:report.sha256,items},null,2),{flag:"wx"});
  renameSync(stage,dest);
  console.log("업무자료 및 복원 검증",dest);
}
