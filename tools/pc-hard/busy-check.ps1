# Test only a brand new hidden session and its own temporary file.
$ErrorActionPreference='Stop'
if(Get-Process POWERPNT,wpp -ErrorAction SilentlyContinue){throw 'existing session'}
$root=[IO.Path]::GetFullPath([IO.Path]::GetTempPath())
$dir=[IO.Directory]::CreateDirectory((Join-Path $root ("pc-hard-owner-"+[guid]::NewGuid()))).FullName
$app=$null
$doc=$null
$owned=$false
try {
    $app=New-Object -ComObject PowerPoint.Application
    if($app.Visible -ne 0 -or $app.Presentations.Count){throw 'not exclusive'}
    $owned=$true
    $doc=$app.Presentations.Add(0)
    $slide=$doc.Slides.Add(1,12)
    $shape=$slide.Shapes.AddTextbox(1,10,10,400,80)
    $shape.TextFrame.TextRange.Text='saved'
    $doc.SaveAs("$dir\original.pptx",24)
    $hash=(Get-FileHash -LiteralPath "$dir\original.pptx").Hash
    $shape.TextFrame.TextRange.Text='unsaved'
    Set-Content -LiteralPath "$dir\job.json" -Value '{"steps":[{"op":"slide"}]}' -Encoding UTF8
    & "$PSScriptRoot\..\..\services\mode-architecture\presentation.ps1" $dir
    $receipt=Get-Content -LiteralPath "$dir\receipt.json" -Raw -Encoding UTF8 | ConvertFrom-Json
    $check=@{
        refused=($receipt.error -eq 'busy' -and $receipt.step -eq 0)
        hidden=($app.Visible -eq 0)
        unchanged=($hash -eq (Get-FileHash -LiteralPath "$dir\original.pptx").Hash)
        inMemory=($shape.TextFrame.TextRange.Text -eq 'unsaved' -and $app.Presentations.Count -eq 1)
        noOutput=!(Test-Path -LiteralPath "$dir\result.pptx")
    }
    if($check.Values -contains $false){throw 'session guard failed'}
    $check | ConvertTo-Json | Set-Content -LiteralPath "$PSScriptRoot\..\..\briefs\pc-hard-1228\busy.json" -Encoding ascii
}finally{
    if($doc){$doc.Saved=-1;$doc.Close()}
    if($owned -and !$app.Visible -and !$app.Presentations.Count){$app.Quit()}
    if([IO.Path]::GetFullPath($dir).StartsWith((Join-Path $root 'pc-hard-owner-'))){
        foreach($file in 'original.pptx','job.json','receipt.json'){
            $p=Join-Path $dir $file
            if(Test-Path -LiteralPath $p){Remove-Item -LiteralPath $p}
        }
        [IO.Directory]::Delete($dir)
    }
}