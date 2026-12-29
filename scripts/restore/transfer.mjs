import {execFileSync} from "node:child_process";
import {resolve} from "node:path";
import {connection} from "../backup-supabase.mjs";
import {ensure,use,checkCopy,capture} from "./archive.mjs";

export function project(config){
  const direct=/^db\.([a-z0-9]{20})\.supabase\.co$/.exec(config.host);
  const pool=/^[a-z0-9-]+\.pooler\.supabase\.com$/.test(config.host)&&/^postgres\.([a-z0-9]{20})$/.exec(config.user);
  const id=direct?.[1]||pool?.[1];
  ensure(id,"프로젝트 식별 실패. Direct 또는 Session pooler 주소를 확인하세요.");
  return id;
}
export function newProject(url,confirmation,primary=connection(false)){
  const u=new URL(url);
  const config={host:u.hostname,user:decodeURIComponent(u.username),password:decodeURIComponent(u.password),
    database:"postgres",port:5432,ssl:primary.ssl,connectionTimeoutMillis:15000};
  ensure(["postgres:","postgresql:"].includes(u.protocol)&&(u.port||"5432")==="5432"&&u.pathname==="/postgres"&&
    config.password&&/^(postgres|postgres\.[a-z0-9]{20})$/.test(config.user),"신규 DB 접속 주소를 확인하세요.");
  const id=project(config);
  ensure(id!==project(primary)&&id===confirmation,"운영 프로젝트 또는 프로젝트 ID 불일치로 차단했습니다.");
  return config;
}
function ddl(path,section){
  const text=execFileSync(resolve("data/local-postgres/backup-tools/pgsql/bin/pg_restore.exe"),
    ["--schema-only","--schema=public","--no-owner","--no-acl","--section="+section,"--file=-",path],
    {encoding:"utf8",windowsHide:true,stdio:["ignore","pipe","pipe"]});
  return text.replace(/^\\(?:un)?restrict [a-zA-Z0-9]+\r?$/gm,"");
}
// The caller supplies a dedicated, empty database. Validate before committing any DDL.
export async function transfer(src,dst,path,meta){
  await dst.query("BEGIN");
  try{
    const empty=await dst.query("SELECT NOT EXISTS(SELECT FROM pg_class WHERE relnamespace='public'::regnamespace) AND NOT EXISTS(SELECT FROM pg_type WHERE typnamespace='public'::regnamespace) AND NOT EXISTS(SELECT FROM pg_proc WHERE pronamespace='public'::regnamespace) AS ok");
    ensure(empty.rows[0].ok,"대상의 public 스키마가 비어 있지 않습니다.");
    await dst.query(ddl(path,"pre-data"));
    const names=Object.keys(meta.tables);
    for(const t of names){
      ensure(/^("[A-Za-z]+"|_prisma_migrations)$/.test(t),"지원하지 않는 테이블입니다.");
      const {rows}=await src.query("SELECT row_to_json(x)::text AS item FROM public."+t+" x");
      for(let i=0;i<rows.length;i+=100){
        const values="["+rows.slice(i,i+100).map(r=>r.item).join(",")+"]";
        await dst.query("INSERT INTO public."+t+" SELECT * FROM json_populate_recordset(NULL::public."+t+",$1::json)",[values]);
      }
    }
    await dst.query(ddl(path,"post-data"));
    await dst.query("SET LOCAL search_path=public,pg_catalog");
    const roles=await dst.query("SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role')");
    for(const t of names){
      await dst.query("REVOKE ALL ON TABLE public."+t+" FROM PUBLIC"+roles.rows.map(r=>", "+r.rolname).join(""));
      await dst.query("ALTER TABLE public."+t+" ENABLE ROW LEVEL SECURITY");
    }
    const check=await checkCopy(dst,meta);
    await dst.query("COMMIT");
    return check;
  }catch(e){await dst.query("ROLLBACK");throw e}
}
export async function publish(src,path,meta,request){
  const config=newProject(request.url,request.ref);
  return use(config,dst=>transfer(src,dst,path,meta));
}

export async function differences(src,dst){
  await dst.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
  const [a,b]=await Promise.all([capture(src),capture(dst)]);
  const rows=[],details=[];
  for(const table of new Set([...Object.keys(a.tables),...Object.keys(b.tables)])){
    const t=table.replaceAll('"',"");
    const equal=a.hashes[table]===b.hashes[table];
    rows.push({table:t,source:a.tables[table]??"-",restored:b.tables[table]??"-",result:equal?"일치":"차이"});
    if(equal||!a.hashes[table]||!b.hashes[table])continue;
    const keys={Order:'"orderNo"',OrderSetItem:'json_build_array("orderSetId","allergenId")::text',
      WarehouseStock:'json_build_array("reagentLotId","warehouse")::text'};
    const sql='SELECT '+(keys[t]||'id')+' AS k,encode(sha256(convert_to(row_to_json(x)::text,\'UTF8\')),\'hex\') AS h FROM public.'+table+' x';
    const fetch=async db=>new Map((await db.query(sql)).rows.map(r=>[r.k,r.h]));
    const [left,right]=await Promise.all([fetch(src),fetch(dst)]);
    for(const k of new Set([...left.keys(),...right.keys()]))if(left.get(k)!==right.get(k)){
      details.push({table:t,key:k,result:!right.has(k)?"대상 누락":!left.has(k)?"대상 추가":"내용 변경"});
    }
  }
  return {rows,details,message:"구조 "+(a.schemaHash===b.schemaHash?"일치":"차이")+" · 차이 "+details.length+"건"};
}
