$ErrorActionPreference='Stop'
Add-Type -AssemblyName PresentationFramework,System.Windows.Forms
$root=Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
Set-Location -LiteralPath $root
$dir=Join-Path $root 'data\restore'
$owner=Join-Path $dir 'owner.json'
if(!(Test-Path -LiteralPath $owner) -or (Get-Content -LiteralPath $owner -Raw|ConvertFrom-Json).sid -ne [Security.Principal.WindowsIdentity]::GetCurrent().User.Value){
    [void][Windows.MessageBox]::Show('등록된 개발자 Windows 계정만 사용할 수 있습니다.','복원 관리')
    exit 1
}
$node=Join-Path $env:APPDATA 'fnm\aliases\default\node.exe'
$env:NODE_OPTIONS=''
$env:NODE_PATH=''
$env:PG_BIN=Join-Path $root 'data\local-postgres\backup-tools\pgsql\bin'
$base=[IO.File]::ReadAllText("$root\scripts\portable\window.xaml")
$styles=[regex]::Match($base,'(?s)<Window.Resources>.*?</Window.Resources>').Value
$xml=[IO.File]::ReadAllText("$PSScriptRoot\window.xaml").Replace('<!--resources-->',$styles)
$w=[Windows.Markup.XamlReader]::Parse($xml)
$w.MaxHeight=[Windows.SystemParameters]::WorkArea.Height
$u=@{}
foreach($m in [regex]::Matches($xml,' Name="(\w+)"')){$n=$m.Groups[1].Value;$u[$n]=$w.FindName($n)}
$u.Folder.Text=Join-Path $root 'backups\supabase'
$timer=New-Object Windows.Threading.DispatcherTimer
$timer.Interval=[TimeSpan]::FromMilliseconds(250)
$script:job=$null
function Show-Result($text,$bad=$false){
    $u.Result.Text=$text
    $u.Result.Foreground=if($bad){'#AE303A'}else{'#126953'}
}
function Reset-Plan {
    $script:token=''
    $u.Repair.IsEnabled=$false
    $script:ticket=''
    $script:phrase=''
    $u.Approval.Clear()
    $u.Apply.IsEnabled=$false
    $u.ApprovalBox.Visibility='Collapsed'
}
function Update-Steps {
    $done=@($u.Steps.Children | Where-Object {$_.IsChecked}).Count
    $u.Progress.Text="$done / $($u.Steps.Children.Count) 확인"
}
function Load-Steps {
    $ref=$u.SwitchRef.Text.Trim()
    $sha=$u.Files.SelectedItem.sha
    $previous=$script:saved | Where-Object {$_.target -ceq $ref -and $_.sha -eq $sha} | Select-Object -First 1
    $i=0
    foreach($step in $u.Steps.Children){
        $step.IsChecked=($null -ne $previous -and $previous.steps[$i])
        $i++
    }
    Update-Steps
}
function Show-History($events){
    $u.History.Items.Clear()
    foreach($e in $events){
        if($e.status -ne '시작'){
            [void]$u.History.Items.Add("$($e.time)   $($e.action)   $($e.status)   $($e.file)   $($e.message)   $($e.database)   $($e.report)")
        }
    }
}
function Confirm-Job($text){
    return [Windows.MessageBox]::Show($w,$text,'작업 확인','YesNo','Question','No') -eq 'Yes'
}
function Invoke-Job($mode){
    if($script:job){return}
    $f=$u.Files.SelectedItem
    $data=@{mode=$mode;folder=$u.Folder.Text.Trim();file=$f.path;sha=$f.sha;target=$u.Target.SelectedItem;kind=$u.Kind.SelectedItem.Content;value=$u.Value.Text.Trim();warehouse=$u.Warehouse.Text.Trim();token=$script:token}
    if($mode -notin 'scan','history' -and !$f.sha){Show-Result '정상 백업 파일과 JSON을 선택하세요.' $true;return}
    if($mode -in 'compare','preview','repair' -and !$data.target){Show-Result '기준 DB가 없습니다. 로컬 복원 후 선택하세요.' $true;return}
    if($mode -eq 'checklist'){
        $data.project=$u.SwitchRef.Text.Trim()
        $data.steps=@($u.Steps.Children | ForEach-Object {[bool]$_.IsChecked})
    }
    if($mode -in 'preflight','apply'){
        $data.project=$u.Project.Text.Trim()
        $data.kind=$u.OpKind.SelectedItem.Content
        $data.value=$u.OpValue.Text.Trim()
        $data.warehouse=if($data.kind -eq '재고'){$u.OpWarehouse.Text.Trim()}else{''}
        $data.reason=$u.Reason.Text.Trim()
        $data.paused=$u.Paused.IsChecked
        $data.trusted=$u.Trusted.IsChecked
        if($data.project -cnotmatch '^[a-z0-9]{20}$' -or !$data.value -or $data.reason.Length -lt 3 -or ($data.kind -eq '재고' -and !$data.warehouse) -or !$data.paused -or !$data.trusted){
            Show-Result '프로젝트 ID, 복구 항목, 사유와 두 가지 확인 사항을 점검하세요.' $true
            return
        }
        if($mode -eq 'apply'){
            if(!$script:ticket -or $u.Approval.Text -cne $script:phrase){return}
            $data.ticket=$script:ticket
            $data.approval=$u.Approval.Text
        }
    }
    $questions=@{
        restore='기존 DB를 유지하고 새 로컬 DB를 생성할까요?'
        qa='새 QA DB로 전환할까요? 기존 QA 서버는 종료 후 다시 실행하세요.'
        compare="선택한 백업을 $($data.target) DB와 비교할까요?"
        live='운영 DB에 읽기 전용으로 접속해 전체 테이블을 비교할까요?'
        repair="미리보기 항목을 $($data.target) DB의 새 복사본에 복구할까요?"
        preflight="운영 프로젝트 $($data.project) 에서 긴급 백업을 만들고 로컬에서 시험 복구할까요? 운영 데이터는 읽기만 합니다."
        apply="운영 프로젝트 $($data.project)에 실제 반영합니다. $($data.kind) $($data.value) $($data.warehouse) · $($u.Changes.Items.Count)건 추가. 커밋 후에는 자동으로 되돌릴 수 없습니다. 진행할까요?"
        publish="신규 Supabase 프로젝트 $($u.Ref.Text) 에 실제 데이터를 전송하고 복원할까요? 접속 권한과 프로젝트 소유자를 확인하세요."
    }
    if($mode -eq 'publish'){
        if(!$u.Secret.Password -or $u.Ref.Text -notmatch '^[a-z0-9]{20}$'){Show-Result '신규 접속 주소와 20자 프로젝트 ID를 확인하세요.' $true;return}
        $data.ref=$u.Ref.Text
        $data.url=$u.Secret.Password
    }
    if($questions[$mode] -and !(Confirm-Job ($questions[$mode]+[Environment]::NewLine+$f.path))){return}
    if($mode -eq 'apply'){$data.confirmed=$true}
    Reset-Plan
    $u.Secret.Clear()
    $info=New-Object Diagnostics.ProcessStartInfo
    $info.FileName=$node
    $info.Arguments='scripts\restore\manager.mjs'
    $info.WorkingDirectory=$root
    $info.UseShellExecute=$false
    $info.CreateNoWindow=$true
    $info.RedirectStandardInput=$true
    $info.RedirectStandardOutput=$true
    $info.RedirectStandardError=$true
    $info.StandardOutputEncoding=[Text.Encoding]::UTF8
    try{
        $payload=[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes(($data|ConvertTo-Json -Compress)))
        $p=[Diagnostics.Process]::Start($info)
        $script:job=@{p=$p;mode=$mode;out=$p.StandardOutput.ReadToEndAsync();err=$p.StandardError.ReadToEndAsync()}
        $p.StandardInput.WriteLine($payload)
        $p.StandardInput.Close()
        $u.Panel.IsEnabled=$false
        $u.Report.IsEnabled=$false
        $u.Rows.Visibility='Collapsed'
        $u.Busy.Visibility='Visible'
        Show-Result '작업 중입니다. 창을 닫지 마세요.'
        $timer.Start()
    }catch{$script:job=$null;Show-Result 'Node 실행 경로와 개발자 설정을 확인하세요.' $true}
}
$timer.Add_Tick({
    $j=$script:job
    if(!$j.p.HasExited){return}
    $timer.Stop()
    $script:job=$null
    $u.Panel.IsEnabled=$true
    $u.Busy.Visibility='Collapsed'
    try{
        $result=$j.out.Result|ConvertFrom-Json
        if(!$result){throw 'empty'}
        if($null -ne $result.history){Show-History $result.history}
        if($null -ne $result.saved){$script:saved=$result.saved}
        $script:report=$result.report
        $u.Report.IsEnabled=[bool]$script:report
        if($result.error){Show-Result $result.error $true;return}
        if($j.mode -eq 'scan'){
            $u.Steps.Children.Clear()
            foreach($label in $result.checklist){
                $check=New-Object Windows.Controls.CheckBox
                $check.Content=$label
                $check.Margin='0,4'
                $check.Add_Click({Update-Steps})
                [void]$u.Steps.Children.Add($check)
            }
            $u.Files.ItemsSource=@($result.files)
            $u.Files.SelectedIndex=0
            $u.Count.Text="백업 $($result.files.Count)건  ·  한국 시각"
            $u.Target.Items.Clear()
            foreach($name in $result.targets){[void]$u.Target.Items.Add($name)}
            $u.Target.SelectedIndex=0
            Load-Steps
            Show-Result '신뢰할 수 있는 백업만 선택하세요. 복원 전 무결성을 자동으로 검사합니다.'
            return
        }
        if($result.database -like 'reagent_restore_*'){
            $u.Target.Items.Insert(0,$result.database)
            $u.Target.SelectedIndex=0
        }
        if($result.rows){
            $u.Rows.View.Columns[1].Header=if($j.mode -in 'preflight','apply'){'복구 전'}else{'백업'}
            $u.Rows.View.Columns[2].Header=if($j.mode -eq 'preflight'){'예상'}elseif($j.mode -eq 'apply'){'복구 후'}else{'대상'}
            $u.Rows.ItemsSource=@($result.rows)
            $u.Rows.Visibility='Visible'
        }
        if($j.mode -eq 'preview'){$script:token=$result.token;$u.Repair.IsEnabled=$true}
        if($j.mode -eq 'preflight'){
            $script:token=$result.token
            $script:ticket=$result.ticket
            $script:phrase="복구 $($result.challenge)"
            $u.Changes.ItemsSource=@($result.details)
            $u.Challenge.Text="변경 내역을 확인한 뒤 15분 안에 「$script:phrase」를 입력하세요."
            $u.ApprovalBox.Visibility='Visible'
        }
        if($j.mode -eq 'apply'){$u.Paused.IsChecked=$false;$u.Trusted.IsChecked=$false}
        Show-Result ("$($result.message)  $($result.database)")
        if($j.mode -eq 'preflight'){$u.ApprovalBox.BringIntoView()}else{$u.Result.BringIntoView()}
    }catch{Show-Result '결과를 불러오지 못했습니다. 이력과 로컬 DB 상태를 확인하세요.' $true}
    finally{$j.p.Dispose()}
})
$u.Files.Add_SelectionChanged({
    Reset-Plan
    Load-Steps
    $f=$u.Files.SelectedItem
    $u.Meta.Text=if($f){"테이블 $($f.count)개   ·   $([Math]::Round($f.size/1MB,2)) MB   ·   $($f.path)"}else{'백업을 찾지 못했습니다.'}
})
$u.Folder.Add_TextChanged({$u.Files.ItemsSource=$null;Reset-Plan})
$u.Scan.Add_Click({Invoke-Job 'scan'})
$u.Local.Add_Click({$u.Folder.Text=Join-Path $root 'backups\supabase';Invoke-Job 'scan'})
$u.Browse.Add_Click({
    $d=New-Object Windows.Forms.FolderBrowserDialog
    $d.Description='백업 파일 폴더 또는 NAS 전용 폴더를 선택하세요.'
    if($d.ShowDialog() -eq 'OK'){$u.Folder.Text=$d.SelectedPath;Invoke-Job 'scan'}
    $d.Dispose()
})
$u.Kind.Add_SelectionChanged({
    Reset-Plan
    $u.Warehouse.Visibility=if($u.Kind.SelectedIndex -eq 2){'Visible'}else{'Collapsed'}
    $u.Hint.Text=@('주문번호를 입력하세요. 연결된 출고와 품목도 확인합니다.','출고 ID를 입력하세요. 연결된 주문 단위로 복구합니다.','왼쪽에 LOT 번호 또는 ID, 오른쪽에 창고 코드를 입력하세요.')[$u.Kind.SelectedIndex]
})
$u.Target.Add_SelectionChanged({Reset-Plan})
$u.Value.Add_TextChanged({Reset-Plan})
$u.Warehouse.Add_TextChanged({Reset-Plan})
$u.OpKind.Add_SelectionChanged({
    Reset-Plan
    $u.OpWarehouse.Visibility=if($u.OpKind.SelectedIndex -eq 2){'Visible'}else{'Collapsed'}
    $u.OpHint.Text=@('주문에 연결된 출고·교환·재고 이력을 함께 검사합니다.','출고 ID가 속한 주문 전체의 누락 행을 확인합니다.','왼쪽에 LOT 번호 또는 ID, 오른쪽에 창고 코드를 입력하세요.')[$u.OpKind.SelectedIndex]
})
foreach($key in 'Project','OpValue','OpWarehouse','Reason'){$u[$key].Add_TextChanged({Reset-Plan})}
foreach($key in 'Paused','Trusted'){$u[$key].Add_Click({Reset-Plan})}
$u.Approval.Add_TextChanged({$u.Apply.IsEnabled=([bool]$script:ticket -and $u.Approval.Text -ceq $script:phrase)})
$u.SwitchRef.Add_TextChanged({Load-Steps})
$u.Emergency.Add_Click({
    $folder=Join-Path $dir 'emergency'
    if(Test-Path -LiteralPath $folder){Start-Process explorer.exe -ArgumentList ('"'+$folder+'"')}
    else{Show-Result '사전점검을 실행하면 긴급 백업이 저장됩니다.'}
})
foreach($name in 'Verify','Restore','QA','Compare','Live','Preview','Repair','Publish','Preflight','Apply','Checklist'){
    $u[$name].Add_Click({param($sender,$eventArgs) Invoke-Job ($sender.Name.ToLowerInvariant())})
}
$u.Export.Add_Click({Invoke-Job 'history'})
$u.Open.Add_Click({Start-Process explorer.exe -ArgumentList ('"'+$dir+'"')})
$u.Report.Add_Click({try{Start-Process -FilePath $script:report}catch{Show-Result '보고서 폴더에서 엑셀을 확인하세요.' $true}})
$u.StartQA.Add_Click({
    if(!(Test-Path 'data\qa\active.json')){Show-Result '먼저 QA를 복원하세요.' $true;return}
    if(Confirm-Job 'QA 서버를 실행할까요? 종료는 새 창에서 Ctrl+C를 누르세요.'){
        Start-Process -FilePath $node -ArgumentList 'scripts\local-qa.mjs start' -WorkingDirectory $root -WindowStyle Normal
        Show-Result 'QA 서버 시작을 요청했습니다. 새 창에서 준비가 끝나면 http://127.0.0.1:3100 으로 접속하세요.'
    }
})
$w.Add_Closing({param($sender,$eventArgs) if($script:job){$eventArgs.Cancel=$true}})
$w.Add_Loaded({Invoke-Job 'scan'})
[void]$w.ShowDialog()
