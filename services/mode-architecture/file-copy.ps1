$ErrorActionPreference='Stop'
[Console]::InputEncoding=[Console]::OutputEncoding=New-Object Text.UTF8Encoding($false)
$request=[Console]::ReadLine() | ConvertFrom-Json
$files=@($request.files)
$source=$files[0]
$dest=$request.output
$stage=Join-Path ([IO.Path]::GetDirectoryName($dest)) ([Guid]::NewGuid().ToString('N')+[IO.Path]::GetExtension($dest))
$failure='生成副本失败，请先关闭占用文件的程序，或把云盘文件下载到本机。'
function Convert-Photo {
    Add-Type -AssemblyName PresentationCore,WindowsBase
    $image=[Windows.Media.Imaging.BitmapFrame]::Create([Uri]$source,[Windows.Media.Imaging.BitmapCreateOptions]::IgnoreColorProfile,[Windows.Media.Imaging.BitmapCacheOption]::OnLoad)
    $w=$image.PixelWidth
    $h=$image.PixelHeight
    if($w*$h -gt 65000000){throw 'pixels'}
    if($request.width){
        $w=[int]$request.width
        $h=[int]$request.height
        $scale=[Math]::Max($w/$image.PixelWidth,$h/$image.PixelHeight)
        $cropW=[int][Math]::Round($w/$scale)
        $cropH=[int][Math]::Round($h/$scale)
        $x=[int][Math]::Floor(($image.PixelWidth-$cropW)/2)
        $y=[int][Math]::Floor(($image.PixelHeight-$cropH)/2)
        $rect=[Windows.Int32Rect]::new($x,$y,$cropW,$cropH)
        $crop=[Windows.Media.Imaging.CroppedBitmap]::new($image,$rect)
        $image=[Windows.Media.Imaging.TransformedBitmap]::new($crop,[Windows.Media.ScaleTransform]::new($w/$cropW,$h/$cropH))
    }
    foreach($quality in 94,87,80,72,64,55,44,33,22,12){
        $encoder=New-Object Windows.Media.Imaging.JpegBitmapEncoder
        $encoder.QualityLevel=$quality
        $encoder.Frames.Add([Windows.Media.Imaging.BitmapFrame]::Create($image))
        $buffer=New-Object IO.MemoryStream
        try {
            $encoder.Save($buffer)
            if(!$request.maxBytes -or $buffer.Length -le $request.maxBytes){
                [IO.File]::WriteAllBytes($stage,$buffer.ToArray())
                $check=[Windows.Media.Imaging.BitmapFrame]::Create([Uri]$stage,[Windows.Media.Imaging.BitmapCreateOptions]::None,[Windows.Media.Imaging.BitmapCacheOption]::OnLoad)
                if($check.PixelWidth -ne $w -or $check.PixelHeight -ne $h){throw 'size'}
                return
            }
        } finally { $buffer.Dispose() }
    }
    throw 'too large'
}
function Export-Document {
    $extension=[IO.Path]::GetExtension($source).ToLowerInvariant()
    $kind=@{'.docx'='Word';'.pptx'='PowerPoint';'.xlsx'='Excel'}[$extension]
    $process=@{Word='WINWORD';PowerPoint='POWERPNT';Excel='EXCEL'}[$kind]
    if(!$kind -or (Get-Process -Name $process -ErrorAction SilentlyContinue)){throw 'busy'}
    $app=$null
    $doc=$null
    try {
        $app=New-Object -ComObject "$kind.Application"
        $app.AutomationSecurity=3
        switch ($kind) {
            'Word' {
                $app.DisplayAlerts=0
                $doc=$app.Documents.Open($source,$false,$true,$false)
                $doc.ExportAsFixedFormat($stage,17)
            }
            'Excel' {
                $app.DisplayAlerts=$false
                $doc=$app.Workbooks.Open($source,0,$true)
                $doc.ExportAsFixedFormat(0,$stage)
            }
            'PowerPoint' {
                $doc=$app.Presentations.Open($source,-1,0,0)
                $doc.SaveAs($stage,32)
            }
        }
    } finally {
        if($doc){
            if($kind -eq 'PowerPoint'){$doc.Close()}else{$doc.Close($false)}
            [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($doc)
        }
        if($app){$app.Quit();[void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($app)}
    }
    $reader=[IO.File]::OpenRead($stage)
    try{
        $head=New-Object byte[] 5
        if($reader.Read($head,0,5) -ne 5 -or [Text.Encoding]::ASCII.GetString($head) -ne '%PDF-'){throw 'invalid'}
    }finally{$reader.Dispose()}
}
try {
    for($i=0;$i -lt $files.Count;$i++){
        $stream=[IO.File]::OpenRead($files[$i])
        $hash=[Security.Cryptography.SHA256]::Create()
        try {
            $digest=[BitConverter]::ToString($hash.ComputeHash($stream)).Replace('-','')
            if($digest -ne $request.hashes[$i]){throw 'changed'}
        } finally { $hash.Dispose(); $stream.Dispose() }
    }
    switch ($request.format) {
        'jpg' {
            $failure='未能生成指定尺寸或大小的 JPG。HEIC 需要本机图像解码支持，请换 PNG 或 JPG。'
            Convert-Photo
        }
        'zip' {
            Add-Type -AssemblyName System.IO.Compression.FileSystem,System.IO.Compression
            $zip=[IO.Compression.ZipFile]::Open($stage,[IO.Compression.ZipArchiveMode]::Create)
            try {
                foreach($file in $files){
                    [void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip,$file,[IO.Path]::GetFileName($file))
                }
            } finally {$zip.Dispose()}
        }
        'pdf' {
            $failure='需要已安装且未在使用的桌面 Office，请先保存并关闭文档，或自行导出 PDF。'
            Export-Document
        }
        default {throw 'unsupported'}
    }
    $size=(Get-Item -LiteralPath $stage).Length
    if($request.maxBytes -and $size -gt $request.maxBytes){
        $failure="副本为 $size 字节，上限 $($request.maxBytes) 字节。请减少文件或降低图片尺寸。"
        throw 'size'
    }
    [IO.File]::Move($stage,$dest)
    @{ok=$true;state='saved'}|ConvertTo-Json -Compress
} catch {
    $report=@{ok=$false;reason=$failure}
    if($env:GITHUB_ACTIONS -eq 'true'){
        $report.line=$_.InvocationInfo.ScriptLineNumber
        $report.category=$_.Exception.GetBaseException().GetType().Name
    }
    $report|ConvertTo-Json -Compress
} finally {
    if([IO.File]::Exists($stage)){[IO.File]::Delete($stage)}
}
