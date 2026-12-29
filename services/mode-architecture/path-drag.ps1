$ErrorActionPreference='Stop'
[Console]::InputEncoding=[Console]::OutputEncoding=New-Object Text.UTF8Encoding($false)
Add-Type -Path "$PSScriptRoot/PathDrag.cs" -ReferencedAssemblies System.Windows.Forms,System.Drawing,UIAutomationClient,UIAutomationTypes,WindowsBase
$q=[Console]::ReadLine() | ConvertFrom-Json
if($q.pointer) {
    $p=New-Object 'PathDrag+Pointer'
    foreach($name in 'pid','window_id','x','y','toX','toY','width','height','amount','ms','kind','direction','barrier'){ if($null -ne $q.pointer.$name){$p.$name=$q.pointer.$name} }
    $p.Run()
    [Console]::WriteLine(($p | Select-Object ok,sent,skip,text | ConvertTo-Json -Compress))
    exit
}
function Read-Target($t) {
    $w=New-Object 'PathDrag+Window'
    $w.pid=$t.pid
    $w.window_id=$t.window_id
    $w.window_title=$t.window_title
    if($t.digest) {
        $w.origin=New-Object Drawing.Point($t.left,$t.top)
        $w.width=$t.width
        $w.height=$t.height
        $w.digest=$t.digest
    }
    return $w
}
$w=Read-Target $q.source
if($q.view) {
    $data=[PathDrag]::View($w)
    $result=@{width=$w.width;height=$w.height;left=$w.origin.X;top=$w.origin.Y;digest=$w.digest;data=$data}
} else {
    $task=New-Object PathDrag
    $task.barrier=$q.barrier
    $task.source=$w
    if($q.destination){$task.destination=Read-Target $q.destination}
    $task.path=@(foreach($p in $q.path){[PathDrag+Waypoint]@{x=$p.x;y=$p.y;ms=$p.ms;pause=$p.pause;target=$p.target}})
    foreach($name in 'expect','highlight'){
        $p=$q.$name
        if($p){$task.$name=[PathDrag+Probe]@{x=$p.x;y=$p.y;rgb=$p.rgb;tolerance=$p.tolerance}}
    }
    foreach($name in 'borrow','right','undo','deadline','automationId','pattern','value','second','windowTransform','operation','content','first','last','delta','vk'){$task.$name=$q.$name}
    $task.keys=[int[]]@($q.keys)
    $task.Run()
    $result=$task | Select-Object route,detail,dragProvider,sent,step,released,restored,errorPx,confirmed,changed,reason,reading,before,after
    if($q.preview -and $task.ResultFrame){
        $result | Add-Member -NotePropertyName data -NotePropertyValue ([Convert]::ToBase64String($task.ResultFrame))
    }
}
[Console]::WriteLine(($result | ConvertTo-Json -Compress))
