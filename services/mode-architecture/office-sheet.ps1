# Read one small, ordinary worksheet from stdin. No file paths from the model,
# no extraction to disk, no Office process, no fetching links or evaluating cells.
# stdout is UTF-8 JSON or a fixed error category, never a partial table.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$main = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
$office = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
$package = 'http://schemas.openxmlformats.org/package/2006/relationships'

function XmlPart([string]$name, [string]$expected, [string]$ns = $main) {
    $entry = $zip.GetEntry($name)
    if (!$entry -or $entry.Length -gt 2097152) { throw 'size' }
    $stream = $entry.Open()
    try {
        $settings = [Xml.XmlReaderSettings]::new()
        $settings.DtdProcessing = [Xml.DtdProcessing]::Prohibit
        $settings.XmlResolver = $null
        $settings.MaxCharactersInDocument = 2097152
        $reader = [Xml.XmlReader]::Create($stream, $settings)
        try {
            $doc = [Xml.XmlDocument]::new()
            $doc.XmlResolver = $null
            $doc.PreserveWhitespace = $true
            $doc.Load($reader)
        } finally { $reader.Dispose() }
        $root = $doc.DocumentElement
        if ($root.LocalName -cne $expected -or $root.NamespaceURI -cne $ns) { throw 'shape' }
        return $root
    } finally { $stream.Dispose() }
}

function PlainText($node) {
    # No rich text, phonetic annotations or arbitrary concatenated child nodes.
    $texts = $node.GetElementsByTagName('t', $main)
    if ($texts.Count -ne 1 -or $texts[0].ParentNode -ne $node -or $texts[0].SelectNodes('*').Count) { throw 'shape' }
    $value = $texts[0].InnerText
    if ($value.Length -gt 8000) { throw 'size' }
    return [regex]::Replace($value, '_x([a-fA-F0-9]{4})_', {
        param($match)
        [char][Convert]::ToInt32($match.Groups[1].Value,16)
    })
}

