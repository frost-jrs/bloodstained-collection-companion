param([int]$Port = 0, [string]$Slot = '', [switch]$NoBrowser)
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
$nodeCommand = Get-Command node.exe -ErrorAction SilentlyContinue
$nodePath = if ($nodeCommand) { $nodeCommand.Source } else { $null }
if (-not $nodePath) {
    $bundled = Join-Path $env:USERPROFILE '.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe'
    if (Test-Path -LiteralPath $bundled) { $nodePath = $bundled }
}
if (-not $nodePath) { throw 'Node.js 22+ was not found. Install Node.js LTS, or add node.exe to PATH.' }
$major = [int]((& $nodePath --version).TrimStart('v').Split('.')[0])
if ($major -lt 22) { throw 'Node.js 22+ is required.' }
$launchArgs = @((Join-Path $PSScriptRoot 'src\cli.mjs'), 'serve', '--open', (-not $NoBrowser).ToString().ToLowerInvariant())
if ($Port -gt 0) { $launchArgs += @('--port', $Port.ToString()) }
if ($Slot) { $launchArgs += @('--slot', $Slot) }
& $nodePath @launchArgs
exit $LASTEXITCODE
