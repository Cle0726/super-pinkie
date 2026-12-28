if ($env:GITHUB_ACTIONS -cne 'true' -or $env:RUNNER_ENVIRONMENT -cne 'github-hosted') {throw 'Hosted Actions only'}
$ErrorActionPreference='Stop'
Add-Type -Path "$PSScriptRoot/CloudInput.cs"
[CloudInput]::Run($args[0],(Join-Path (Get-Location) 'proof/sent.txt'))
