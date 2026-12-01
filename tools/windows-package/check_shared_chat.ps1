param(
    [Parameter(Mandatory = $true)][string]$SourceRuntime,
    [Parameter(Mandatory = $true)][string]$PackagedAssets
)
$ErrorActionPreference = 'Stop'

# K3: a c.4+ core ships pinkie-patches.json in its package root (three levels
# up from dist\control-ui\assets) and compiles its own Control UI chunks, so
# ui\runtime is a different build. There the packaged entry + chat renderer
# are the source of truth; a plain OpenClaw package keeps the original
# comparison against ui\runtime byte for byte.
$openclawRoot = Split-Path -Parent (Split-Path -Parent (Split-Path -Parent $PackagedAssets))
$migratedManifest = Join-Path $openclawRoot 'pinkie-patches.json'
if (Test-Path -LiteralPath $migratedManifest -PathType Leaf) {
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
    return
}

# An upstream runtime may contain other chat-page chunks. Check the shared
# source's actual filename and the entry that imports it, never the first glob
# result. The byte comparison prevents a stale overlay from passing by marker.
$chats = @(Get-ChildItem -LiteralPath $SourceRuntime -Filter 'chat-page-*.js' -File)
if ($chats.Count -ne 1) { throw 'Expected exactly one shared chat renderer' }
$entries = @(Get-ChildItem -LiteralPath $SourceRuntime -Filter 'index-*.js' -File)
if ($entries.Count -ne 1) { throw 'Expected exactly one shared browser entry' }
$packagedChat = Join-Path $PackagedAssets $chats[0].Name
$packagedEntry = Join-Path $PackagedAssets $entries[0].Name
if (-not (Test-Path -LiteralPath $packagedChat -PathType Leaf)) { throw 'The packaged shared chat renderer is missing' }
if (-not (Test-Path -LiteralPath $packagedEntry -PathType Leaf)) { throw 'The packaged shared browser entry is missing' }
if ((Get-FileHash -LiteralPath $chats[0].FullName -Algorithm SHA256).Hash -ne (Get-FileHash -LiteralPath $packagedChat -Algorithm SHA256).Hash) {
    throw 'The packaged chat renderer differs from shared source'
}
$entryText = Get-Content -LiteralPath $packagedEntry -Raw -Encoding UTF8
$quote = '[\x22\x27\x60]'
$target = [regex]::Escape('./' + $chats[0].Name)
$importPattern = '\bimport\s*\(\s*' + $quote + $target + '(?:\?[^\x22\x27\x60]*)?' + $quote + '\s*\)'
if ($entryText -notmatch $importPattern) { throw 'The packaged entry does not import the shared chat renderer' }
$chatText = Get-Content -LiteralPath $packagedChat -Raw -Encoding UTF8
foreach ($marker in @('pinkie-chat-timeline:v31', 'pinkie-thinking-segments:v1')) {
    if (-not $chatText.Contains($marker)) { throw "The shared chat renderer is missing $marker" }
}
