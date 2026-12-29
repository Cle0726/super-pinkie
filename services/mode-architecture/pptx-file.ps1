# Limited, explicit OOXML fallback. No rendering claims without an Office host.
param([string]$dir)
$ErrorActionPreference='Stop'
. "$PSScriptRoot/presentation-chart.ps1"
$job=Get-Content -LiteralPath "$dir/job.json" -Encoding UTF8 -Raw | ConvertFrom-Json
$step=0
$zip=$null
try {
    if($job.pdf){throw 'pdf_needs_office'}
    $file="$dir/result.pptx"
    if($job.input){[IO.File]::Copy($job.input,$file)}
    else{[IO.Compression.ZipFile]::Open($file,'Create').Dispose()}
    $zip=[IO.Compression.ZipFile]::Open($file,'Update')
    $ns="xmlns:p='$presNs' xmlns:a='$drawNs' xmlns:r='$officeNs'"
    if(!$job.input){
        Put-Part $zip '[Content_Types].xml' "<Types xmlns='$ctNs'><Default Extension='rels' ContentType='application/vnd.openxmlformats-package.relationships+xml'/><Default Extension='xml' ContentType='application/xml'/><Override PartName='/ppt/presentation.xml' ContentType='application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml'/></Types>"
        Put-Part $zip '_rels/.rels' "<Relationships xmlns='$relNs'><Relationship Id='rId1' Type='$officeNs/officeDocument' Target='ppt/presentation.xml'/></Relationships>"
        Put-Part $zip 'ppt/presentation.xml' "<p:presentation $ns><p:sldIdLst/><p:sldSz cx='12192000' cy='6858000'/><p:notesSz cx='6858000' cy='9144000'/></p:presentation>"
        Put-Part $zip 'ppt/_rels/presentation.xml.rels' "<Relationships xmlns='$relNs'/>"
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
    foreach($op in $job.steps){
        $step++
        if(Test-Path -LiteralPath "$dir/stop"){throw 'cancelled'}
        $number=if($op.page){[int]$op.page}else{$list.ChildNodes.Count}
        if($op.op -eq 'slide'){
            if($op.background -or $op.layout -or $op.page){throw 'style_needs_office'}
            $rid='r'+[guid]::NewGuid().ToString('N')
            $id=256
            foreach($node in $list.ChildNodes){$id=[Math]::Max($id,([int]$node.GetAttribute('id')+1))}
            $entry=$pres.CreateElement('p','sldId',$presNs)
            $entry.SetAttribute('id',[string]$id)
            $attr=$pres.CreateAttribute('r','id',$officeNs);$attr.Value=$rid
            $null=$entry.Attributes.Append($attr);$null=$list.AppendChild($entry)
            $rel=$rels.CreateElement('Relationship',$relNs)
            $rel.SetAttribute('Id',$rid);$rel.SetAttribute('Type',"$officeNs/slide");$rel.SetAttribute('Target',"slides/$rid.xml")
            $null=$rels.DocumentElement.AppendChild($rel)
            $ct=$types.CreateElement('Override',$ctNs)
            $ct.SetAttribute('PartName',"/ppt/slides/$rid.xml");$ct.SetAttribute('ContentType','application/vnd.openxmlformats-officedocument.presentationml.slide+xml')
            $null=$types.DocumentElement.AppendChild($ct)
            Put-Part $zip "ppt/slides/$rid.xml" "<p:sld $ns><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id='1' name=''/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree></p:cSld></p:sld>"
            continue
        }
        $part=PageFile $number
        $xml=Read-Part $zip $part
        $tree=$xml.sld.cSld.spTree
        switch($op.op){
            'text' {
                $id=2
                foreach($node in $xml.SelectNodes("//*[local-name()='cNvPr']")){$id=[Math]::Max($id,([int]$node.GetAttribute('id')+1))}
                $new=$xml.CreateDocumentFragment()
                $size=if($op.size){[int]($op.size*100)}else{2000}
                $new.InnerXml="<p:sp $ns><p:nvSpPr><p:cNvPr id='$id' name='$(Escape $op.name)'/><p:cNvSpPr txBox='1'/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x='$([long]($op.x*12700))' y='$([long]($op.y*12700))'/><a:ext cx='$([long]($op.w*12700))' cy='$([long]($op.h*12700))'/></a:xfrm><a:prstGeom prst='rect'><a:avLst/></a:prstGeom></p:spPr><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr sz='$size'/><a:t>$(Escape $op.text)</a:t></a:r></a:p></p:txBody></p:sp>"
                $null=$tree.AppendChild($new)
            }
            'set' {
                $hits=@($tree.ChildNodes | Where-Object {$_.nvSpPr.cNvPr.id -eq [string]$op.id -or $_.nvSpPr.cNvPr.name -ceq $op.id})
                if($hits.Count -ne 1 -or $null -eq $op.text){throw 'text_only'}
                $runs=$hits[0].SelectNodes(".//*[local-name()='t']")
                if($runs.Count -ne 1){throw 'rich_text_needs_office'}
                $runs[0].InnerText=$op.text
            }
            'order' {
                if($op.to -lt 1 -or $op.to -gt $list.ChildNodes.Count){throw 'order'}
                $node=$list.RemoveChild($list.ChildNodes[$number-1])
                $null=$list.InsertBefore($node,$list.ChildNodes.Item($op.to-1))
            }
            'inspect' {}
            default {throw 'operation_needs_office'}
        }
        Put-Part $zip $part $xml.OuterXml
    }
    Put-Part $zip 'ppt/presentation.xml' $pres.OuterXml
    Put-Part $zip 'ppt/_rels/presentation.xml.rels' $rels.OuterXml
    Put-Part $zip '[Content_Types].xml' $types.OuterXml
    $pages=@(for($i=1;$i -le $list.ChildNodes.Count;$i++){
        $xml=Read-Part $zip (PageFile $i)
        $items=@(foreach($node in $xml.sld.cSld.spTree.ChildNodes){
            $meta=$node.SelectSingleNode("./*/*[local-name()='cNvPr']")
            if($meta){
                $tr=$node.SelectSingleNode("./*[local-name()='spPr']/*[local-name()='xfrm']")
                @{id=[int]$meta.id;name=$meta.name;text=($node.SelectNodes(".//*[local-name()='t']").InnerText -join '');
                  x=$tr.off.x/12700;y=$tr.off.y/12700;w=$tr.ext.cx/12700;h=$tr.ext.cy/12700}
            }
        })
        @{page=$i;objects=$items}
    })
    return @{ok=$true;engine='pptx';pages=$pages;note='未安装 PowerPoint 或 WPS，仅处理文件，未渲染或检查画面。'}
}catch{return @{ok=$false;engine='pptx';step=$step;error=$_.Exception.Message;line=$_.InvocationInfo.ScriptLineNumber}}
finally{if($zip){$zip.Dispose()}}