function ReadRows {
    if ($zip.Entries.Count -gt 100) { throw 'size' }
    $seen = @{}
    foreach ($item in $zip.Entries) {
        if ($seen.ContainsKey($item.FullName) -or $item.FullName -match '(^/|\\|(?:^|/)\.\./|vbaProject|externalLinks/|connections\.xml|embeddings/)') { throw 'shape' }
        $seen[$item.FullName] = 1
    }
    $book = XmlPart 'xl/workbook.xml' 'workbook'
    $sheets = $book.GetElementsByTagName('sheet', $main)
    if ($sheets.Count -ne 1 -or $sheets[0].GetAttribute('state') -cnotin @('','visible')) { throw 'sheet' }
    $id = $sheets[0].GetAttribute('id', $office)
    $rels = XmlPart 'xl/_rels/workbook.xml.rels' 'Relationships' $package
    $matched = @($rels.GetElementsByTagName('Relationship',$package) | Where-Object { $_.GetAttribute('Id') -ceq $id })
    if (!$id -or $matched.Count -ne 1 -or $matched[0].GetAttribute('Type') -cne "$office/worksheet" -or
        $matched[0].GetAttribute('TargetMode') -eq 'External' -or
        $matched[0].GetAttribute('Target') -cnotin @('worksheets/sheet1.xml','/xl/worksheets/sheet1.xml')) { throw 'sheet' }

    $sheet = XmlPart 'xl/worksheets/sheet1.xml' 'worksheet'
    foreach ($tag in @('f','mergeCells','filterColumn','sheetProtection','hyperlinks','oleObjects')) {
        if ($sheet.GetElementsByTagName($tag,$main).Count) { throw 'complex' }
    }
    foreach ($col in $sheet.GetElementsByTagName('col',$main)) {
        if ($col.GetAttribute('hidden') -notin @('','0','false') -or $col.GetAttribute('width') -match '^0(\.0+)?$') { throw 'hidden' }
    }
    foreach ($fmt in $sheet.GetElementsByTagName('sheetFormatPr',$main)) {
        if ($fmt.GetAttribute('zeroHeight') -notin @('','0','false')) { throw 'hidden' }
    }
    $shared = @()
    if ($zip.GetEntry('xl/sharedStrings.xml')) {
        $strings = XmlPart 'xl/sharedStrings.xml' 'sst'
        $shared = $strings.GetElementsByTagName('si',$main)
        if ($shared.Count -gt 12024) { throw 'size' }
    }
    $data = $sheet.GetElementsByTagName('sheetData',$main)
    if ($data.Count -ne 1) { throw 'shape' }
    $rows = $data[0].SelectNodes('*')
    if ($rows.Count -lt 2 -or $rows.Count -gt 501) { throw 'size' }
    $result = [Collections.Generic.List[object]]::new()
    $width = 0
    $total = 0
    foreach ($row in $rows) {
        $n = $result.Count + 1
        if ($row.LocalName -cne 'row' -or $row.NamespaceURI -cne $main -or $row.GetAttribute('r') -cne [string]$n) { throw 'shape' }
        if ($row.GetAttribute('hidden') -notin @('','0','false') -or $row.GetAttribute('ht') -match '^0(\.0+)?$') { throw 'hidden' }
        $cells = $row.SelectNodes('*')
        if ($n -eq 1) { $width = $cells.Count }
        if ($width -lt 1 -or $width -gt 24 -or $cells.Count -gt $width) { throw 'shape' }
        $values = [string[]]::new($width)
        $last = -1
        foreach ($c in $cells) {
            if ($c.LocalName -cne 'c' -or $c.NamespaceURI -cne $main -or $c.GetAttribute('r') -cnotmatch "^([A-X])$n$") { throw 'shape' }
            $index = [int][char]$Matches[1] - 65
            if ($index -le $last -or $index -ge $width) { throw 'shape' }
            $last = $index
            $type = $c.GetAttribute('t')
            $nodes = $c.SelectNodes('*')
            $value = ''
            if ($nodes.Count -gt 1) { throw 'complex' }
            if ($nodes.Count -eq 1) {
                $node = $nodes[0]
                if ($node.NamespaceURI -cne $main) { throw 'shape' }
                if ($type -ceq 'inlineStr' -and $node.LocalName -ceq 'is') {
                    $value = PlainText $node
                } elseif ($node.LocalName -ceq 'v' -and !$node.SelectNodes('*').Count) {
                    $raw = $node.InnerText
                    if ($type -ceq 's' -and $raw -cmatch '^[0-9]{1,5}$' -and [int]$raw -lt $shared.Count) {
                        $value = PlainText $shared[[int]$raw]
                    } elseif ($type -cin @('','n') -and $c.GetAttribute('s') -in @('','0') -and $raw -cmatch '^-?[0-9]{1,15}$') {
                        $value = $raw
                    } else { throw 'complex' }
                } else { throw 'complex' }
            }
            $total += $value.Length
            if ($total -gt 500000) { throw 'size' }
            $values[$index] = $value
        }
        $result.Add($values)
    }
    [Console]::Write((ConvertTo-Json -InputObject $result.ToArray() -Depth 4 -Compress))
}

try {
    Add-Type -AssemblyName System.IO.Compression
    $bytes = [Convert]::FromBase64String([Console]::ReadLine())
    $buffer = [IO.MemoryStream]::new($bytes,$false)
    try {
        $zip = [IO.Compression.ZipArchive]::new($buffer,[IO.Compression.ZipArchiveMode]::Read)
        try { ReadRows } finally { $zip.Dispose() }
    } finally { $buffer.Dispose() }
} catch {
    $code = $_.Exception.Message
    if ($code -notin @('hidden','complex','size','sheet','shape')) { $code = 'format' }
    [Console]::Write($code)
    exit 1
}
