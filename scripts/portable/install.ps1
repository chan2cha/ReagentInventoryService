$ErrorActionPreference='Stop'
$root=Split-Path -Parent $PSScriptRoot
$desktop=[Environment]::GetFolderPath('DesktopDirectory')
if (!$desktop) { throw '바탕화면 경로를 찾지 못했습니다.' }
foreach ($file in 'ui.ps1','backup.ps1','backup.ico','runtime\window.xaml','runtime\node.exe') {
    if (!(Test-Path -LiteralPath (Join-Path $PSScriptRoot $file) -PathType Leaf)) {
        throw '압축을 모두 풀고 program 폴더와 최초설치.bat을 함께 보관하세요.'
    }
}
$path=Join-Path $desktop '시약관리 백업프로그램.lnk'
$target=Join-Path $PSHOME 'powershell.exe'
$arguments='-NoProfile -NonInteractive -STA -WindowStyle Hidden -File "' + (Join-Path $PSScriptRoot 'ui.ps1') + '"'
$icon=(Join-Path $PSScriptRoot 'backup.ico')+',0'
$shell=New-Object -ComObject WScript.Shell
$link=$shell.CreateShortcut($path)
$exists=Test-Path -LiteralPath $path
if ($exists -and ($link.TargetPath -ne $target -or $link.Arguments -ne $arguments)) {
    throw '바탕화면에 같은 이름의 다른 바로가기가 있습니다. 기존 바로가기를 확인하고 이름을 변경한 뒤 다시 실행하세요.'
}
if (!$exists -or $link.WorkingDirectory -ne $root -or $link.IconLocation.Replace(', ', ',') -ne $icon) {
    $link.TargetPath=$target
    $link.Arguments=$arguments
    $link.WorkingDirectory=$root
    $link.IconLocation=$icon
    $link.Description='시약관리 자동 백업 및 NAS 관리'
    $link.Save()
}
Start-Process -FilePath $path
