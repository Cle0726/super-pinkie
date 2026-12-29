# Render only our checked-in fixture, without starting a slideshow or player.
$ErrorActionPreference='Stop'
if(Get-Process POWERPNT,wpp -ErrorAction SilentlyContinue){throw 'busy'}
$root=[IO.Path]::GetTempPath()
$dir=[IO.Directory]::CreateDirectory((Join-Path $root ('pinkie-motion-'+[guid]::NewGuid()))).FullName
$proof=(Resolve-Path (Join-Path $PSScriptRoot '../../briefs/pc-hard-1228')).Path
$app=$doc=$null
$owned=$false
try {
    Copy-Item -LiteralPath "$proof/decks/motion.pptx" -Destination "$dir/source.pptx"
    if(Get-Process POWERPNT,wpp -ErrorAction SilentlyContinue){throw 'busy'}
    $app=New-Object -ComObject PowerPoint.Application
    if($app.Visible -ne 0 -or $app.Presentations.Count){throw 'busy'}
    $owned=$true
    $app.AutomationSecurity=3
    $app.DisplayAlerts=1
    $doc=$app.Presentations.Open((Join-Path $dir 'source.pptx'),-1,-1,0)
    if($app.Visible -ne 0 -or $app.Presentations.Count -ne 1){throw 'busy'}
    $file=Join-Path $dir 'render.mp4'
    $doc.CreateVideo($file,$true,3,540,24,80)
    $timer=[Diagnostics.Stopwatch]::StartNew()
    do{
        Start-Sleep -Milliseconds 300
        if($app.Visible -ne 0 -or $app.Presentations.Count -ne 1){throw 'busy'}
        $status=[int]$doc.CreateVideoStatus
        if($timer.Elapsed.TotalSeconds -gt 90){throw 'render timeout'}
    }while($status -in 0,1,2)
    if($status -ne 3 -or !(Test-Path -LiteralPath $file)){throw "render status $status"}
    Copy-Item -LiteralPath $file -Destination "$proof/motion-render.mp4"
    Write-Output "Hidden PowerPoint render status $status"
}finally{
    if($doc){$doc.Saved=-1;$doc.Close()}
    if($owned -and !$app.Visible -and !$app.Presentations.Count){$app.Quit()}
    foreach($name in 'source.pptx','render.mp4'){
        $f=Join-Path $dir $name
        if(Test-Path -LiteralPath $f){Remove-Item -LiteralPath $f}
    }
    [IO.Directory]::Delete($dir)
}
