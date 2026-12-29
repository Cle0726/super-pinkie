# Insert native chart parts into the private copy without opening an Excel window.
Add-Type -AssemblyName System.IO.Compression.FileSystem
Add-Type -AssemblyName System.IO.Compression
function Put-Part($zip,$name,$body) {
    $prev=$zip.GetEntry($name)
    if($prev){$prev.Delete()}
    $stream=$zip.CreateEntry($name).Open()
    try{
        if($body -is [byte[]]){$stream.Write($body,0,$body.Length)}
        else{
            $writer=New-Object IO.StreamWriter($stream,(New-Object Text.UTF8Encoding($false)))
            $writer.Write([string]$body);$writer.Flush()
        }
    }finally{$stream.Dispose()}
}
function Read-Part($zip,$name) {
    $entry=$zip.GetEntry($name)
    if(!$entry -or $entry.Length -gt 16000000){throw 'invalid_xml_part'}
    $reader=New-Object IO.StreamReader($entry.Open())
    try{
        $xml=New-Object Xml.XmlDocument
        $xml.XmlResolver=$null
        $xml.LoadXml($reader.ReadToEnd())
        return $xml
    }finally{$reader.Dispose()}
}
function Escape($s){return [Security.SecurityElement]::Escape([string]$s)}
$relNs='http://schemas.openxmlformats.org/package/2006/relationships'
$officeNs='http://schemas.openxmlformats.org/officeDocument/2006/relationships'
$presNs='http://schemas.openxmlformats.org/presentationml/2006/main'
$drawNs='http://schemas.openxmlformats.org/drawingml/2006/main'
$ctNs='http://schemas.openxmlformats.org/package/2006/content-types'
$sheetNs='http://schemas.openxmlformats.org/spreadsheetml/2006/main'
function Book($op,$file) {
    $book=[IO.Compression.ZipFile]::Open($file,'Create')
    try{
        function Add-Entry($name,$body){
            $writer=New-Object IO.StreamWriter($book.CreateEntry($name).Open())
            try{$writer.Write([string]$body)}finally{$writer.Dispose()}
        }
        Add-Entry '[Content_Types].xml' "<Types xmlns='$ctNs'><Default Extension='rels' ContentType='application/vnd.openxmlformats-package.relationships+xml'/><Override PartName='/xl/workbook.xml' ContentType='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml'/><Override PartName='/xl/worksheets/sheet1.xml' ContentType='application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml'/></Types>"
        Add-Entry '_rels/.rels' "<Relationships xmlns='$relNs'><Relationship Id='rId1' Type='$officeNs/officeDocument' Target='xl/workbook.xml'/></Relationships>"
        Add-Entry 'xl/workbook.xml' "<workbook xmlns='$sheetNs' xmlns:r='$officeNs'><sheets><sheet name='Data' sheetId='1' r:id='rId1'/></sheets></workbook>"
        Add-Entry 'xl/_rels/workbook.xml.rels' "<Relationships xmlns='$relNs'><Relationship Id='rId1' Type='$officeNs/worksheet' Target='worksheets/sheet1.xml'/></Relationships>"
        $rows=for($i=0;$i -le $op.categories.Count;$i++){
            $n=$i+1
            $cat=if($i){Escape $op.categories[$i-1]}else{'Category'}
            $cells=for($j=0;$j -lt $op.series.Count;$j++){
                $ref=([string][char](66+$j))+$n
                if(!$i){"<c r='$ref' t='inlineStr'><is><t>$(Escape $op.series[$j].name)</t></is></c>"}
                else{"<c r='$ref'><v>$([double]$op.series[$j].values[$i-1])</v></c>"}
            }
            "<row r='$n'><c r='A$n' t='inlineStr'><is><t>$cat</t></is></c>$($cells -join '')</row>"
        }
        Add-Entry 'xl/worksheets/sheet1.xml' "<worksheet xmlns='$sheetNs'><sheetData>$($rows -join '')</sheetData></worksheet>"
    }finally{$book.Dispose()}
}
function Insert-Chart($file,$page,$shape,$op) {
    $n=$op.categories.Count
    if(!$n -or !$op.series.Count -or $n -gt 500 -or $op.series.Count -gt 20){throw 'chart_data'}
    $key='pinkie'+[guid]::NewGuid().ToString('N')
    $chartNs='http://schemas.openxmlformats.org/drawingml/2006/chart'
    $parts=for($i=0;$i -lt $op.series.Count;$i++){
        $s=$op.series[$i]
        if($s.values.Count -ne $n){throw 'chart_data'}
        $col=[char](66+$i)
        $cats=for($j=0;$j -lt $n;$j++){"<c:pt idx='$j'><c:v>$(Escape $op.categories[$j])</c:v></c:pt>"}
        $vals=for($j=0;$j -lt $n;$j++){"<c:pt idx='$j'><c:v>$([double]$s.values[$j])</c:v></c:pt>"}
        $style=''
        if($s.color -match '^#[a-f0-9]{6}$'){$style="<c:spPr><a:solidFill><a:srgbClr val='$($s.color.Substring(1))'/></a:solidFill></c:spPr>"}
        "<c:ser><c:idx val='$i'/><c:order val='$i'/><c:tx><c:strRef><c:f>Data!$col$('1')</c:f><c:strCache><c:ptCount val='1'/><c:pt idx='0'><c:v>$(Escape $s.name)</c:v></c:pt></c:strCache></c:strRef></c:tx>$style<c:cat><c:strRef><c:f>Data!A2:A$($n+1)</c:f><c:strCache><c:ptCount val='$n'/>$($cats -join '')</c:strCache></c:strRef></c:cat><c:val><c:numRef><c:f>Data!$($col)2:$col$($n+1)</c:f><c:numCache><c:formatCode>General</c:formatCode><c:ptCount val='$n'/>$($vals -join '')</c:numCache></c:numRef></c:val></c:ser>"
    }
    $chartType=switch($op.type){4{'lineChart'}5{'pieChart'}51{'barChart'}default{throw 'chart_type'}}
    $style=switch($op.type){4{"<c:grouping val='standard'/>"}51{"<c:barDir val='col'/><c:grouping val='clustered'/>"}5{"<c:varyColors val='1'/>"}}
    $axes=$ids=''
    if($op.type -ne 5){
        $ids="<c:axId val='1'/><c:axId val='2'/>"
        $axes="<c:catAx><c:axId val='1'/><c:scaling/><c:delete val='0'/><c:axPos val='b'/><c:crossAx val='2'/></c:catAx><c:valAx><c:axId val='2'/><c:scaling/><c:delete val='0'/><c:axPos val='l'/><c:majorGridlines/><c:crossAx val='1'/></c:valAx>"
    }
    $legend=if($op.series.Count -gt 1){"<c:legend><c:legendPos val='b'/></c:legend>"}
    $chart="<c:chartSpace xmlns:c='$chartNs' xmlns:a='$drawNs' xmlns:r='$officeNs'><c:chart><c:autoTitleDeleted val='1'/><c:plotArea><c:$chartType>$style$($parts -join '')$ids</c:$chartType>$axes</c:plotArea>$legend</c:chart><c:externalData r:id='rId1'><c:autoUpdate val='0'/></c:externalData></c:chartSpace>"
    $bookFile="$dir/$key.xlsx"
    Book $op $bookFile
    $zip=[IO.Compression.ZipFile]::Open($file,'Update')
    try{
        $types=Read-Part $zip '[Content_Types].xml'
        $t=$types.CreateElement('Override',$ctNs)
        $t.SetAttribute('PartName',"/ppt/charts/$key.xml");$t.SetAttribute('ContentType','application/vnd.openxmlformats-officedocument.drawingml.chart+xml')
        $null=$types.DocumentElement.AppendChild($t)
        $t=$types.CreateElement('Override',$ctNs)
        $t.SetAttribute('PartName',"/ppt/embeddings/$key.xlsx");$t.SetAttribute('ContentType','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
        $null=$types.DocumentElement.AppendChild($t)
        Put-Part $zip '[Content_Types].xml' $types.OuterXml
        Put-Part $zip "ppt/charts/$key.xml" $chart
        Put-Part $zip "ppt/embeddings/$key.xlsx" ([IO.File]::ReadAllBytes($bookFile))
        Put-Part $zip "ppt/charts/_rels/$key.xml.rels" "<Relationships xmlns='$relNs'><Relationship Id='rId1' Type='$officeNs/package' Target='../embeddings/$key.xlsx'/></Relationships>"
        $pres=Read-Part $zip 'ppt/presentation.xml'
        $links=Read-Part $zip 'ppt/_rels/presentation.xml.rels'
        $ref=$pres.presentation.sldIdLst.ChildNodes[$page-1].GetAttribute('id',$officeNs)
        $target=($links.Relationships.Relationship | Where-Object Id -eq $ref).Target
        if($target -notmatch '^slides/slide\d+\.xml$'){throw 'slide_path'}
        $pageXml=Read-Part $zip "ppt/$target"
        $old=$pageXml.SelectSingleNode("//*[local-name()='cNvPr' and @id='$($shape.id)']").ParentNode.ParentNode
        $relFile="ppt/slides/_rels/$([IO.Path]::GetFileName($target)).rels"
        $links=Read-Part $zip $relFile
        $r=$links.CreateElement('Relationship',$relNs)
        $r.SetAttribute('Id',$key);$r.SetAttribute('Type',"$officeNs/chart");$r.SetAttribute('Target',"../charts/$key.xml")
        $null=$links.DocumentElement.AppendChild($r)
        Put-Part $zip $relFile $links.OuterXml
        $frame=$pageXml.CreateDocumentFragment()
        $frame.InnerXml="<p:graphicFrame xmlns:p='$presNs' xmlns:a='$drawNs' xmlns:r='$officeNs'><p:nvGraphicFramePr><p:cNvPr id='$($shape.id)' name='$(Escape $shape.name)'/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x='$([long]($shape.x*12700))' y='$([long]($shape.y*12700))'/><a:ext cx='$([long]($shape.w*12700))' cy='$([long]($shape.h*12700))'/></p:xfrm><a:graphic><a:graphicData uri='$chartNs'><c:chart xmlns:c='$chartNs' r:id='$key'/></a:graphicData></a:graphic></p:graphicFrame>"
        $null=$old.ParentNode.ReplaceChild($frame,$old)
        Put-Part $zip "ppt/$target" $pageXml.OuterXml
    }finally{$zip.Dispose()}
}