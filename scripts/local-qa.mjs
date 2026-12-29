import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, lstatSync, renameSync, symlinkSync, writeFileSync, copyFileSync, unlinkSync, watch } from "node:fs";
import { resolve, join } from "node:path";
import { spawn } from "node:child_process";
import pg from "pg";
import { pathToFileURL } from "node:url";
import { restoreQa, verify } from "./backup-supabase.mjs";

const root=resolve("data/qa"), web=join(root,"web"), active=join(root,"active.json");
const backups=resolve("backups/supabase");
const [cmd,chosen,...extra]=process.argv.slice(2);
const archivePattern=/^public_\d{17}_[a-f0-9]{8}\.dump$/;
const latest=()=>readdirSync(backups).filter(n=>archivePattern.test(n)&&existsSync(join(backups,n+".json"))).sort().at(-1);
const token=()=>randomBytes(24).toString("hex");
const read=path=>JSON.parse(readFileSync(path,"utf8"));
function snapshot(file){
  const s=file.slice(7,24);
  const utc=new Date(Date.UTC(+s.slice(0,4),+s.slice(4,6)-1,+s.slice(6,8),+s.slice(8,10),+s.slice(10,12)));
  return new Date(+utc+9*3600000).toISOString().slice(0,16).replace("T"," ")+" KST";
}
export async function refresh(file=chosen||latest(), archivePath, output=root, verified){
  const {hashPassword}=await import("../src/lib/password.ts");
  mkdirSync(output,{recursive:true,mode:0o700});
  if(!archivePattern.test(file)) throw new Error("No backup");
  console.log("QA 복원 원본",file,snapshot(file));
  const target=archivePath ? await verify(false,archivePath,true,undefined,verified) : await restoreQa(file);
  const name=target.database;
  if(!/^reagent_qa_\d{17}_[a-f0-9]{8}$/.test(name)||target.host!=="127.0.0.1"||target.port!==55432) throw new Error("Local only");
  const db=new pg.Client(target);
  const password=randomBytes(16).toString("base64url");
  const credentials={name,file,dbSecret:token()};
  await db.connect();
  try {
    await db.query("BEGIN");
    // Preserve only the developer's snapshot login. Invalidate all prior sessions.
    await db.query(`UPDATE public."User"
      SET "passwordHash"=CASE WHEN "loginId"='developer' THEN "passwordHash" ELSE $1 END,
          "sessionVersion"="sessionVersion"+1`,["QA_DISABLED"]);
    await db.query('INSERT INTO public."User" (id,"loginId",name,"passwordHash",role,"updatedAt") VALUES ($1,$2,$3,$4,$5,now())',
      ["qa_"+token().slice(0,16),"qa_admin","QA 관리자",hashPassword(password),"ADMIN"]);
    await db.query("CREATE ROLE "+name+" LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD '"+credentials.dbSecret+"'");
    await db.query("GRANT CONNECT ON DATABASE "+name+" TO "+name);
    await db.query("GRANT USAGE ON SCHEMA public TO "+name);
    await db.query("GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "+name);
    await db.query("REVOKE INSERT, UPDATE, DELETE ON public._prisma_migrations FROM "+name);
    await db.query("GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO "+name);
    await db.query("COMMIT");
  } finally { await db.end(); }
  await check(credentials,output);
  const temp=join(output,name+".json");
  writeFileSync(temp,JSON.stringify(credentials),{flag:"wx",mode:0o600});
  writeFileSync(join(output,name+".txt"),"QA only\nID: qa_admin\nPassword: "+password+"\n",{flag:"wx",mode:0o600});
  renameSync(temp,join(output,"active.json"));
  console.log("QA 복원 완료. 실행 중인 QA 서버는 재시작하세요.");
  return name;
}
async function check({name,file,dbSecret},output=root){
  if(!/^reagent_qa_\d{17}_[a-f0-9]{8}$/.test(name)||!archivePattern.test(file)||!/^[a-f0-9]{48}$/.test(dbSecret)) throw new Error("Invalid QA state");
  const url="postgresql://"+name+":"+dbSecret+"@127.0.0.1:55432/"+name;
  const db=new pg.Client({connectionString:url,connectionTimeoutMillis:5000});
  await db.connect();
  try {
    const {rows:[r]}=await db.query('SELECT current_database() AS db,current_user AS role,(SELECT count(*) FROM "Order") AS orders,(SELECT count(*) FROM "Shipment") AS shipments,(SELECT count(*) FROM "User" WHERE "loginId"=$1 AND "isActive") AS admins',["qa_admin"]);
    if(r.db!==name||r.role!==name||r.admins!=="1") throw new Error("QA check failed");
    console.log("QA",name,snapshot(file),"주문",r.orders,"출고",r.shipments);
    console.log("로그인 정보",join(output,name+".txt"));
    if(file!==latest())console.log("더 최근 백업이 있습니다. 필요하면 npm run qa:refresh 실행 후 재시작하세요.");
    return url;
  } finally {await db.end();}
}
// Next's route scanner skips directory junctions on Windows. Keep a private
// source mirror for QA so dev and QA never share .next, .env or type output.
function mirror(src,dst) {
  if(!existsSync(dst)) mkdirSync(dst);
  if(!lstatSync(dst).isDirectory()) throw new Error("Unsafe QA directory");
  for(const name of readdirSync(src)) {
    const input=join(src,name),output=join(dst,name);
    if(lstatSync(input).isDirectory()) mirror(input,output);
    else if(lstatSync(input).isFile() && (!existsSync(output) ||
      (lstatSync(output).isFile() && !readFileSync(input).equals(readFileSync(output))))) copyFileSync(input,output);
  }
  for(const name of readdirSync(dst)){
    const output=join(dst,name);
    if(!existsSync(join(src,name)) && lstatSync(output).isFile()) unlinkSync(output);
    else if(!existsSync(join(src,name)) && lstatSync(output).isDirectory()) mirrorEmpty(output);
  }
}
function mirrorEmpty(dir) {
  for(const name of readdirSync(dir)){
    const file=join(dir,name);
    if(lstatSync(file).isFile()) unlinkSync(file);
    else if(lstatSync(file).isDirectory()) mirrorEmpty(file);
  }
}
function serve(url,file) {
  mkdirSync(web,{recursive:true});
  const link=join(web,"public");
  if(!existsSync(link)) symlinkSync(resolve("public"),link,"junction");
  const update=()=>mirror(resolve("src"),join(web,"src"));
  update();
  let timer;
  const watcher=watch("src",{recursive:true},()=>{
    clearTimeout(timer);
    timer=setTimeout(update,250);
  });
  for(const f of ["next.config.ts","tsconfig.json","package.json"]) copyFileSync(f,join(web,f));
  const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>
    /^(path|systemroot|windir|temp|tmp|userprofile|appdata|localappdata|home|comspec|pathext)$/i.test(key)));
  Object.assign(env,{DATABASE_URL:url,DIRECT_URL:url,AUTH_SECRET:token(),AUTH_URL:"http://127.0.0.1:3100",
    APP_ENV:"local-qa",ALLOW_SAMPLE_DATA:"false",QA_SNAPSHOT:snapshot(file),NEXT_TELEMETRY_DISABLED:"1"});
  const child=spawn(process.execPath,[resolve("node_modules/next/dist/bin/next"),"dev","--webpack","--hostname","127.0.0.1","--port","3100"],{cwd:web,env,stdio:"inherit"});
  child.on("exit",code=>{watcher.close();process.exitCode=code??1;});
  return child;
}
export async function startQa(output=root){
  const cfg=read(join(output,"active.json"));
  return serve(await check(cfg,output),cfg.file);
}
if(process.argv[1] && import.meta.url===pathToFileURL(resolve(process.argv[1])).href) try {
  if(extra.length || (chosen && cmd!=="refresh") || !["refresh","start","status"].includes(cmd)) throw new Error("Invalid command");
  mkdirSync(root,{recursive:true,mode:0o700});
  if(cmd==="refresh") await refresh();
  else {
    if(!existsSync(active)) console.log("먼저 npm run qa:refresh 를 실행하세요.");
    if(cmd==="start")await startQa();
    else await check(read(active));
  }
} catch(error) {
  console.error("QA 실행 실패",error.code||error.name,"로컬 PostgreSQL과 백업 파일, Prisma Client를 확인하세요.");
  process.exitCode=1;
}
