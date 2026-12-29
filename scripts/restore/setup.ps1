$ErrorActionPreference='Stop'
$root=Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$dir=Join-Path $root 'data\restore'
[void][IO.Directory]::CreateDirectory($dir)
$owner=Join-Path $dir 'owner.json'
$sid=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value
if(!(Test-Path -LiteralPath $owner)){
  $stream=[IO.File]::Open($owner,'CreateNew','Write','None')
  try{
    $bytes=[Text.Encoding]::UTF8.GetBytes((@{sid=$sid}|ConvertTo-Json))
    $stream.Write($bytes,0,$bytes.Length)
  }finally{$stream.Dispose()}
}
if((Get-Content -LiteralPath $owner -Raw | ConvertFrom-Json).sid -ne $sid){throw '이미 등록된 개발자 계정이 있습니다.'}
$path=Join-Path ([Environment]::GetFolderPath('DesktopDirectory')) '시약관리 복원 관리 (개발자).lnk'
$shell=New-Object -ComObject WScript.Shell
$link=$shell.CreateShortcut($path)
$target=Join-Path $PSHOME 'powershell.exe'
$arguments='-NoProfile -NonInteractive -STA -WindowStyle Hidden -File "' + (Join-Path $PSScriptRoot 'ui.ps1') + '"'
if((Test-Path -LiteralPath $path) -and ($link.TargetPath -ne $target -or $link.Arguments -ne $arguments)){throw '다른 바로가기와 이름이 겹칩니다.'}
$link.TargetPath=$target
$link.Arguments=$arguments
$link.WorkingDirectory=$root
$link.IconLocation="$env:SystemRoot\System32\shell32.dll,46"
$link.Description='개발자 전용 데이터 복원 및 검증'
$link.Save()
Write-Host '개발자 복원 관리 바로가기 등록 완료'
