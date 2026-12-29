import { randomUUID, createHash } from "node:crypto";
import { createReadStream, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join, resolve } from "node:path";
import { parseEnv } from "node:util";
import { pathToFileURL } from "node:url";
import pg from "pg";
import { evidence,compare } from "./backup-evidence.mjs";

const rehearsal = process.argv.includes("--local-test");
const restore = process.argv.includes("--verify-restore");
const bin = process.env.PG_BIN || "data/local-postgres/backup-tools/pgsql/bin";
const bundledCA = resolve("data/local-postgres/backup-tools/prod-ca-2021.crt");
const caFile = process.env.PGSSLROOTCERT || (existsSync(bundledCA) ? bundledCA : undefined);
const directory = resolve("backups", rehearsal ? "local-test" : "supabase");
const stamp = new Date().toISOString().replace(/\D/g, "") + "_" + randomUUID().slice(0, 8);
const archive = process.argv.find(arg => arg.startsWith("--archive="))?.slice(10);
if (archive && (!restore || !/^public_\d{17}_[a-f0-9]{8}\.dump$/.test(archive))) throw new Error("Invalid archive option");
export const filename = join(directory, archive || `public_${stamp}.dump`);
let stage = "configuration";

export function connection(local) {
  const file = local ? ".env" : ".env.supabase-migration";
  const value = !local && process.env.SUPABASE_BACKUP_URL ||
    (existsSync(file) && parseEnv(readFileSync(file, "utf8")).DIRECT_URL);
  if (!value) throw new Error(`Set DIRECT_URL in ${file}`);
  const url = new URL(value);
  const host = url.hostname;
  if (!["postgres:", "postgresql:"].includes(url.protocol) || !url.username || !url.password ||
      (url.searchParams.get("schema") || "public") !== "public") throw new Error("Invalid connection");
  if (local) {
    if (host !== "127.0.0.1" || url.port !== "55432" || url.pathname !== "/reagent_inventory_local") {
      throw new Error("Unexpected development database");
    }
  } else if (!/^(db\.[a-z0-9-]+\.supabase\.co|[a-z0-9-]+\.pooler\.supabase\.com)$/.test(host) ||
      (url.port || "5432") !== "5432" || url.pathname !== "/postgres") {
    throw new Error("Expected Supabase direct or session pooler on port 5432");
  }
  return {
    host, port: Number(url.port || 5432), database: url.pathname.slice(1),
    user: decodeURIComponent(url.username), password: decodeURIComponent(url.password),
    ssl: local ? false : { rejectUnauthorized: true, ...(caFile && {
      ca: readFileSync(caFile, "utf8")
    }) }, connectionTimeoutMillis: 20000
  };
}

export function tool(name, args, config) {
  const exe = name + (process.platform === "win32" ? ".exe" : "");
  const program = existsSync(join(bin, exe)) ? resolve(bin, exe) : exe;
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    /^(PATH|SystemRoot|TEMP|TMP|HOME|USERPROFILE|APPDATA|LOCALAPPDATA|PGSSLROOTCERT)$/i.test(key)));
  if (config) Object.assign(env, {
    ...(config.ssl && caFile && { PGSSLROOTCERT: caFile }),
    PGHOST: config.host, PGPORT: String(config.port), PGDATABASE: config.database,
    PGUSER: config.user, PGPASSWORD: config.password, PGCONNECT_TIMEOUT: "20",
    PGSSLMODE: config.ssl ? "verify-full" : "disable",
    PGOPTIONS: config.ssl ? "-c default_transaction_read_only=on" : ""
  });
  const result = spawnSync(program, args, { env, windowsHide: true, stdio: ["ignore", "ignore", "pipe"] });
  if (result.error) throw new Error(`${name}: ${result.error.code}`);
  if (result.status !== 0) throw new Error(`${name} failed: ${String(result.stderr).slice(0, 400)}`);
}

export async function counts(client) {
  const { rows } = await client.query(`SELECT quote_ident(tablename) AS name FROM pg_tables
    WHERE schemaname='public' ORDER BY tablename COLLATE "C"`);
  const totals = {};
  for (const { name } of rows) {
    const result = await client.query(`SELECT count(*)::text AS n FROM public.${name}`);
    totals[name] = result.rows[0].n;
  }
  if (!totals['"Order"'] || !totals['"Shipment"'] || !totals['"WarehouseStock"']) {
    throw new Error("Expected inventory tables missing");
  }
  return totals;
}

export async function backup(config, filenameOverride) {
  return writeSnapshot(config,filenameOverride??filename);
}
async function writeSnapshot(config,filename) {
  const source = new pg.Client(config);
  stage = "connect to source";
  await source.connect();
  try {
    stage = "read-only snapshot";
    await source.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const {id:snapshot,at:snapshotAt} = (await source.query("SELECT pg_export_snapshot() AS id, now() AS at")).rows[0];
    const tables = await counts(source);
    stage = "pg_dump";
    tool("pg_dump", ["--no-password", "--format=custom", "--schema=public", "--no-owner", "--no-acl",
      "--lock-wait-timeout=15s", "--snapshot=" + snapshot, "--file=" + filename + ".partial"], config);
    stage = "snapshot hashes";
    const digests=await evidence(source,tables);
    await source.query("COMMIT");
    stage = "archive verification";
    tool("pg_restore", ["--list", filename + ".partial"]);
    const hash = createHash("sha256");
    for await (const chunk of createReadStream(filename + ".partial")) hash.update(chunk);
    renameSync(filename + ".partial", filename);
    const report = { rehearsal, tables, snapshotAt, ...digests, bytes: statSync(filename).size, sha256: hash.digest("hex") };
    writeFileSync(filename + ".json", JSON.stringify(report, null, 2), { flag: "wx", mode: 0o600 });
    console.log("Backup:", filename, report.bytes, "bytes");
    return tables;
  } finally {
    await source.end();
  }
}

