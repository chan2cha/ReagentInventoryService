import { createHash } from "node:crypto";
import { appendFileSync, constants, copyFileSync, createReadStream, existsSync, mkdirSync,
  readFileSync, readdirSync, renameSync, statSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { connection, filename, runBackup } from "./backup-supabase.mjs";
import {generateReports} from "./backup-reports.mjs";
import {syncReports} from "./portable/report-storage.mjs";

const root = dirname(filename);
const log = join(root, "daily.jsonl");
const command = process.argv[2];
if (process.argv.length !== 3 || !["run", "status"].includes(command)) {
  throw new Error("Expected run or status");
}
process.umask(0o077);
mkdirSync(root, { recursive: true });

function timestamp(name) {
  const s = name.slice(7, 24);
  return new Date(Date.UTC(+s.slice(0, 4), +s.slice(4, 6) - 1, +s.slice(6, 8),
    +s.slice(8, 10), +s.slice(10, 12), +s.slice(12, 14), +s.slice(14)));
}

function archives() {
  return readdirSync(root).filter(name => /^public_\d{17}_[a-f0-9]{8}\.dump$/.test(name)
    && existsSync(join(root, name + ".json"))).sort();
}

async function check(path) {
  const report = JSON.parse(readFileSync(path + ".json", "utf8"));
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  if (report.rehearsal !== false || report.bytes !== statSync(path).size ||
      report.sha256 !== hash.digest("hex") || !report.tables['"Order"']) {
    throw new Error("Invalid archive");
  }
}

async function monthlyCopies(names, now) {
  // Keep the last available snapshot for a missed month end too.
  const months = new Map();
  for (const name of names) {
    const date = timestamp(name);
    const last = new Date(date.getFullYear(), date.getMonth() + 1, 0);
    if (now >= last) months.set(last.toLocaleDateString("sv-SE").slice(0, 7), name);
  }
  for (const [month, name] of months) {
    const source = join(root, name);
    const target = join(root, "monthly", month, name);
    if (existsSync(target) && existsSync(target + ".json")) {
      await check(target);
      await syncReports(root,root,name,{digest:JSON.parse(readFileSync(target+".json","utf8")).sha256},"monthly");
      continue;
    }
    await check(source);
    mkdirSync(dirname(target), { recursive: true });
    for (const suffix of ["", ".json"]) {
      if (existsSync(target + suffix)) continue;
      const temp = target + suffix + "." + process.pid + ".partial";
      copyFileSync(source + suffix, temp, constants.COPYFILE_EXCL);
      renameSync(temp, target + suffix);
    }
    await check(target);
    await syncReports(root,root,name,{digest:JSON.parse(readFileSync(target+".json","utf8")).sha256},"monthly");
    console.log("Monthly copy verified", month, name);
  }
}

let stage = "configuration";
function record(ok) {
  appendFileSync(log, JSON.stringify({ at: new Date(), archive: basename(filename), ok, stage }) + "\n");
}
try {
  if (command === "run") {
    if (process.env.SUPABASE_BACKUP_URL) throw new Error("Unexpected override");
    // A terminated process cannot write a final result. Leave evidence of the attempt.
    stage = "started";
    record(null);
    stage = "backup";
    await runBackup(connection(false), false);
    stage = "checksum";
    await check(filename);
    stage = "restore and Excel";
    await generateReports(filename);
    stage = "monthly";
    await monthlyCopies(archives(), new Date());
    stage = "complete";
    record(true);
  } else {
    stage = "find latest backup";
    const latest = archives().at(-1);
    if (!latest) throw new Error("Missing archive");
    stage = "checksum";
    await check(join(root, latest));
    const hours = (Date.now() - timestamp(latest)) / 3600000;
    console.log("Latest verified:", latest, "age (hours):", hours.toFixed(1));
    if (existsSync(log)) {
      const last = JSON.parse(readFileSync(log, "utf8").trim().split("\n").at(-1));
      console.log("Last daily job:", last);
      if (!last.ok) process.exitCode = 1;
    } else console.log("No daily job recorded yet.");
    if (hours > 26 || hours < 0) {
      console.error("Check backup age");
      process.exitCode = 1;
    }
  }
} catch (error) {
  console.error("Backup task failed at", stage, error.code || error.name);
  if (command === "run") record(false);
  process.exitCode = 1;
}
