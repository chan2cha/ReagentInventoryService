import {createHash,randomUUID} from "node:crypto";
import {basename,dirname,join} from "node:path";
import {copyFileSync,constants,existsSync,lstatSync,mkdirSync,readFileSync,renameSync,unlinkSync,createReadStream,rmdirSync} from "node:fs";

const validKey=/^(verification\.json|복원검증\.xlsx|전체업무자료_\d+of\d+\.xlsx)$/;
const validDigest=/^[0-9a-f]{64}$/;
function ensure(ok) {
  if(!ok)throw Object.assign(new Error("Report integrity failure"),{code:"REPORT_INTEGRITY"});
}
function directory(parent,...segments){
  let p=parent;
  ensure(lstatSync(p).isDirectory());
  for(const segment of segments){
    p=join(p,segment);
    if(!existsSync(p))mkdirSync(p);
    ensure(lstatSync(p).isDirectory());
  }
  return p;
}
async function validate(file,digest){
  ensure(lstatSync(file).isFile());
  const h=createHash("sha256");
  for await(const chunk of createReadStream(file))h.update(chunk);
  ensure(h.digest("hex")===digest);
}
function filesOf(local,name,entry){
  const stem=basename(name,".dump");
  const dir=join(local,"reports",stem);
  const path=join(dir,"files.json");
  if(!existsSync(path)){
    ensure(!entry.reports);
    return {};
  }
  directory(local,"reports",stem);
  ensure(lstatSync(path).isFile());
  const meta=JSON.parse(readFileSync(path,"utf8"));
  ensure(meta.sha256===entry.digest && meta.items["verification.json"] && meta.items["복원검증.xlsx"] &&
    Object.keys(meta.items).some(k=>k.startsWith("전체업무자료_")));
  const files={...meta.items,"files.json":createHash("sha256").update(readFileSync(path)).digest("hex")};
  ensure(!entry.reports || entry.reports["files.json"]===files["files.json"]);
  return files;
}
function target(root,period,name,key){
  ensure(key==="files.json"||validKey.test(key));
  const stem=basename(name,".dump");
  return join(period?directory(root,key.startsWith("전체업무자료_")?"업무자료":"검증결과",period,stem):
    directory(root,"reports",stem),key);
}
export async function syncReports(local,root,name,entry,period,checkOnly=false){
  const files=filesOf(local,name,entry);
  for(const [key,digest] of Object.entries(files)){
    ensure(validDigest.test(digest));
    const src=target(local,null,name,key);
    await validate(src,digest);
    const dst=target(root,period,name,key);
    if(!existsSync(dst)&&!checkOnly){
      const tmp=dst+"."+randomUUID()+".partial";
      try{
        copyFileSync(src,tmp,constants.COPYFILE_EXCL);
        await validate(tmp,digest);
        renameSync(tmp,dst);
      }finally{if(existsSync(tmp))unlinkSync(tmp);}
    }
    await validate(dst,digest);
  }
  if(files["files.json"])entry.reports=files;
}
// Monthly reports outlive the PC copy. Verify them against the saved digests.
export async function verifyReports(root,name,entry,period){
  for(const [key,digest] of Object.entries(entry.reports||{})){
    ensure(validDigest.test(digest)&&(key==="files.json"||validKey.test(key)));
    let dir=root;
    for(const part of [key.startsWith("전체업무자료_")?"업무자료":"검증결과",period,basename(name,".dump")]){
      dir=join(dir,part);
      ensure(lstatSync(dir).isDirectory());
    }
    await validate(join(dir,key),digest);
  }
}
export async function removeReports(root,name,entry,period){
  const dirs=new Set();
  for(const [key,digest] of Object.entries(entry.reports||{})){
    ensure(validDigest.test(digest));
    const dst=target(root,period,name,key);
    dirs.add(dirname(dst));
    if(!existsSync(dst))continue;
    await validate(dst,digest);
    unlinkSync(dst);
  }
  for(const dir of dirs){
    try{rmdirSync(dir)}catch(e){if(!["ENOENT","ENOTEMPTY","EEXIST"].includes(e.code))throw e}
  }
}
