param([Parameter(Mandatory=$true)][string]$dir)
$ErrorActionPreference='Stop'
$job=Get-Content -LiteralPath "$dir/job.json" -Raw -Encoding UTF8 | ConvertFrom-Json
. "$PSScriptRoot/presentation-chart.ps1"
$index=0
$engine='PowerPoint'
$app=$doc=$null
$owned=$false
$history=@()
function Guard {
    if(Test-Path -LiteralPath "$dir/stop"){throw 'cancelled'}
    if($app -and ($app.Visible -ne 0 -or $app.Presentations.Count -gt 1)){throw 'user_instance'}
}
function Color($hex) {
    if($hex -notmatch '^#[0-9a-f]{6}$'){throw 'color'}
    return [Convert]::ToInt32($hex.Substring(5,2)+$hex.Substring(3,2)+$hex.Substring(1,2),16)
}
function Luma($rgb) {
    $sum=0
    foreach($factor in .2126,.7152,.0722){
        $c=($rgb -band 255)/255
        if($c -le .04045){$c/=12.92}else{$c=[Math]::Pow(($c+.055)/1.055,2.4)}
        $sum+=$c*$factor
        $rgb=$rgb -shr 8
    }
    return $sum
}
function Shape($slide,$key) {
    $found=@(foreach($item in $slide.Shapes){
        if(($key -is [string] -and $item.Name -ceq $key) -or ($key -isnot [string] -and $item.Id -eq $key)){$item}
    })
    if($found.Count -ne 1){throw 'shape_not_unique'}
    return $found[0]
}
function Style($sh,$op) {
    foreach($key in 'x','y','w','h','rotation'){
        $prop=@{x='Left';y='Top';w='Width';h='Height';rotation='Rotation'}[$key]
        if($null -ne $op.$key){$sh.$prop=[single]$op.$key}
    }
    if($op.name){$sh.Name=[string]$op.name}
    if($op.fill){
        $sh.Fill.Visible=-1
        $sh.Fill.Solid()
        $sh.Fill.ForeColor.RGB=Color $op.fill
    }
    if($op.line){$sh.Line.Visible=-1;$sh.Line.ForeColor.RGB=Color $op.line}
    if($null -ne $op.text -or $op.font -or $op.size -or $op.color -or $op.align -or $null -ne $op.after -or $null -ne $op.bold){
        $frame=$sh.TextFrame
        $frame.AutoSize=0
        $frame.WordWrap=-1
        if($op.op -eq 'text'){
            $frame.MarginLeft=$frame.MarginRight=$frame.MarginTop=$frame.MarginBottom=0
        }
        $tr=$frame.TextRange
        if($null -ne $op.text){$tr.Text=[string]$op.text}
        if($op.font){$tr.Font.Name=$op.font;$tr.Font.NameFarEast=$op.font}
        if($op.size){$tr.Font.Size=[single]$op.size}
        if($null -ne $op.bold){$tr.Font.Bold=-[int]$op.bold}
        if($op.color){$tr.Font.Color.RGB=Color $op.color}
        if($op.align){$tr.ParagraphFormat.Alignment=[int]$op.align}
        if($null -ne $op.after){$tr.ParagraphFormat.SpaceAfter=[single]$op.after}
    }
}
function Inspect($slide) {
    $items=@()
    $warnings=@()
    foreach($sh in $slide.Shapes) {
        $r=[ordered]@{id=$sh.Id;name=$sh.Name;type=[int]$sh.Type;x=$sh.Left;y=$sh.Top;w=$sh.Width;h=$sh.Height;
            rotation=$sh.Rotation;z=$sh.ZOrderPosition;text=''}
        if($sh.HasTextFrame -eq -1 -and $sh.TextFrame.HasText -eq -1){
            $tr=$sh.TextFrame.TextRange
            $r.text=$tr.Text
            $r.size=$tr.Font.Size
            if($r.size -gt 0 -and $r.size -lt 14){$warnings+="small/$($sh.Id)"}
            if($tr.BoundWidth -gt $r.w+1 -or $tr.BoundHeight -gt $r.h+1){$warnings+="overflow/$($sh.Id)"}
            $fill=if($sh.Fill.Visible -eq -1){$sh.Fill}else{$slide.Background.Fill}
            if($fill.Type -eq 1 -and $tr.Font.Color.RGB -ge 0) {
                $a=Luma $tr.Font.Color.RGB
                $b=Luma $fill.ForeColor.RGB
                if(([Math]::Max($a,$b)+.05)/([Math]::Min($a,$b)+.05) -lt 3){$warnings+="contrast/$($sh.Id)"}
            }
        }
        if($sh.HasSmartArt -eq -1){
            $r.labels=@(foreach($node in $sh.SmartArt.AllNodes){$node.TextFrame2.TextRange.Text})
        }
        if($sh.HasTable -eq -1){
            $r.cells=@(for($i=1;$i -le $sh.Table.Rows.Count;$i++){
                ,@(for($j=1;$j -le $sh.Table.Columns.Count;$j++){$sh.Table.Cell($i,$j).Shape.TextFrame.TextRange.Text})
            })
        }
        if($sh.HasChart -eq -1){
            $collection=$sh.Chart.SeriesCollection()
            $r.series=@(for($seriesIndex=1;$seriesIndex -le $collection.Count;$seriesIndex++){
                $series=$collection.Item($seriesIndex)
                @{name=$series.Name;values=@($series.Values);categories=@($series.XValues)}
            })
        }
        if($r.x -lt -1 -or $r.y -lt -1 -or $r.x+$r.w -gt $doc.PageSetup.SlideWidth+1 -or $r.y+$r.h -gt $doc.PageSetup.SlideHeight+1){$warnings+="outside/$($sh.Id)"}
        foreach($prev in $items){
            $dx=[Math]::Min(($r.x+$r.w),($prev.x+$prev.w))-[Math]::Max($r.x,$prev.x)
            $dy=[Math]::Min(($r.y+$r.h),($prev.y+$prev.h))-[Math]::Max($r.y,$prev.y)
            if($dx -gt 2 -and $dy -gt 2 -and ($r.text -or $r.type -in 3,13,16,19,24) -and ($prev.text -or $prev.type -in 3,13,16,19,24)){$warnings+="overlap/$($prev.id)/$($r.id)"}
            $delta=[Math]::Abs($prev.x-$r.x)
            $baseline=[Math]::Abs($prev.y-$r.y)
            if(($delta -gt .5 -and $delta -lt 4 -and $dy -le 0) -or ($baseline -gt .5 -and $baseline -lt 4 -and $dx -le 0)){$warnings+="alignment/$($prev.id)/$($r.id)"}
        }
        $items+=$r
    }
    $effects=@(foreach($e in $slide.TimeLine.MainSequence){@{id=$e.Shape.Id;trigger=[int]$e.Timing.TriggerType;effect=[int]$e.EffectType}})
    $interactive=@(foreach($seq in $slide.TimeLine.InteractiveSequences){
        foreach($e in $seq){
            @{id=$e.Shape.Id;trigger=[int]$e.Timing.TriggerType;effect=[int]$e.EffectType;click=$e.Timing.TriggerShape.Id}
        }
    })
    $notes=try{$slide.NotesPage.Shapes.Placeholders.Item(2).TextFrame.TextRange.Text}catch{''}
    return @{page=$slide.SlideIndex;id=$slide.SlideID;objects=$items;warnings=$warnings;effects=$effects;interactive=$interactive;notes=$notes;
        transition=[int]$slide.SlideShowTransition.EntryEffect;layout=$slide.CustomLayout.Name;master=$slide.Design.Name}
}
function Export-Frame($slide,$file) {
    Guard
    $slide.Export($file,'PNG',1280)
    $image=[Drawing.Image]::FromFile($file)
    try {
        return @{frame=(Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash;pixels=@($image.Width,$image.Height)}
    }finally{$image.Dispose()}
}
function Move-Handle($slide,$m,$pixels){
    $sh=Shape $slide $m.id
    $angle=[double]$sh.Rotation
    $z=$sh.ZOrderPosition
    $w=[double]$sh.Width;$h=[double]$sh.Height
    $x=$sh.Left+$w/2;$y=$sh.Top+$h/2
    if($m.handle -eq 'layer'){
        $z=[int]$m.to
        if($z -gt $slide.Shapes.Count){throw 'layer_range'}
        $steps=$z-$sh.ZOrderPosition
        $command=if($steps -gt 0){2}else{3}
        for($n=0;$n -lt [Math]::Abs($steps);$n++){Guard;$sh.ZOrder($command)}
    }else{
        if($m.to[0] -ge $pixels[0] -or $m.to[1] -ge $pixels[1]){throw 'outside_preview'}
        $tx=$m.to[0]*[double]$doc.PageSetup.SlideWidth/$pixels[0]
        $ty=$m.to[1]*[double]$doc.PageSetup.SlideHeight/$pixels[1]
        if($m.handle -eq 'move'){
            $x=$tx;$y=$ty
        }elseif($m.handle -eq 'rotate'){
            if([Math]::Abs($tx-$x)+[Math]::Abs($ty-$y) -lt 1){throw 'rotation_center'}
            $angle=([Math]::Atan2(($tx-$x),($y-$ty))*180/[Math]::PI+360)%360
            $sh.Rotation=[single]$angle
        }else{
            # Hold the opposite corner fixed in slide space. Project the new
            # diagonal onto the shape's rotated axes, then re-centre it.
            $sx=if($m.handle.EndsWith('e')){1}else{-1}
            $sy=if($m.handle.StartsWith('s')){1}else{-1}
            $a=$angle*[Math]::PI/180
            $c=[Math]::Cos($a);$s=[Math]::Sin($a)
            $ax=$x-($sx*$w*$c-$sy*$h*$s)/2
            $ay=$y-($sx*$w*$s+$sy*$h*$c)/2
            $w=$sx*(($tx-$ax)*$c+($ty-$ay)*$s)
            $h=$sy*(($ty-$ay)*$c-($tx-$ax)*$s)
            if($w -lt 1 -or $h -lt 1){throw 'crossed_anchor'}
            $x=($ax+$tx)/2;$y=($ay+$ty)/2
            $lock=$sh.LockAspectRatio
            try{$sh.LockAspectRatio=0;$sh.Width=[single]$w;$sh.Height=[single]$h}
            finally{$sh.LockAspectRatio=$lock}
        }
        $sh.Left=[single]($x-$w/2)
        $sh.Top=[single]($y-$h/2)
    }
    Guard
    $errors=@([Math]::Abs($sh.Left+$sh.Width/2-$x),[Math]::Abs($sh.Top+$sh.Height/2-$y),
      [Math]::Abs($sh.Width-$w),[Math]::Abs($sh.Height-$h),
      [Math]::Abs((($sh.Rotation-$angle+540)%360)-180),[Math]::Abs($sh.ZOrderPosition-$z))
    if(($errors | Measure-Object -Maximum).Maximum -gt .1){throw 'handle_readback'}
    return @{id=$sh.Id;handle=$m.handle;to=$m.to;errors=$errors}
}
function Apply-Step($op) {
    $page=if($null -ne $op.page){[int]$op.page}else{$doc.Slides.Count}
    if($op.op -eq 'slide'){
        $pos=if($op.page){$page}else{$page+1}
        $layout=if($op.layout){[int]$op.layout}else{12}
        $slide=$doc.Slides.Add([int]$pos,$layout)
    }else{$slide=$doc.Slides.Item([int]$page)}
    $sh=$null
    $x=[single]$op.x;$y=[single]$op.y;$w=[single]$op.w;$h=[single]$op.h
    if($null -ne $op.id){$sh=Shape $slide $op.id}
    if($op.ids){
        $names=[string[]]@(foreach($id in $op.ids){(Shape $slide $id).Name})
        $range=$slide.Shapes.Range($names)
    }
    switch($op.op){
        'drag' {
            $view=Export-Frame $slide "$dir\check-$index.png"
            if($view.frame -ne $op.frame){throw 'stale_preview'}
            $script:moves=@(foreach($m in $op.moves){
                $script:moveIndex++
                Guard
                Move-Handle $slide $m $view.pixels
            })
            $script:moveIndex=0
        }
        'slide' {
            if($op.background){
                $slide.FollowMasterBackground=0
                $slide.Background.Fill.Solid()
                $slide.Background.Fill.ForeColor.RGB=Color $op.background
            }
        }
        'delete' {$slide.Delete();return $null}
        'duplicate' {
            $slide=$slide.Duplicate().Item(1)
            if($null -ne $op.main_effects -and !$op.main_effects){
                # A repeated entrance hides the destination during Morph.
                # Keep interactive triggers and the original slide intact.
                $seq=$slide.TimeLine.MainSequence
                for($n=$seq.Count;$n -gt 0;$n--){Guard;$seq.Item($n).Delete()}
                if($seq.Count -ne 0){throw 'animation_clear_failed'}
            }
        }
        'order' {$slide.MoveTo([int]$op.to)}
        'layout' {$slide.CustomLayout=$slide.Design.SlideMaster.CustomLayouts.Item([int]$op.layout)}
        'master' {$slide.Design=$doc.Designs.Item([int]$op.design)}
        'placeholder' {$sh=$slide.Shapes.Placeholders.Item([int]$op.index);Style $sh $op}
        'text' {$sh=$slide.Shapes.AddTextbox(1,$x,$y,$w,$h);Style $sh $op}
        'shape' {$sh=$slide.Shapes.AddShape([int]$op.type,$x,$y,$w,$h);$sh.Line.Visible=0;Style $sh $op}
        'set' {Style $sh $op}
        'remove' {$sh.Delete()}
        'picture' {$sh=$slide.Shapes.AddPicture($op.file,0,-1,$x,$y,$w,$h);Style $sh $op}
        'replace' {
            $new=$slide.Shapes.AddPicture($op.file,0,-1,$sh.Left,$sh.Top,$sh.Width,$sh.Height)
            $level=$sh.ZOrderPosition;$name=$sh.Name;$new.Rotation=$sh.Rotation
            $sh.Delete();$new.Name=$name
            while($new.ZOrderPosition -gt $level){$new.ZOrder(3)}
        }
        'crop' {
            foreach($side in 'Left','Top','Right','Bottom'){
                if($null -ne $op.$side){$sh.PictureFormat.("Crop"+$side)=[single]$op.$side}
            }
        }
        'align' {$range.Align([int]$op.mode,0)}
        'distribute' {$range.Distribute([int]$op.mode,0)}
        'layer' {$sh.ZOrder([int]$op.mode)}
        'group' {$sh=$range.Group();if($op.name){$sh.Name=$op.name}}
        'ungroup' {$null=$sh.Ungroup()}
        'merge' {$range.MergeShapes([int]$op.mode,$range.Item(1))}
        'connector' {
            $sh=$slide.Shapes.AddConnector(1,$x,$y,[single]($x+$w),[single]($y+$h))
            if($op.from){$sh.ConnectorFormat.BeginConnect((Shape $slide $op.from),1)}
            if($op.to){$sh.ConnectorFormat.EndConnect((Shape $slide $op.to),1)}
            if($op.name){$sh.Name=$op.name}
        }
        'table' {
            $rows=$op.rows
            $sh=$slide.Shapes.AddTable($rows.Count,$rows[0].Count,$x,$y,$w,$h)
            if($op.name){$sh.Name=$op.name}
            for($i=0;$i -lt $rows.Count;$i++){
                if($rows[$i].Count -ne $rows[0].Count){throw 'columns'}
                for($j=0;$j -lt $rows[$i].Count;$j++){
                    $cell=$sh.Table.Cell(($i+1),($j+1)).Shape
                    $cell.TextFrame.TextRange.Text=[string]$rows[$i][$j]
                    $cell.TextFrame.TextRange.Font.Size=if($op.size){[single]$op.size}else{18}
                    $cell.Fill.ForeColor.RGB=if(!$i){Color '#08685F'}elseif($i%2){Color '#E5F2EC'}else{Color '#F4F8F4'}
                    $cell.TextFrame.TextRange.Font.Color.RGB=if(!$i){Color '#FFFFFF'}else{Color '#133B39'}
                }
            }
        }
        {$_ -in 'chart','data'} {
            if($op.op -eq 'chart'){
                $sh=$slide.Shapes.AddShape(1,$x,$y,$w,$h)
                if($op.name){$sh.Name=$op.name}
            }elseif($sh.HasChart -ne -1){throw 'not_chart'}
            $page=$slide.SlideIndex
            $spec=@{id=$sh.Id;name=$sh.Name;x=$sh.Left;y=$sh.Top;w=$sh.Width;h=$sh.Height}
            $file="$dir\chart-$index.pptx"
            $doc.SaveAs($file,24)
            $doc.Close();$script:doc=$null
            Guard
            Insert-Chart $file $page $spec $op
            $script:doc=$app.Presentations.Open($file,-1,-1,0)
            $slide=$doc.Slides.Item($page)
            if((Shape $slide $spec.id).HasChart -ne -1){throw 'chart_readback'}
        }
        'smartart' {
            $layouts=$app.SmartArtLayouts
            $prior=$null
            if($sh){
                if($sh.HasSmartArt -ne -1){throw 'not_smartart'}
                if(!$layouts){$prior=@(foreach($node in $sh.SmartArt.AllNodes){$node.TextFrame2.TextRange.Text})}
            }
            if(!$layouts){
                if(!$sh){
                    if($op.layout -ne 1){throw 'smartart_layout_unavailable'}
                    $sh=$slide.Shapes.AddShape(1,$x,$y,$w,$h)
                }
                $spec=@{id=$sh.Id;name=$sh.Name;x=$x;y=$y;w=$w;h=$h}
                $file="$dir\list-$index.pptx"
                $doc.SaveAs($file,24);$doc.Close();$script:doc=$null
                Guard
                Insert-ListDiagram $file $page $spec $op.labels $prior
                $script:doc=$app.Presentations.Open($file,-1,-1,0)
                $slide=$doc.Slides.Item($page)
                $sh=Shape $slide $spec.id
                if($sh.HasSmartArt -ne -1){throw 'smartart_layout_unavailable'}
            }elseif(!$sh){
                $sh=$slide.Shapes.AddSmartArt($layouts.Item([int]$op.layout),$x,$y,$w,$h)
            }
            if($op.name){$sh.Name=$op.name}
            $nodes=$sh.SmartArt.AllNodes
            $i=0
            foreach($line in $op.labels){
                $i++
                if($layouts){
                    if($i -gt $nodes.Count){$null=$nodes.Add()}
                    $range=$nodes.Item($i).TextFrame2.TextRange
                    $range.Text=[string]$line
                }
                if($nodes.Item($i).TextFrame2.TextRange.Text -cne $line){throw 'smartart_readback'}
            }
        }
        'theme' {$doc.ApplyTheme($op.file)}
        'palette' {
            $colors=$slide.Design.SlideMaster.Theme.ThemeColorScheme
            $i=5
            foreach($hex in $op.colors){$colors.Colors($i).RGB=Color $hex;$i++}
        }
        'animate' {
            $seq=$slide.TimeLine.MainSequence
            $order=if($op.order){[int]$op.order}else{-1}
            if($op.click){
                $target=Shape $slide $op.click
                $seq=$slide.TimeLine.InteractiveSequences.Add()
                $effect=$seq.AddEffect($sh,[int]$op.effect,0,4,-1)
                $effect.Timing.TriggerShape=$target
            }else{$effect=$seq.AddEffect($sh,[int]$op.effect,0,[int]$op.trigger,$order)}
            if($op.duration){$effect.Timing.Duration=[single]$op.duration}
        }
        'transition' {
            $slide.SlideShowTransition.EntryEffect=[int]$op.effect
            if($op.duration){$slide.SlideShowTransition.Duration=[single]$op.duration}
            if($slide.SlideShowTransition.EntryEffect -ne $op.effect){throw 'transition_unsupported'}
        }
        'notes' {$slide.NotesPage.Shapes.Placeholders.Item(2).TextFrame.TextRange.Text=[string]$op.text}
        'link' {$act=$sh.ActionSettings.Item(1);$act.Action=7;$act.Hyperlink.Address=$op.url}
        'media' {$sh=$slide.Shapes.AddMediaObject2($op.file,0,-1,$x,$y,$w,$h);if($op.name){$sh.Name=$op.name}}
        'inspect' {}
        default {throw 'unknown_operation'}
    }
    return $slide
}
function Edit {
    $id='PowerPoint.Application'
    $process='POWERPNT'
    if(![type]::GetTypeFromProgID($id)){
        $script:engine='WPS'
        $id='KWPP.Application';$process='wpp'
        if(![type]::GetTypeFromProgID($id)){
            $script:engine='pptx'
            return (& "$PSScriptRoot/pptx-file.ps1" $dir)
        }
    }
    if(Get-Process -Name $process -ErrorAction SilentlyContinue){throw 'busy'}
    Add-Type -AssemblyName System.Drawing
    $script:app=New-Object -ComObject $id
    if($app.Visible -ne 0 -or $app.Presentations.Count -ne 0){throw 'busy'}
    $script:owned=$true
    $app.AutomationSecurity=3
    $app.DisplayAlerts=1
    Guard
    if($job.input){$script:doc=$app.Presentations.Open($job.input,-1,-1,0)}
    else{
        $script:doc=$app.Presentations.Add(0)
        $doc.PageSetup.SlideWidth=960
        $doc.PageSetup.SlideHeight=540
    }
    foreach($op in $job.steps){
        $script:index++
        $script:moveIndex=0
        Guard
        $slide=Apply-Step $op
        $record=@{step=$index;op=$op.op;count=$doc.Slides.Count}
        if($op.op -eq 'drag'){$record.moves=$moves}
        if($slide){
            $read=Inspect $slide
            $record.page=$read.page
            $record.objects=$read.objects.Count
            $record.warnings=$read.warnings
            if($op.op -eq 'inspect'){$record.read=$read}
        }
        $script:history+=$record
    }
    Guard
    if(!$doc.Slides.Count){throw 'empty'}
    $doc.SaveAs("$dir\result.pptx",24)
    $doc.Close();$script:doc=$null
    Guard
    $script:doc=$app.Presentations.Open("$dir\result.pptx",-1,0,0)
    $pages=@(foreach($slide in $doc.Slides){
        Guard
        $view=Export-Frame $slide "$dir\slide-$($slide.SlideIndex).png"
        $read=Inspect $slide
        $read.frame=$view.frame
        $read.pixels=$view.pixels
        $read
    })
    if($job.pdf){$doc.SaveAs("$dir\result.pdf",32)}
    return @{ok=$true;engine=$engine;steps=$history;pages=$pages;width=$doc.PageSetup.SlideWidth;height=$doc.PageSetup.SlideHeight}
}
$mutex=New-Object Threading.Mutex($false,'Local\PinkiePresentationWorker')
$locked=$false
try{
    try{$locked=$mutex.WaitOne(0)}catch [Threading.AbandonedMutexException]{$locked=$true}
    if(!$locked){throw 'busy'}
    $result=Edit
}catch{
    $result=@{ok=$false;step=$index;engine=$engine;steps=$history;error=$_.Exception.Message;line=$_.InvocationInfo.ScriptLineNumber}
    if($moveIndex){$result.move=$moveIndex}
}finally{
    if($doc){try{$doc.Saved=-1;$doc.Close()}catch{}}
    if($owned -and $app){
        try{if(!$app.Visible -and !$app.Presentations.Count){$app.Quit()}}catch{}
    }
    $app=$doc=$null
    [GC]::Collect()
    [GC]::WaitForPendingFinalizers()
    if($locked){$mutex.ReleaseMutex()}
    $mutex.Dispose()
}
$result | ConvertTo-Json -Compress -Depth 14 | Set-Content -LiteralPath "$dir/receipt.json" -Encoding UTF8
