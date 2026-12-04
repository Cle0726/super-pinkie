param(
    [Parameter(Mandatory = $true)][string]$SourceRuntime,
    [Parameter(Mandatory = $true)][string]$PackagedAssets
)
$ErrorActionPreference = 'Stop'

# K3: a migrated c.4+ core ships pinkie-patches.json in its package root
# (three levels up from dist\control-ui\assets) and compiles its own Control
# UI chunks. The packaged entry + chat renderer are the source of truth.
$openclawRoot = Split-Path -Parent (Split-Path -Parent (Split-Path -Parent $PackagedAssets))
$migratedManifest = Join-Path $openclawRoot 'pinkie-patches.json'
if (-not (Test-Path -LiteralPath $migratedManifest -PathType Leaf)) {
    throw 'The bundled OpenClaw core is not a migrated C.le. core (pinkie-patches.json not found)'
}
$entries = @(Get-ChildItem -LiteralPath $PackagedAssets -Filter 'index-*.js' -File)
if ($entries.Count -ne 1) { throw 'Expected exactly one packaged browser entry' }
$chats = @(Get-ChildItem -LiteralPath $PackagedAssets -Filter 'chat-page-*.js' -File)
if ($chats.Count -ne 1) { throw 'Expected exactly one packaged chat renderer' }
$entryText = Get-Content -LiteralPath $entries[0].FullName -Raw -Encoding UTF8
$quote = '[\x22\x27\x60]'
$target = [regex]::Escape('./' + $chats[0].Name)
$importPattern = '\bimport\s*\(\s*' + $quote + $target + '\?v=[a-f0-9]{10}' + $quote + '\s*\)'
if ($entryText -notmatch $importPattern) { throw 'The packaged entry does not import the packaged chat renderer' }
$chatText = Get-Content -LiteralPath $chats[0].FullName -Raw -Encoding UTF8
foreach ($marker in @('pinkie-process', 'data-pinkie-thinking')) {
    if (-not $chatText.Contains($marker)) { throw "The packaged chat renderer is missing $marker" }
}