async function prepareLocal(client) {
  const migration = "20261224090000_shortage_adjustment";
  const { rowCount } = await client.query("SELECT 1 FROM _prisma_migrations WHERE migration_name=$1 AND finished_at IS NOT NULL AND rolled_back_at IS NULL", [migration]);
  if (rowCount) return;
  const sql = readFileSync(join("prisma/migrations", migration, "migration.sql"), "utf8");
  await client.query("BEGIN");
  try {
    await client.query(sql);
    await client.query(`INSERT INTO _prisma_migrations (id, checksum, migration_name, finished_at, applied_steps_count)
      VALUES ($1, $2, $3, now(), 1)`, [randomUUID(), createHash("sha256").update(sql).digest("hex"), migration]);
    await client.query("COMMIT");
    console.log("Applied to local restore only:", migration);
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  }
}

export async function verify(prepare, archivePath = filename, qa = false, created = () => {}, verified = () => {}) {
  stage = "verify checksum";
  const report = JSON.parse(readFileSync(archivePath + ".json", "utf8"));
  if (qa && (report.rehearsal !== false || report.bytes !== statSync(archivePath).size)) throw new Error("Invalid QA archive");
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(archivePath)) hash.update(chunk);
  if (report.sha256 !== hash.digest("hex")) throw new Error("Archive checksum mismatch");
  const tables = report.tables;
  stage = "create isolated local database";
  const local = connection(true);
  const restoreId = new Date().toISOString().replace(/\D/g, "") + "_" + randomUUID().slice(0, 8);
  const target = { ...local, database: (qa ? "reagent_qa_" : "reagent_restore_") + restoreId };
  const admin = new pg.Client(local);
  await admin.connect();
  try {
    await admin.query(`CREATE DATABASE "${target.database}" TEMPLATE template0`);
    created(target.database);
    console.log("Created local DB:", target.database);
  } finally {
    await admin.end();
  }
  stage = "restore";
  tool("pg_restore", ["--no-password", "--no-owner", "--no-acl", "--schema=public", "--single-transaction",
    "--exit-on-error", "--dbname=" + target.database, archivePath], target);
  stage = "compare table counts";
  const client = new pg.Client(target);
  await client.connect();
  try {
    const actualTables=await counts(client);
    if (JSON.stringify(actualTables) !== JSON.stringify(tables)) throw new Error("Row counts differ");
    console.log("Matching table counts:", Object.keys(tables).length);
    if(report.hashes){
      stage = "restore contents";
      await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
      const check=compare(archivePath,report,{tables:actualTables,...await evidence(client,actualTables)});
      await client.query("COMMIT");
      if(check.schema!=="정상"||check.rows.some(r=>r.result!=="정상"))throw new Error("Restored snapshot differs");
      verified(check);
      console.log("Verified table contents and schema before local changes");
    } else verified(compare(archivePath,report,{tables:actualTables}));
    if (prepare) {
      stage = "local restore migration";
      await prepareLocal(client);
    }
  } finally {
    await client.end();
  }
  stage = "Prisma application queries";
  const { PrismaClient } = await import("@prisma/client");
  const { PrismaPg } = await import("@prisma/adapter-pg");
  const db = new PrismaClient({ adapter: new PrismaPg(target) });
  try {
    await db.order.findMany({ take: 5, include: { client: true, items: true, shortageFromShipment: true } });
    await db.warehouseStock.findMany({ take: 5, include: { reagentLot: true } });
    await db.shipment.findMany({ take: 5, include: { items: true, shortageReorder: true } });
    await db.replacement.findMany({ take: 5 });
    await db.orderSet.findMany({ take: 5, include: { items: true } });
    console.log("Prisma checks passed: orders, stock, shipments, replacements, order sets");
  } finally {
    await db.$disconnect();
  }
  return target;
}

export function restoreQa(name) {
  if (!/^public_\d{17}_[a-f0-9]{8}\.dump$/.test(name)) throw new Error("Invalid QA archive name");
  return verify(false, resolve("backups", "supabase", name), true);
}

export async function runBackup(source, verifyRestore, prepare = false) {
  process.umask(0o077);
  if (verifyRestore) connection(true);
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  tool("pg_dump", ["--version"]);
  tool("pg_restore", ["--version"]);
  const tables = source ? await backup(source) : undefined;
  if (verifyRestore) await verify(prepare);
  return tables;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await runBackup(archive ? null : connection(rehearsal), restore, process.argv.includes("--prepare-local"));
    if (!archive && !rehearsal) {
      stage = "Excel and restore evidence";
      const {generateReports}=await import("./backup-reports.mjs");
      await generateReports(filename);
    }
  } catch (error) {
    const message = String(error.message).replace(/postgres(?:ql)?:\/\/\S+/gi, "[redacted]").slice(0, 500);
    console.error(stage, error.code || "", message);
    process.exitCode = 1;
  }
}
