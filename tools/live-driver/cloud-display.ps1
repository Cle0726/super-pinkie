if ($env:GITHUB_ACTIONS -cne 'true' -or $env:RUNNER_ENVIRONMENT -cne 'github-hosted') {throw 'Hosted Actions only'}
$ErrorActionPreference='Stop'
Add-Type -Path "$PSScriptRoot/CloudDisplay.cs" -ReferencedAssemblies System.Drawing,System.Windows.Forms
[CloudDisplay]::Run([int]$args[0],(Join-Path (Get-Location) 'proof'))
