import { mkdirSync, cpSync, copyFileSync, readFileSync, writeFileSync, existsSync, statSync } from "node:fs";
import { join, resolve, dirname,relative } from "node:path";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";

if(process.platform!=="win32" || process.arch!=="x64") throw new Error("Build on Windows x64");
const base=resolve("dist","portable-"+Date.now());
const output=join(base,"ReagentBackup");
const out=join(output,"program");
const runtime=join(out,"runtime");
mkdirSync(runtime,{recursive:true});
for(const f of ["storage.mjs","main.mjs","report-storage.mjs"]) copyFileSync("scripts/portable/"+f,join(runtime,f));
for(const f of ["backup-reports.mjs","backup-evidence.mjs"])copyFileSync("scripts/"+f,join(runtime,f));
const reports=join(out,"src/lib/reports");
mkdirSync(reports,{recursive:true});
for(const f of ["catalog.mjs","book.mjs","data.mjs"])copyFileSync("src/lib/reports/"+f,join(reports,f));
const excel=join(out,"node_modules/exceljs");
mkdirSync(excel,{recursive:true});
copyFileSync("node_modules/exceljs/dist/exceljs.min.js",join(excel,"index.js"));
copyFileSync("node_modules/exceljs/LICENSE",join(excel,"LICENSE"));
const native="data/local-postgres/tools/package/native";
cpSync(native,join(runtime,"postgres"),{recursive:true,filter:p=>!/^wx|^testplug/.test(p.split("\\").at(-1))});
copyFileSync("data/local-postgres/tools/package/LICENSE.md",join(runtime,"postgres/LICENSE.md"));
copyFileSync("scripts/backup-supabase.mjs",join(runtime,"backup-supabase.mjs"));
for(const script of ["backup.ps1","ui.ps1","install.ps1"]) {
  writeFileSync(join(out,script),"\uFEFF"+readFileSync("scripts/portable/"+script,"utf8").replace(/^\uFEFF/,""));
}
copyFileSync("scripts/portable/window.xaml",join(runtime,"window.xaml"));
copyFileSync("scripts/portable/guide.txt",join(output,"사용설명서.txt"));
const manual="시약관리_자동백업_간편매뉴얼.pdf";
copyFileSync(join("scripts","portable",manual),join(output,manual));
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
// Windows supports embedding a PNG directly in an ICO directory.
const png=readFileSync("public/pwa-icon-192.png");
const header=Buffer.alloc(22);
header.writeUInt16LE(1,2);
header.writeUInt16LE(1,4);
header[6]=png.readUInt32BE(16);
header[7]=png.readUInt32BE(20);
header.writeUInt16LE(1,10);
header.writeUInt16LE(32,12);
header.writeUInt32LE(png.length,14);
header.writeUInt32LE(header.length,18);
const icon=join(out,"backup.ico");
writeFileSync(icon,Buffer.concat([header,png]));
writeFileSync(join(output,"최초설치.bat"),[
  "@echo off",
  "setlocal DisableDelayedExpansion",
  '"%SystemRoot%\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" -NoProfile -NonInteractive -STA -File "%~dp0program\\install.ps1"',
  "if errorlevel 1 (",
  "  echo Setup failed. Check the extracted folder and contact your IT administrator.",
  "  pause",
  "  exit /b 1",
  ")",""
].join("\r\n"),"ascii");
const zip=output+".zip";
execFileSync("powershell.exe",["-NoProfile","-Command",
  "Add-Type -AssemblyName System.IO.Compression.FileSystem; [IO.Compression.ZipFile]::CreateFromDirectory($env:PACKAGE_PATH,$env:PACKAGE_PATH+'.zip',[IO.Compression.CompressionLevel]::Fastest,$true,[Text.Encoding]::UTF8)"],
  {env:{...process.env,PACKAGE_PATH:output}});
const h=createHash("sha256");
for await(const chunk of createReadStream(zip)) h.update(chunk);
writeFileSync(zip+".sha256",h.digest("hex")+"  ReagentBackup.zip\n");
console.log(zip,statSync(zip).size);
