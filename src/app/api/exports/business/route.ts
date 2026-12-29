import {createHash} from "node:crypto";
import {can} from "@/lib/access";
import {allowedReports} from "@/lib/report-access";
import {getCurrentUser} from "@/lib/auth";
import {prisma} from "@/lib/prisma";
import {catalog,koreaTime} from "@/lib/reports/catalog.mjs";
import {collect,summarize} from "@/lib/reports/data.mjs";
import {splitSheets,workbook} from "@/lib/reports/book.mjs";

export const runtime="nodejs";
export const maxDuration=60;
const headers={"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff"};
const fail=(message:string,status=400)=>Response.json({message},{status,headers});
function isDay(d:string){
  return /^\d{4}-\d\d-\d\d$/.test(d)&&Number.isFinite(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d;
}
export async function GET(request:Request){
  const user=await getCurrentUser();
  if(!user)return fail("로그인이 필요합니다.",401);
  if(user.mustChangePassword||!can(user.role,"DATA_EXPORT"))return fail("자료 내보내기 권한을 확인하세요.",403);
  const params=new URL(request.url).searchParams;
  const dataset=params.get("dataset")??"";
  const def=catalog.find(d=>d.key===dataset);
  if(!def && dataset!=="all")return fail("잘못된 자료 구분입니다.");
  const allowed=allowedReports(user.role);
  if(def&&!allowed.includes(dataset))return fail("이 자료를 조회할 권한이 없습니다.",403);
  const fields=["q","date","from","to","scope","warehouse","status"];
  const allowedParams=["dataset","part","digest",...(def?fields:[])];
  for(const [k,v] of params)if(!allowedParams.includes(k)||v.length>200||params.getAll(k).length!==1)return fail("조회 조건을 확인하세요.");
  const filter=Object.fromEntries(fields.map(k=>[k,params.get(k)?.trim()??""]));
  filter.date ||= def?.dates[0]??"";
  const {from,to,scope,date,status,warehouse}=filter;
  if((from&&!isDay(from))||(to&&!isDay(to))||(from&&to&&from>to)||
    ((from||to||date)&&!def?.dates.includes(date))||(status&&!def?.statuses.includes(status))||
    (warehouse&&(!def?.warehouse||!(/^[A-Z][A-Z0-9_]{1,29}$/.test(warehouse))))||
    (scope&&(dataset!=="inventory"||!["stock","active"].includes(scope))))return fail("날짜와 검색 조건을 확인하세요.");
  const index=Number(params.get("part"));
  if(params.has("part")&&(!Number.isSafeInteger(index)||index<1))return fail("파일 번호를 확인하세요.");
  const at=new Date();
  const environment=process.env.APP_ENV==="local-qa"?"QA":process.env.NODE_ENV==="production"?"운영":"개발";
  try{
    const sheets=await prisma.$transaction(tx=>collect(sql=>tx.$queryRawUnsafe<{payload:string}[]>(sql),dataset,filter,at,allowed,user.role==="ADMIN"),
      {isolationLevel:"RepeatableRead",maxWait:5000,timeout:30000});
    const digest=createHash("sha256").update(JSON.stringify([filter,sheets])).digest("hex");
    const parts=splitSheets(sheets);
    const stats=sheets.map(summarize);
    if(!index){
      const {rows,columns}=sheets[0];
      return Response.json({stats,parts:parts.length,digest,environment,stamp:koreaTime(at),
        rows:def?rows.slice(0,10).map(r=>Object.fromEntries(columns.map(k=>[k,r[k]]))):[]},{headers});
    }
    if(params.get("digest")!==digest)return fail("조회 후 자료가 변경됐습니다. 다시 조회해 주세요.",409);
    if(index>parts.length)return fail("파일 번호를 확인하세요.");
    const title=def?.title??"전체업무자료";
    const details: Record<string,string>={"조회 범위":def?"업무별":user.role==="ADMIN"?"전체 · 품절, 비활성, 취소 포함":"권한별 자료 · 출고예정 취소내역 제외"};
    if(dataset==="inventory")details["재고 범위"]=scope==="stock"?"보유 재고만":scope==="active"?"활성 · 품절 포함":"비활성 포함 전체";
    if(date)details[date]=(from||"처음")+" ~ "+(to||"현재");
    if(warehouse)details["창고 코드"]=warehouse;
    if(status)details["상태·구분"]=status;
    if(filter.q)details["검색어"]=filter.q;
    if(environment==="QA")details["백업 시점"]=process.env.QA_SNAPSHOT||"미확인";
    details["조회 자료 식별값"]=digest;
    const part=index+" / "+parts.length;
    const file=await workbook(sheets,{title,environment,at,user:user.name,part,details},parts[index-1]);
    if(file.length>4000000)return fail("파일 크기가 4MB를 초과합니다. 기간을 나누거나 자동 백업 엑셀을 이용하세요.",413);
    await prisma.auditLog.create({data:{action:"BUSINESS_EXPORT",entityType:"DATA_EXPORT",actorId:user.id,
      description:title+" 엑셀 생성 "+part+" "+JSON.stringify({dataset,from,to,scope,date,status,warehouse,digest,rows:parts[index-1].map(s=>[s.key,s.rows.length])})}});
    const filename=[environment,title,koreaTime(at).replace(/[-: ]/g,""),digest.slice(0,8),index+"of"+parts.length].join("_")+".xlsx";
    return new Response(new Uint8Array(file),{headers:{...headers,
      "Content-Disposition":"attachment; filename=business.xlsx; filename*=UTF-8''"+encodeURIComponent(filename),
      "Content-Type":"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"}});
  }catch{
    return fail("엑셀 자료를 만들지 못했습니다. 조건을 좁히거나 백업 프로그램의 업무자료를 확인하세요.",500);
  }
}
