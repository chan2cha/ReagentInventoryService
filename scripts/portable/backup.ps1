param(
  [ValidateSet("install","remove","auto","run","sync","status","monthly")][string]$Mode,
  [string]$NasPath, [string]$At, [string]$Days, [SecureString]$Secret, [switch]$Gui, [int]$Months=12
)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$appRoot = Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $appRoot
[Environment]::CurrentDirectory = $appRoot
$node = Join-Path $PSScriptRoot 'runtime\node.exe'
$name = 'ReagentInventory-Portable-NAS'
$env:PG_BIN = Join-Path $PSScriptRoot 'runtime\pgsql\bin'
$env:PGSSLROOTCERT = Join-Path $PSScriptRoot 'runtime\prod-ca-2021.crt'
$env:NODE_PATH = ''
$env:NODE_OPTIONS = ''
$env:SUPABASE_BACKUP_URL = ''
if ($Gui) { $env:REAGENT_BACKUP_GUI='1' }
$mutex = [Threading.Mutex]::new($false,'Local\ReagentInventoryPortableBackup')
$locked = $false
$step = '초기화'
function Invoke-PortableBackup([string]$Verb, [SecureString]$Key) {
    try {
        if ($Key) { $env:SUPABASE_BACKUP_URL = [Net.NetworkCredential]::new('', $Key).Password }
        & $node (Join-Path $PSScriptRoot 'runtime\main.mjs') $Verb
        if ($LASTEXITCODE -ne 0) { throw 'Backup failed' }
    } finally { $env:SUPABASE_BACKUP_URL = '' }
}
try {
    if ($Gui -and $Mode -eq 'install') {
        $step='입력 정보 확인'
        $fields=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String([Console]::ReadLine())) | ConvertFrom-Json
        $NasPath=$fields.nas
        $At=$fields.time
        $Days=$fields.days
        if ($null -ne $fields.months) { $Months=[int]$fields.months }
        if ($fields.key) { $Secret=$fields.key | ConvertTo-SecureString }
        else { $Secret=Get-Content -LiteralPath 'state\connection.dpapi' | ConvertTo-SecureString }
        if (!$NasPath -or !$At -or !$Days -or !$Secret) { throw 'missing' }
    }
    try { $locked = $mutex.WaitOne(0) } catch [Threading.AbandonedMutexException] { $locked = $true }
    if (!$locked) { $step='이미 다른 작업이 실행 중입니다'; throw 'busy' }
    if ($Mode -in @('install','remove','status')) {
        $step='예약 작업 확인'
        $task = Get-ScheduledTask -TaskName $name -TaskPath '\' -ErrorAction SilentlyContinue
        if ($task -and $task.Actions[0].WorkingDirectory -ne $appRoot) {
            $step='다른 폴더에 같은 이름의 예약 작업이 있습니다'; throw 'other'
        }
    }
    if ($Mode -eq 'remove') {
        if ($task) { Unregister-ScheduledTask -TaskName $name -TaskPath '\' -Confirm:$false }
        Write-Host '자동 백업 해제 완료. 백업과 설정은 유지됩니다.'
    } elseif ($Mode -eq 'install') {
        $step='설치 경로 확인'
        if ($appRoot.StartsWith('\\') -or [IO.DriveInfo]::new([IO.Path]::GetPathRoot($appRoot)).DriveType -ne 'Fixed') { throw 'local only' }
        if (!$NasPath) { $NasPath = (Read-Host '쓰기 가능한 NAS 전용 폴더 전체 경로').Trim('"') }
        if (!$At) { $At = Read-Host '매일 실행 시각 HH:mm (기본 09:00)' }
        if (!$At) { $At='09:00' }
        if (!$Days) { $Days = Read-Host '일간 보관 일수 30~3650 (기본 30)' }
        if (!$Days) { $Days='30' }
        $step='시간 및 보관 일수 확인'
        if ($Months -notin 12,24,36) { throw 'months' }
        if ($At -notmatch '^([01][0-9]|2[0-3]):[0-5][0-9]$' -or $Days -notmatch '^\d{2,4}$' -or [int]$Days -lt 30 -or [int]$Days -gt 3650) { throw 'input' }
        $step='NAS 경로 및 쓰기 권한 확인'
        if ($NasPath -notmatch '^(\\\\[^\\]+\\[^\\]+|[a-zA-Z]:\\)') { throw 'absolute path required' }
        $folder = Get-Item -LiteralPath $NasPath
        if (!$folder.PSIsContainer -or $folder.FullName.StartsWith($appRoot,[StringComparison]::OrdinalIgnoreCase)) { throw 'path' }
        $probe=Join-Path $folder.FullName ([guid]::NewGuid().ToString()+'.tmp')
        [IO.File]::WriteAllText($probe,'test')
        if ([IO.File]::ReadAllText($probe) -ne 'test') { throw 'read' }
        [IO.File]::Delete($probe)
        $step='PostgreSQL 도구 확인'
        foreach ($tool in @('pg_dump.exe','pg_restore.exe')) {
            & (Join-Path $env:PG_BIN $tool) --version
            if ($LASTEXITCODE -ne 0) { throw 'tool' }
        }
        $step='운영 DB 접속 정보 확인'
        if (!$Secret) { $Secret=Read-Host '관리자용 Supabase DIRECT_URL 입력 (화면에 표시되지 않음)' -AsSecureString }
        Invoke-PortableBackup 'check' $Secret
        $step='설정 저장'
        [IO.Directory]::CreateDirectory((Join-Path $appRoot 'state')) | Out-Null
        $id=[guid]::NewGuid().ToString()
        if (Test-Path -LiteralPath 'state\config.json') {
            $old=Get-Content -LiteralPath 'state\config.json' -Raw -Encoding UTF8 | ConvertFrom-Json
            if ($old.nas -eq $folder.FullName) { $id=$old.id }
            else { $step='기존 NAS 경로와 다릅니다. 새 폴더에 설치하세요'; throw 'different path' }
        }
        $Secret | ConvertFrom-SecureString | Set-Content -LiteralPath 'state\connection.dpapi' -Encoding ascii
        @{nas=$folder.FullName; days=[int]$Days; months=$Months; id=$id; time=$At} | ConvertTo-Json | Set-Content -Encoding UTF8 -LiteralPath 'state\config.json'
        $step='Windows 작업 스케줄러 등록'
        $arg='-NoProfile -NonInteractive -WindowStyle Hidden -File "' + $PSCommandPath + '" -Mode auto'
        $shell=Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
        if (!(Test-Path -LiteralPath $shell -PathType Leaf)) { throw 'Windows PowerShell missing' }
        $action=New-ScheduledTaskAction -Execute $shell -Argument $arg -WorkingDirectory $appRoot
        $trigger=New-ScheduledTaskTrigger -Daily -At $At
        $settings=New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -MultipleInstances IgnoreNew -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 15) -ExecutionTimeLimit (New-TimeSpan -Minutes 90)
        $principal=New-ScheduledTaskPrincipal -UserId ([Security.Principal.WindowsIdentity]::GetCurrent().Name) -LogonType Interactive -RunLevel Limited
        Register-ScheduledTask -TaskName $name -Action $action -Trigger $trigger -Settings $settings -Principal $principal -Force | Out-Null
        Write-Host "매일 $At 예약 등록 완료. 지금 백업으로 실제 접속을 확인하세요."
    } else {
        if ($Mode -eq 'status') {
            if ($task) {
                $info=Get-ScheduledTaskInfo -TaskName $name
                if ($Gui) {
                    if ($info.LastTaskResult -eq 267011) { Write-Host '아직 예약 실행 이력이 없습니다.' }
                    else { Write-Host "최근 예약 실행  $($info.LastRunTime.ToString('yyyy-MM-dd HH:mm'))" }
                    Write-Host "다음 실행  $($info.NextRunTime.ToString('yyyy-MM-dd HH:mm'))"
                } else { $info | Format-List LastRunTime,LastTaskResult,NextRunTime }
            }
            else { Write-Host '자동 백업 예약 없음' }
        }
        $step='백업 설정 불러오기'
        if ($Mode -in @('run','auto')) {
            $Secret = Get-Content -LiteralPath 'state\connection.dpapi' | ConvertTo-SecureString
        }
        $step='백업 또는 상태 확인'
        Invoke-PortableBackup $Mode $Secret
    }
} catch {
    if (!$Gui -or $step -ne '백업 또는 상태 확인') {
        Write-Host "작업 실패 단계 - $step" -ForegroundColor Red
    }
    exit 1
} finally {
    if ($locked) { $mutex.ReleaseMutex() }
    $mutex.Dispose()
}
