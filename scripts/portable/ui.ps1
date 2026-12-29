$ErrorActionPreference='Stop'
Add-Type -AssemblyName PresentationFramework,System.Windows.Forms
$appRoot=Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $appRoot
$window=[Windows.Markup.XamlReader]::Parse([IO.File]::ReadAllText("$PSScriptRoot\runtime\window.xaml"))
$window.Icon=[Windows.Media.Imaging.BitmapFrame]::Create([Uri]::new("$PSScriptRoot\backup.ico"))
$window.MaxHeight=[System.Windows.SystemParameters]::WorkArea.Height
$ui=@{}
foreach($n in 'Badge','Browse','Nas','Hour','Minute','Days','Months','Monthly','Secret','Hint','Save','Remove','Status','Result','Busy','Details','Report','Run','Sync','Open','Excel') {
    $ui[$n]=$window.FindName($n)
}
0..23 | ForEach-Object { [void]$ui.Hour.Items.Add(('{0:00}' -f $_)) }
0..59 | ForEach-Object { [void]$ui.Minute.Items.Add(('{0:00}' -f $_)) }
30,60,90,180,365,730 | ForEach-Object { [void]$ui.Days.Items.Add("$_"+"일") }
$ui.Hour.SelectedIndex=9
$ui.Minute.SelectedIndex=0
$ui.Days.SelectedIndex=0
12,24,36 | ForEach-Object { [void]$ui.Months.Items.Add("$_"+"개월") }
$ui.Months.SelectedIndex=0
$script:job=$null
$timer=New-Object Windows.Threading.DispatcherTimer
$timer.Interval=[TimeSpan]::FromMilliseconds(250)
function Notify($message) {
    [void][Windows.MessageBox]::Show($window,$message,'시약관리 자동 백업','OK','Information')
}
function Refresh-Form {
    $ready=(Test-Path -LiteralPath 'state\config.json') -and (Test-Path -LiteralPath 'state\connection.dpapi')
    foreach($key in 'Run','Sync','Status','Monthly','Remove') { $ui[$key].IsEnabled=$ready }
    $ui.Open.IsEnabled=Test-Path -LiteralPath 'backups\supabase' -PathType Container
    if (!$ready) { return }
    $cfg=Get-Content -Raw -Encoding UTF8 -LiteralPath 'state\config.json' | ConvertFrom-Json
    $ui.Nas.Text=$cfg.nas
    $ui.Hour.SelectedIndex=[int]$cfg.time.Split(':')[0]
    $ui.Minute.SelectedIndex=[int]$cfg.time.Split(':')[1]
    $ui.Days.Text="$($cfg.days)일"
    $script:savedMonths=if($cfg.months -in 12,24,36){[int]$cfg.months}else{12}
    $ui.Months.SelectedItem="$script:savedMonths"+"개월"
    $ui.Save.Content='예약 설정 저장'
    $ui.Hint.Text='접속 주소가 저장되어 있습니다. 변경할 때만 새 주소를 입력하세요.'
    $script:savedTime=$cfg.time
    $ui.Badge.Text="설정 시각  $($cfg.time)"
    $ui.Result.Text='상태 확인을 누르면 예약 여부와 최근 백업 결과를 확인할 수 있습니다.'
}
function Start-BackupAction($verb) {
    if ($script:job) {return}
    $payload=''
    if ($verb -eq 'install') {
        $nas=$ui.Nas.Text.Trim().Trim('"')
        $days=$ui.Days.Text.Trim().TrimEnd('일').Trim()
        if (!$nas) { Notify 'NAS 보관 폴더를 선택하세요.'; return }
        if ($days -notmatch '^\d{2,4}$' -or [int]$days -lt 30 -or [int]$days -gt 3650) {Notify '보관 기간은 30일부터 3650일까지 선택하세요.';return}
        $key=''
        if ($ui.Secret.SecurePassword.Length) { $key=ConvertFrom-SecureString $ui.Secret.SecurePassword }
        elseif (!(Test-Path -LiteralPath 'state\connection.dpapi')) {Notify '처음 등록할 때는 관리자의 DB 접속 주소가 필요합니다.';return}
        $time="$($ui.Hour.SelectedItem):$($ui.Minute.SelectedItem)"
        $months=@(12,24,36)[$ui.Months.SelectedIndex]
        $fields=@{nas=$nas;time=$time;days=$days;months=$months;key=$key} | ConvertTo-Json -Compress
        $payload=[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($fields))
        $question="매일 $time 백업을 예약할까요?`n`n$nas`nPC와 NAS의 일간 백업은 ${days}일 후 자동 정리됩니다."
        $question+=[Environment]::NewLine+"NAS 월간 백업은 지난달부터 $months"+"개월 보관합니다."
        if ($script:savedMonths -and $months -lt $script:savedMonths) {
            $question+=[Environment]::NewLine+'기간을 줄이면 다음 정상 동기화 때 기간이 지난 월간 백업이 삭제됩니다.'
        }
    } elseif ($verb -eq 'run') { $question='지금 운영 DB를 백업하고 NAS에 복사할까요?' }
    elseif ($verb -eq 'remove') { $question='자동 백업 예약을 해제할까요? 기존 백업 파일과 저장된 설정은 유지됩니다.' }
    elseif ($verb -eq 'sync') { $question='저장된 NAS 폴더로 누락된 파일을 다시 보내고 보관 기간이 지난 파일을 정리할까요?' }
    else { $question='' }
    if ($question -and [Windows.MessageBox]::Show($window,$question,'작업 확인','YesNo','Question','No') -ne 'Yes') {return}
    $info=New-Object Diagnostics.ProcessStartInfo
    $info.FileName="$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe"
    $info.WorkingDirectory=$appRoot
    $info.Arguments='-NoProfile -NonInteractive -File "'+$PSScriptRoot+'\backup.ps1" -Mode '+$verb+' -Gui'
    $info.UseShellExecute=$false
    $info.CreateNoWindow=$true
    $info.RedirectStandardInput=$true
    $info.RedirectStandardOutput=$true
    $info.RedirectStandardError=$true
    $info.StandardOutputEncoding=[Text.Encoding]::UTF8
    try {
        $p=[Diagnostics.Process]::Start($info)
        $script:job=@{p=$p;verb=$verb;output=$p.StandardOutput.ReadToEndAsync();errors=$p.StandardError.ReadToEndAsync()}
        if ($payload) { $p.StandardInput.WriteLine($payload) }
        $p.StandardInput.Close()
        $ui.Secret.Clear()
        $ui.Result.Foreground='#435B75'
        $ui.Result.Text='작업을 처리하고 있습니다. 완료될 때까지 기다려 주세요.'
        $ui.Busy.Visibility='Visible'
        $ui.Details.Visibility='Collapsed'
        $window.FindName('Panel').IsEnabled=$false
        $timer.Start()
    } catch { $script:job=$null; Notify '실행에 실패했습니다. Windows 실행 권한과 프로그램 폴더를 확인하세요.' }
}
$timer.Add_Tick({
    $j=$script:job
    if (!$j.p.HasExited) {return}
    $timer.Stop()
    $script:job=$null
    $window.FindName('Panel').IsEnabled=$true
    $ui.Busy.Visibility='Collapsed'
    $ok=$j.p.ExitCode -eq 0
    $text=$j.output.Result.Trim()
    $j.p.Dispose()
    if ($j.verb -eq 'install' -and $ok) {Refresh-Form}
    if ($j.verb -eq 'run') { $ui.Open.IsEnabled=Test-Path -LiteralPath 'backups\supabase' }
    if ($text -match '자동 백업 예약 없음|자동 백업 해제 완료') { $ui.Badge.Text='예약 해제됨' }
    elseif ($text -match '다음 실행|예약 등록 완료') { $ui.Badge.Text='매일  '+$script:savedTime }
    $ui.Report.Text=$text.Replace('NextRunTime','다음 실행').Replace('LastRunTime','최근 예약 실행').Replace('LastTaskResult','실행 결과 코드')
    $ui.Details.Visibility='Visible'
    $ui.Details.IsExpanded=(!$ok -or $j.verb -in 'status','monthly')
    $ui.Report.Height=if($j.verb -eq 'monthly'){218}else{124}
    $ui.Report.ScrollToHome()
    if ($j.verb -eq 'monthly') {
        $ui.Result.Foreground=if($ok){'#126953'}else{'#AE303A'}
        $ui.Result.Text=if($ok){'월간 현황을 확인했습니다. 백업이 없는 달은 별도 파일이 없습니다.'}
          elseif($text -match 'NAS 월간 현황'){'월간 백업을 확인하세요. NAS 재전송 후에도 문제가 있으면 관리자에게 문의하세요.'}
          else{'NAS 연결과 저장된 설정을 확인하세요.'}
    } elseif ($ok) {
        $ui.Result.Foreground='#126953'
        $ui.Result.Text=@{install='등록했습니다. 지금 백업을 눌러 DB 연결과 NAS 복사를 확인하세요.';remove='예약을 해제했습니다. 기존 파일과 설정은 보존됩니다.';run='DB 백업과 NAS 복사를 마쳤습니다. 업무·검증 엑셀에서 결과를 확인하세요.';sync='NAS 전송과 파일 검사를 완료했습니다.';status='최근 PC와 NAS 백업 파일이 일치합니다.'}[$j.verb]
    } else {
        $ui.Result.Foreground='#AE303A'
        $ui.Result.Text=switch -Regex ($text) {
          '기존 NAS 경로' {'NAS를 변경하려면 새 폴더에 프로그램을 설치하세요.';break}
          '아직 백업 파일이 없습니다' {'아직 백업 파일이 없습니다. 지금 백업을 눌러 첫 백업을 만들어 주세요.';break}
          '복원 검증 또는 엑셀 생성 실패' {'DB 백업은 유지됩니다. 임시 폴더와 검증 결과를 확인한 뒤 NAS 재전송을 눌러 주세요.';break}
          'NAS 연결|NAS 경로 및 쓰기' {'회사 공유 폴더의 연결, 쓰기 권한과 남은 공간을 확인하세요.';break}
          'DB 백업 실패|운영 DB 접속 정보' {'인터넷 연결과 관리자가 입력한 DB 접속 주소를 확인하세요.';break}
          '로컬 파일 확인' {'PC 백업을 확인할 수 없습니다. 지금 백업을 실행해 주세요.';break}
          '미복사 파일 [1-9]' {'누락된 파일이 있습니다. NAS 재전송을 눌러 주세요.';break}
          default {'작업을 완료하지 못했습니다. 상세 결과 또는 Windows 실행 권한을 확인하세요.'}
        }
    }
    $ui.Result.BringIntoView()
})
$ui.Browse.Add_Click({
    $dialog=New-Object Windows.Forms.FolderBrowserDialog
    $dialog.Description='회사 NAS에서 백업을 보관할 전용 폴더를 선택하세요.'
    $dialog.SelectedPath=$ui.Nas.Text
    if ($dialog.ShowDialog() -eq 'OK') {$ui.Nas.Text=$dialog.SelectedPath}
    $dialog.Dispose()
})
$ui.Excel.Add_Click({
    $dir=Join-Path $appRoot 'backups\supabase\reports'
    if (!(Test-Path -LiteralPath $dir)) { Notify '새 백업을 만들거나 NAS 재전송을 실행해 주세요.';return }
    Start-Process -FilePath 'explorer.exe' -ArgumentList ('"'+$dir+'"')
})
$ui.Open.Add_Click({Start-Process -FilePath 'explorer.exe' -ArgumentList ('"'+$appRoot+'\backups\supabase"')})
$ui.Save.Add_Click({Start-BackupAction 'install'})
$ui.Run.Add_Click({Start-BackupAction 'run'})
$ui.Sync.Add_Click({Start-BackupAction 'sync'})
$ui.Remove.Add_Click({Start-BackupAction 'remove'})
$ui.Status.Add_Click({Start-BackupAction 'status'})
$ui.Monthly.Add_Click({Start-BackupAction 'monthly'})
$window.Add_Closing({param($sender,$eventArgs) if ($script:job) { $eventArgs.Cancel=$true;Notify '처리 중인 작업이 완료된 후 닫아 주세요.' }})
Refresh-Form
[void]$window.ShowDialog()
