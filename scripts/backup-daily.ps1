$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $root
$node = Join-Path $env:APPDATA 'fnm\aliases\default\node.exe'
$env:NODE_OPTIONS = ''
$env:NODE_PATH = ''
if (!(Test-Path -LiteralPath $node -PathType Leaf)) { throw 'Default fnm Node executable is missing.' }
& $node 'scripts\backup-daily.mjs' run
exit $LASTEXITCODE
