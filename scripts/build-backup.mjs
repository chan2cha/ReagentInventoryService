import { mkdirSync, cpSync, copyFileSync, readFileSync, writeFileSync, existsSync, statSync } from "node:fs";
import { join, resolve, dirname,relative } from "node:path";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";

if(process.platform!=="win32" || process.arch!=="x64") throw new Error("Build on Windows x64");
const base=resolve("dist","portable-"+Date.now());
const out=join(base,"ReagentBackup");
const runtime=join(out,"runtime");
mkdirSync(runtime,{recursive:true});
for(const f of ["storage.mjs","main.mjs"]) copyFileSync("scripts/portable/"+f,join(runtime,f));
copyFileSync("scripts/backup-supabase.mjs",join(runtime,"backup-supabase.mjs"));
for(const script of ["backup.ps1","ui.ps1"]) {
  writeFileSync(join(out,script),"\uFEFF"+readFileSync("scripts/portable/"+script,"utf8").replace(/^\uFEFF/,""));
}
copyFileSync("scripts/portable/window.xaml",join(runtime,"window.xaml"));
copyFileSync("scripts/portable/guide.txt",join(out,"사용설명서.txt"));
copyFileSync(process.execPath,join(runtime,"node.exe"));
copyFileSync(join(dirname(process.execPath),"LICENSE"),join(runtime,"Node-LICENSE.txt"));
const tools="data/local-postgres/backup-tools";
copyFileSync(join(tools,"prod-ca-2021.crt"),join(runtime,"prod-ca-2021.crt"));
cpSync(join(tools,"pgsql"),join(runtime,"pgsql"),{recursive:true,
  filter:p=>statSync(p).isDirectory() || /(pg_dump\.exe|pg_restore\.exe|\.txt|\.dll)$/i.test(p) && !/^(wx|testplug)/i.test(p.split("\\").at(-1))});
const seen=new Set();
function include(name,parent) {
  let dir=parent;
  while(!existsSync(join(dir,"node_modules",name,"package.json"))) {
    if(dir===resolve(".")) throw new Error("Missing dependency "+name);
    dir=dirname(dir);
  }
  const pkg=join(dir,"node_modules",name);
  if(seen.has(pkg)) return;
  seen.add(pkg);
  const opts=JSON.parse(readFileSync(join(pkg,"package.json"),"utf8"));
  cpSync(pkg,join(runtime,relative(".",pkg)),{recursive:true,filter:p=>
    !/(^|[\\/])(node_modules|test|tests|\.git)([\\/]|$)/.test(relative(pkg,p)) &&
    (statSync(p).isDirectory() || /(\.[mc]?js|\.json|LICENSE.*|README.*)$/i.test(p))});
  for(const dep of Object.keys(opts.dependencies||{})) include(dep,pkg);
}
include("pg",resolve("."));
const actions={"00_백업관리":"home","01_최초설치":"install","02_즉시백업":"run","03_백업상태확인":"status","04_자동백업해제":"remove","05_NAS재전송":"sync"};
for(const [title,mode] of Object.entries(actions)) {
  const lines=["@echo off",
    'start "" /min "%SystemRoot%\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" -NoProfile -STA -WindowStyle Hidden -File "%~dp0ui.ps1" -Action '+mode,
    "exit /b",""];
  writeFileSync(join(out,title+".bat"),lines.join("\r\n"));
}
const zip=out+".zip";
execFileSync("powershell.exe",["-NoProfile","-Command",
  "Add-Type -AssemblyName System.IO.Compression.FileSystem; [IO.Compression.ZipFile]::CreateFromDirectory($env:PACKAGE_PATH,$env:PACKAGE_PATH+'.zip',[IO.Compression.CompressionLevel]::Fastest,$true,[Text.Encoding]::UTF8)"],
  {env:{...process.env,PACKAGE_PATH:out}});
const h=createHash("sha256");
for await(const chunk of createReadStream(zip)) h.update(chunk);
writeFileSync(zip+".sha256",h.digest("hex")+"  ReagentBackup.zip\n");
console.log(zip,statSync(zip).size);
