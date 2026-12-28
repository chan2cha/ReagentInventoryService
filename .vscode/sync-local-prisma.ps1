$ErrorActionPreference = 'Stop'

$projectRoot = Split-Path -Parent $PSScriptRoot
$nodeDirectory = Join-Path $env:APPDATA 'fnm\aliases\default'
$env:Path = "$nodeDirectory;$env:Path"

Push-Location $projectRoot
try {
    # Check the effective connection URLs before applying migrations.
    $databaseCheck = @'
for (const name of ['DATABASE_URL', 'DIRECT_URL']) {
    let url;
    try { url = new URL(process.env[name]); } catch {
        throw new Error(name + ' must point to the local development database.');
    }
    if (!['127.0.0.1', 'localhost'].includes(url.hostname) || url.port !== '55432' || url.pathname !== '/reagent_inventory_local' || (url.searchParams.get('schema') || 'public') !== 'public') {
        throw new Error(name + ' must point to the local development database.');
    }
}
'@
    & node.exe --env-file=.env -e $databaseCheck
    if ($LASTEXITCODE -ne 0) { throw 'Local database URL validation failed.' }

    # Skip the native schema engine when all local migrations are already applied.
    $migrationCheck = @'
const { Client } = require('pg');
const fs = require('node:fs');
const db = new Client({connectionString: process.env.DIRECT_URL});
async function checkMigrations() {
    await db.connect();
    try {
        const folders = fs.readdirSync('prisma/migrations', {withFileTypes: true}).filter(entry => entry.isDirectory());
        const { rows } = await db.query('SELECT migration_name, finished_at FROM _prisma_migrations WHERE rolled_back_at IS NULL');
        const applied = new Set(rows.filter(row => row.finished_at).map(row => row.migration_name));
        if (rows.length !== folders.length || !folders.every(entry => applied.has(entry.name))) process.exitCode = 1;
    } finally {
        await db.end();
    }
}
checkMigrations().catch(() => { process.exitCode = 1; });
'@
    & node.exe --env-file=.env -e $migrationCheck
    if ($LASTEXITCODE -ne 0) {
        & npm.cmd run prisma:migrate:deploy
        if ($LASTEXITCODE -ne 0) { throw 'Local database migrations failed.' }
    }

    & npm.cmd run prisma:generate
    if ($LASTEXITCODE -ne 0) { throw 'Prisma Client generation failed.' }
} finally {
    Pop-Location
}
