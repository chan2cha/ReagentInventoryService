$ErrorActionPreference = 'Stop'

$databaseRoot = Join-Path (Split-Path -Parent $PSScriptRoot) 'data\local-postgres'
$pgCtl = Join-Path $databaseRoot 'tools\package\native\bin\pg_ctl.exe'
$cluster = Join-Path $databaseRoot 'cluster'
$log = Join-Path $databaseRoot 'postgres.log'

if (!(Test-Path -LiteralPath $pgCtl) -or !(Test-Path -LiteralPath (Join-Path $cluster 'PG_VERSION'))) {
    throw 'The local PostgreSQL installation or database cluster is missing.'
}

& $pgCtl status -D $cluster
if ($LASTEXITCODE -eq 0) {
    exit 0
}
if ($LASTEXITCODE -ne 3) {
    throw 'Could not check the local PostgreSQL cluster status.'
}

& $pgCtl start -D $cluster -l $log -o '-h 127.0.0.1 -p 55432' -w
if ($LASTEXITCODE -ne 0) {
    throw "Could not start PostgreSQL. See $log."
}
