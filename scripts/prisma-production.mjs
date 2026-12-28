import { createHash, randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import pg from "pg";
import { connection, runBackup } from "./backup-supabase.mjs";

// The Windows schema engine is unavailable here. Only reviewed, transactional SQL is eligible.
const approved = "20261224090000_shortage_adjustment";
const approvedHash = "c149d7fdf71d761abdfe40774c822ddb7f7e6f8b6b93c0c683bbbded8b49e0af";
const digest = sql => createHash("sha256").update(sql).digest("hex");
const migrations = new Map(readdirSync("prisma/migrations", { withFileTypes: true })
  .filter(entry => entry.isDirectory()).map(entry => entry.name).sort()
  .map(name => [name, readFileSync(`prisma/migrations/${name}/migration.sql`, "utf8")]));

async function status(db) {
  const { rows } = await db.query(`SELECT migration_name, checksum, finished_at
    FROM public._prisma_migrations WHERE rolled_back_at IS NULL ORDER BY migration_name COLLATE "C"`);
  const names = [...migrations.keys()];
  for (const [i, row] of rows.entries()) {
    if (!row.finished_at || row.migration_name !== names[i]) throw new Error("Migration history diverged or failed");
    const sql = migrations.get(names[i]);
    if (!["\n", "\r\n"].some(eol => digest(sql.replace(/\r?\n/g, eol)) === row.checksum)) {
      throw new Error("Migration checksum mismatch: " + names[i]);
    }
  }
  const pending = names.slice(rows.length);
  const columns = await db.query(`SELECT column_name, data_type, is_nullable, column_default
    FROM information_schema.columns WHERE table_schema='public' AND table_name='Order'
    AND column_name IN ('shortageAdjusted','shortageReason','shortageRevision') ORDER BY column_name COLLATE "C"`);
  const expected = pending.includes(approved) ? [] : [
    ["shortageAdjusted", "boolean", "NO", "false"],
    ["shortageReason", "text", "YES", null],
    ["shortageRevision", "integer", "NO", "0"]
  ];
  if (JSON.stringify(columns.rows.map(row => Object.values(row))) !== JSON.stringify(expected)) {
    throw new Error("Order column definitions do not match the migration history");
  }
  console.log(`Supabase public: ${rows.length}/${names.length} applied. Pending: ${pending.join(", ") || "none"}`);
  return pending;
}

async function deploy(config, sql) {
  const tables = await runBackup(config, true, true);
  const db = new pg.Client(config);
  await db.connect();
  try {
    await db.query("BEGIN");
    await db.query("SET LOCAL lock_timeout = '5s'");
    await db.query("SET LOCAL statement_timeout = '30s'");
    await db.query("SET LOCAL search_path = public");
    await db.query("SELECT pg_advisory_xact_lock(72707369)");
    const pending = await status(db);
    if (pending.length !== 1 || pending[0] !== approved) throw new Error("Pending migrations changed");
    const before = await db.query('SELECT count(*)::text AS n FROM public."Order"');
    if (before.rows[0].n !== tables['"Order"']) throw new Error("Orders changed since backup; retry with fresh backup");
    await db.query(sql);
    await db.query(`INSERT INTO public._prisma_migrations
      (id, checksum, migration_name, finished_at, applied_steps_count)
      VALUES ($1,$2,$3,clock_timestamp(),1)`, [randomUUID(), digest(sql), approved]);
    const result = await db.query(`SELECT count(*)::text AS n,
      count(*) FILTER (WHERE "shortageAdjusted" OR "shortageRevision" <> 0 OR "shortageReason" IS NOT NULL)::int AS invalid
      FROM public."Order"`);
    if (result.rows[0].invalid || result.rows[0].n !== before.rows[0].n) throw new Error("Order validation failed");
    await status(db);
    await db.query("COMMIT");
    console.log("Committed", approved, "orders checked:", result.rows[0].n);
  } catch (error) {
    await db.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    await db.end();
  }
}

async function main() {
  const command = process.argv[2];
  if (!["status", "deploy"].includes(command) || process.argv.length !== 3 || process.env.SUPABASE_BACKUP_URL) {
    throw new Error("Use status or deploy with .env.supabase-migration only");
  }
  const config = connection(false);
  const db = new pg.Client(config);
  await db.connect();
  let pending;
  try {
    await db.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    pending = await status(db);
    await db.query("COMMIT");
  } finally {
    await db.end();
  }
  if (!pending.length) return;
  if (command === "status") {
    process.exitCode = 1;
    return;
  }
  const sql = migrations.get(approved);
  if (pending.length !== 1 || pending[0] !== approved || digest(sql.replaceAll("\r\n", "\n")) !== approvedHash) {
    throw new Error("Pending SQL requires review before production deployment");
  }
  await deploy(config, sql);
}

main().catch(error => {
  console.error("Production migration stopped:", error.code || error.message);
  process.exitCode = 1;
});
