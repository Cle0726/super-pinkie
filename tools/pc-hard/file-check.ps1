param([Parameter(Mandatory=$true)][string]$dir)
$ErrorActionPreference='Stop'
[Console]::OutputEncoding=New-Object Text.UTF8Encoding($false)
if((Test-Path -LiteralPath "$dir/job.json") -or (Test-Path -LiteralPath "$dir/result.pptx")){throw 'occupied'}
$job=@'
{"steps":[
  {"op":"slide","background":"#F5F3EA"},
  {"op":"text","name":"headline","x":78,"y":180,"w":380,"h":90,"font":"Microsoft YaHei","size":40,"bold":true,"color":"#133E43","text":"初稿页"},
  {"op":"shape","name":"dot","type":5,"x":520,"y":120,"w":240,"h":240,"fill":"#19736B"},
  {"op":"duplicate"},
  {"op":"set","id":"headline","text":"修订页"},
  {"op":"set","id":"dot","x":490,"y":100,"w":270,"h":270,"rotation":23},
  {"op":"layer","id":"dot","mode":1},
  {"op":"inspect"},
  {"op":"order","to":1},
  {"op":"slide","page":2},
  {"op":"delete","page":2}
]}
'@
Set-Content -LiteralPath "$dir/job.json" -Encoding UTF8 -Value $job
& "$PSScriptRoot/../../services/mode-architecture/pptx-file.ps1" $dir | ConvertTo-Json -Compress -Depth 12
