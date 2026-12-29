# Limited, explicit OOXML fallback. No rendering claims without an Office host.
param([string]$dir)
$ErrorActionPreference='Stop'
. "$PSScriptRoot/presentation-chart.ps1"
$job=Get-Content -LiteralPath "$dir/job.json" -Encoding UTF8 -Raw | ConvertFrom-Json
$step=0
$history=@()
$zip=$null
try {
    if($job.pdf){throw 'pdf_needs_office'}
    $file="$dir/result.pptx"
    if($job.input){[IO.File]::Copy($job.input,$file)}
    else{[IO.Compression.ZipFile]::Open($file,'Create').Dispose()}
    $zip=[IO.Compression.ZipFile]::Open($file,'Update')
    $ns="xmlns:p='$presNs' xmlns:a='$drawNs' xmlns:r='$officeNs'"
    if(!$job.input){
        Put-Part $zip '[Content_Types].xml' "<Types xmlns='$ctNs'><Default Extension='rels' ContentType='application/vnd.openxmlformats-package.relationships+xml'/><Default Extension='xml' ContentType='application/xml'/><Override PartName='/ppt/presentation.xml' ContentType='application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml'/><Override PartName='/ppt/slideMasters/slideMaster1.xml' ContentType='application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml'/><Override PartName='/ppt/slideLayouts/slideLayout1.xml' ContentType='application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml'/><Override PartName='/ppt/theme/theme1.xml' ContentType='application/vnd.openxmlformats-officedocument.theme+xml'/></Types>"
        Put-Part $zip '_rels/.rels' "<Relationships xmlns='$relNs'><Relationship Id='rId1' Type='$officeNs/officeDocument' Target='ppt/presentation.xml'/></Relationships>"
        Put-Part $zip 'ppt/presentation.xml' "<p:presentation $ns><p:sldMasterIdLst><p:sldMasterId id='2147483648' r:id='master'/></p:sldMasterIdLst><p:sldIdLst/><p:sldSz cx='12192000' cy='6858000'/><p:notesSz cx='6858000' cy='9144000'/></p:presentation>"
        Put-Part $zip 'ppt/_rels/presentation.xml.rels' "<Relationships xmlns='$relNs'><Relationship Id='master' Type='$officeNs/slideMaster' Target='slideMasters/slideMaster1.xml'/></Relationships>"
        $empty="<p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id='1' name=''/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree></p:cSld>"
        $map="accent1='accent1' accent2='accent2' accent3='accent3' accent4='accent4' accent5='accent5' accent6='accent6' bg1='lt1' bg2='lt2' folHlink='folHlink' hlink='hlink' tx1='dk1' tx2='dk2'"
        Put-Part $zip 'ppt/slideMasters/slideMaster1.xml' "<p:sldMaster $ns>$empty<p:clrMap $map/><p:sldLayoutIdLst><p:sldLayoutId id='2147483649' r:id='layout'/></p:sldLayoutIdLst></p:sldMaster>"
        Put-Part $zip 'ppt/slideMasters/_rels/slideMaster1.xml.rels' "<Relationships xmlns='$relNs'><Relationship Id='layout' Type='$officeNs/slideLayout' Target='../slideLayouts/slideLayout1.xml'/><Relationship Id='theme' Type='$officeNs/theme' Target='../theme/theme1.xml'/></Relationships>"
        Put-Part $zip 'ppt/slideLayouts/slideLayout1.xml' "<p:sldLayout $ns type='blank' preserve='1'>$empty<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>"
        Put-Part $zip 'ppt/slideLayouts/_rels/slideLayout1.xml.rels' "<Relationships xmlns='$relNs'><Relationship Id='master' Type='$officeNs/slideMaster' Target='../slideMasters/slideMaster1.xml'/></Relationships>"
        $palette=[ordered]@{dk1='123F3C';lt1='FFFFFF';dk2='17202B';lt2='F8F6ED';accent1='08685F';accent2='DD5439';accent3='FFB755';accent4='A8E2CA';accent5='254778';accent6='7D598B';hlink='005BA1';folHlink='753C85'}
        $colors=foreach($key in $palette.Keys){"<a:$key><a:srgbClr val='$($palette[$key])'/></a:$key>"}
        $face="<a:latin typeface='Arial'/><a:ea typeface='Microsoft YaHei'/><a:cs typeface='Arial'/>"
        $fill="<a:solidFill><a:schemeClr val='phClr'/></a:solidFill>"
        $line="<a:ln w='12700'>$fill<a:prstDash val='solid'/></a:ln>"
        $shadow="<a:effectStyle><a:effectLst/></a:effectStyle>"
        $format="<a:fmtScheme name='Basic'><a:fillStyleLst>$($fill*3)</a:fillStyleLst><a:lnStyleLst>$($line*3)</a:lnStyleLst><a:effectStyleLst>$($shadow*3)</a:effectStyleLst><a:bgFillStyleLst>$($fill*3)</a:bgFillStyleLst></a:fmtScheme>"
        Put-Part $zip 'ppt/theme/theme1.xml' "<a:theme xmlns:a='$drawNs' name='Basic'><a:themeElements><a:clrScheme name='Basic'>$($colors -join '')</a:clrScheme><a:fontScheme name='Basic'><a:majorFont>$face</a:majorFont><a:minorFont>$face</a:minorFont></a:fontScheme>$format</a:themeElements></a:theme>"

    }
    $pres=Read-Part $zip 'ppt/presentation.xml'
    $rels=Read-Part $zip 'ppt/_rels/presentation.xml.rels'
    $types=Read-Part $zip '[Content_Types].xml'
    $list=$pres.DocumentElement.SelectSingleNode("*[local-name()='sldIdLst']")
    function PageFile($number){
        if($number -lt 1 -or $number -gt $list.ChildNodes.Count){throw 'page'}
        $rid=$list.ChildNodes[$number-1].GetAttribute('id',$officeNs)
        $target=($rels.DocumentElement.ChildNodes | Where-Object Id -eq $rid).Target
        if($target -notmatch '^slides/[\w-]+\.xml$'){throw 'slide_path'}
        return "ppt/$target"
    }
    function Read-Page($number){
        $pageXml=Read-Part $zip (PageFile $number)
        $z=0
        $objects=@(foreach($node in $pageXml.sld.cSld.spTree.ChildNodes){
            if($node.LocalName -notin 'sp','pic','graphicFrame','cxnSp','grpSp','contentPart'){continue}
            $z++
            $meta=$node.SelectSingleNode("./*/*[local-name()='cNvPr']")
            if(!$meta){throw 'shape_identity'}
            $tr=$node.SelectSingleNode("./*[local-name()='xfrm']|./*/*[local-name()='xfrm']")
            $obj=@{id=[int]$meta.id;name=$meta.name;z=$z;type=$node.LocalName;
                text=($node.SelectNodes(".//*[local-name()='t']").InnerText -join '')}
            if($tr -and $tr.off -and $tr.ext){
                $obj.x=$tr.off.x/12700;$obj.y=$tr.off.y/12700
                $obj.w=$tr.ext.cx/12700;$obj.h=$tr.ext.cy/12700
                $obj.rotation=[double]$tr.rot/60000
            }
            $obj
        })
        return @{page=$number;objects=$objects}
    }
    function Record-Step($number){
        $record=@{step=$step;op=$op.op;count=$list.ChildNodes.Count}
        if($number){
            $read=Read-Page $number
            $record.page=$number
            $record.objects=$read.objects.Count
            if($op.op -eq 'inspect'){$record.read=$read}
        }
        $script:history+=$record
    }
    function Fill-Xml($hex){
        if(!$hex){return ''}
        if($hex -notmatch '^#[0-9A-Fa-f]{6}$'){throw 'color'}
        return "<a:solidFill><a:srgbClr val='$($hex.Substring(1))'/></a:solidFill>"
    }
    function Slide-Links($part){
        $name="ppt/slides/_rels/$([IO.Path]::GetFileName($part)).rels"
        $links=Read-Part $zip $name
        # A notes page has a reverse relationship to its own slide. Sharing
        # that part between two slides would silently change the original.
        foreach($link in $links.DocumentElement.ChildNodes){
            if($link.Type -notin "$officeNs/slideLayout","$officeNs/image" -or $link.TargetMode -eq 'External'){
                throw 'complex_slide_needs_office'
            }
        }
        return $links
    }
    foreach($op in $job.steps){
        $step++
        if(Test-Path -LiteralPath "$dir/stop"){throw 'cancelled'}
        $supported=@{slide='op page background';text='op name x y w h size text page font bold color';
            set='op page id text x y w h rotation';shape='op page name x y w h type fill rotation';
            layer='op page id mode';duplicate='op page';delete='op page';order='op page to';inspect='op page'}
        if(!$supported.ContainsKey($op.op)){throw 'operation_needs_office'}
        foreach($key in $op.PSObject.Properties.Name){
            if($key -notin ($supported[$op.op] -split ' ')){throw 'field_needs_office'}
        }
        $number=if($op.page){[int]$op.page}else{$list.ChildNodes.Count}
        if($op.op -in 'slide','duplicate'){
            if($op.op -eq 'duplicate'){
                $source=PageFile $number
                $links=Slide-Links $source
                $body=(Read-Part $zip $source).OuterXml
                $number++
            }else{
                $number=if($op.page){[int]$op.page}else{$list.ChildNodes.Count+1}
                if($number -lt 1 -or $number -gt $list.ChildNodes.Count+1){throw 'page'}
            }
            $rid='r'+[guid]::NewGuid().ToString('N')
            $id=256
            foreach($node in $list.ChildNodes){$id=[Math]::Max($id,([int]$node.GetAttribute('id')+1))}
            $entry=$pres.CreateElement('p','sldId',$presNs)
            $entry.SetAttribute('id',[string]$id)
            $attr=$pres.CreateAttribute('r','id',$officeNs);$attr.Value=$rid
            $null=$entry.Attributes.Append($attr)
            $null=$list.InsertBefore($entry,$list.ChildNodes.Item($number-1))
            $rel=$rels.CreateElement('Relationship',$relNs)
            $rel.SetAttribute('Id',$rid);$rel.SetAttribute('Type',"$officeNs/slide");$rel.SetAttribute('Target',"slides/$rid.xml")
            $null=$rels.DocumentElement.AppendChild($rel)
            $ct=$types.CreateElement('Override',$ctNs)
            $ct.SetAttribute('PartName',"/ppt/slides/$rid.xml");$ct.SetAttribute('ContentType','application/vnd.openxmlformats-officedocument.presentationml.slide+xml')
            $null=$types.DocumentElement.AppendChild($ct)
            if($op.op -eq 'slide'){
                $layout=$zip.Entries | Where-Object FullName -Match '^ppt/slideLayouts/slideLayout[0-9]+\.xml$' | Select-Object -First 1
                if(!$layout){throw 'layout_missing'}
                $links=[xml]"<Relationships xmlns='$relNs'><Relationship Id='layout' Type='$officeNs/slideLayout' Target='../slideLayouts/$($layout.Name)'/></Relationships>"
                $bg=if($op.background){"<p:bg><p:bgPr>$(Fill-Xml $op.background)</p:bgPr></p:bg>"}
                $body="<p:sld $ns><p:cSld>$bg<p:spTree><p:nvGrpSpPr><p:cNvPr id='1' name=''/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree></p:cSld></p:sld>"
            }
            Put-Part $zip "ppt/slides/_rels/$rid.xml.rels" $links.OuterXml
            Put-Part $zip "ppt/slides/$rid.xml" $body
            Record-Step $number
            continue
        }
        $part=PageFile $number
        if($op.op -eq 'delete'){
            if($list.ChildNodes.Count -le 1){throw 'empty'}
            $null=Slide-Links $part
            $id=$list.ChildNodes[$number-1].GetAttribute('id',$officeNs)
            if($pres.SelectNodes("//*[@*[local-name()='id' and .='$id']]").Count -ne 1){throw 'slide_referenced'}
            foreach($entry in @($zip.Entries | Where-Object FullName -Match '\.rels$')){
                if($entry.FullName -eq 'ppt/_rels/presentation.xml.rels'){continue}
                $refs=Read-Part $zip $entry.FullName
                foreach($link in $refs.DocumentElement.ChildNodes){
                    if($link.Type -eq "$officeNs/slide" -and [IO.Path]::GetFileName($link.Target) -eq [IO.Path]::GetFileName($part)){throw 'slide_referenced'}
                }
            }
            $null=$list.RemoveChild($list.ChildNodes[$number-1])
            $null=$rels.DocumentElement.RemoveChild(($rels.DocumentElement.ChildNodes|Where-Object Id -eq $id))
            $null=$types.DocumentElement.RemoveChild(($types.DocumentElement.ChildNodes|Where-Object PartName -eq "/$part"))
            $zip.GetEntry($part).Delete()
            $zip.GetEntry("ppt/slides/_rels/$([IO.Path]::GetFileName($part)).rels").Delete()
            Record-Step 0
            continue
        }
        $xml=Read-Part $zip $part
        $tree=$xml.sld.cSld.spTree
        switch($op.op){
            {$_ -in 'text','shape'} {
                $id=2
                foreach($node in $xml.SelectNodes("//*[local-name()='cNvPr']")){$id=[Math]::Max($id,([int]$node.GetAttribute('id')+1))}
                $new=$xml.CreateDocumentFragment()
                $size=if($op.size){[int]($op.size*100)}else{2000}
                $preset=if($op.op -eq 'text'){'rect'}else{switch($op.type){1{'rect'}5{'roundRect'}9{'ellipse'}33{'rightArrow'}default{throw 'shape_needs_office'}}}
                $tx=if($op.op -eq 'text'){1}else{0}
                $font=if($op.font){"<a:latin typeface='$(Escape $op.font)'/><a:ea typeface='$(Escape $op.font)'/>"}
                $text=if($tx){"<p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr sz='$size' b='$([int]$op.bold)'>$(Fill-Xml $op.color)$font</a:rPr><a:t>$(Escape $op.text)</a:t></a:r></a:p></p:txBody>"}
                $new.InnerXml="<p:sp $ns><p:nvSpPr><p:cNvPr id='$id' name='$(Escape $op.name)'/><p:cNvSpPr txBox='$tx'/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm rot='$([long]($op.rotation*60000))'><a:off x='$([long]($op.x*12700))' y='$([long]($op.y*12700))'/><a:ext cx='$([long]($op.w*12700))' cy='$([long]($op.h*12700))'/></a:xfrm><a:prstGeom prst='$preset'><a:avLst/></a:prstGeom>$(Fill-Xml $op.fill)</p:spPr>$text</p:sp>"
                $null=$tree.AppendChild($new)
            }
            {$_ -in 'set','layer'} {
                $shapes=@($tree.ChildNodes | Where-Object LocalName -In 'sp','pic','graphicFrame','cxnSp','grpSp')
                $hits=@(foreach($item in $shapes){
                    $meta=$item.SelectSingleNode("./*/*[local-name()='cNvPr']")
                    if($op.id -is [string]){if($meta.name -ceq $op.id){$item}}
                    elseif([int]$meta.id -eq $op.id){$item}
                })
                if($hits.Count -ne 1){throw 'shape_not_unique'}
                $node=$hits[0]
                if($op.op -eq 'layer'){
                    $pos=[array]::IndexOf($shapes,$node)
                    switch($op.mode){
                        0 {if($pos -lt $shapes.Count-1){$null=$tree.InsertAfter($node,$shapes[-1])}}
                        1 {if($pos -gt 0){$null=$tree.InsertBefore($node,$shapes[0])}}
                        2 {if($pos -lt $shapes.Count-1){$null=$tree.InsertAfter($node,$shapes[$pos+1])}}
                        3 {if($pos -gt 0){$null=$tree.InsertBefore($node,$shapes[$pos-1])}}
                        default {throw 'layer_mode'}
                    }
                }else{
                    if($null -ne $op.text){
                        $runs=$node.SelectNodes("./*[local-name()='txBody']//*[local-name()='t']")
                        if($runs.Count -ne 1){throw 'rich_text_needs_office'}
                        $runs[0].InnerText=$op.text
                    }
                    $tr=$node.spPr.xfrm
                    foreach($k in 'x','y','w','h','rotation'){
                        if($null -eq $op.$k){continue}
                        if(!$tr -or !$tr.off -or !$tr.ext){throw 'transform_needs_office'}
                        $val=[string][long]($op.$k*12700)
                        switch($k){
                            'x' {$tr.off.SetAttribute('x',$val)}
                            'y' {$tr.off.SetAttribute('y',$val)}
                            'w' {$tr.ext.SetAttribute('cx',$val)}
                            'h' {$tr.ext.SetAttribute('cy',$val)}
                            'rotation' {$tr.SetAttribute('rot',[string][long]($op.rotation*60000))}
                        }
                    }
                }
            }
            'order' {
                if($op.to -lt 1 -or $op.to -gt $list.ChildNodes.Count){throw 'order'}
                $node=$list.RemoveChild($list.ChildNodes[$number-1])
                $null=$list.InsertBefore($node,$list.ChildNodes.Item($op.to-1))
                $number=$op.to
            }
            'inspect' {}
            default {throw 'operation_needs_office'}
        }
        Put-Part $zip $part $xml.OuterXml
        Record-Step $number
    }
    Put-Part $zip 'ppt/presentation.xml' $pres.OuterXml
    Put-Part $zip 'ppt/_rels/presentation.xml.rels' $rels.OuterXml
    Put-Part $zip '[Content_Types].xml' $types.OuterXml
    if(!$list.ChildNodes.Count){throw 'empty'}
    $pages=@(for($i=1;$i -le $list.ChildNodes.Count;$i++){
        Read-Page $i
    })
    return @{ok=$true;engine='pptx';steps=$history;pages=$pages;note='未安装 PowerPoint 或 WPS，仅处理文件，未渲染或检查画面。'}
}catch{return @{ok=$false;engine='pptx';steps=$history;step=$step;error=$_.Exception.Message;line=$_.InvocationInfo.ScriptLineNumber}}
finally{if($zip){$zip.Dispose()}}
