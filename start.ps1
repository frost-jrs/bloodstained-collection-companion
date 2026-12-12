param([int]$Port = 0, [string]$Slot = '', [string]$GameDirectory = '', [switch]$NoBrowser)
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
$portableNode = Join-Path $PSScriptRoot 'runtime\node\node.exe'
$nodeCommand = Get-Command node.exe -ErrorAction SilentlyContinue
$nodePath = if (Test-Path -LiteralPath $portableNode) { $portableNode } elseif ($nodeCommand) { $nodeCommand.Source } else { $null }
if (-not $nodePath) { throw 'Node.js 22+ was not found. Install Node.js LTS, or add node.exe to PATH.' }
$major = [int]((& $nodePath --version).TrimStart('v').Split('.')[0])
if ($major -lt 22) { throw 'Node.js 22+ is required.' }
$launchArgs = @((Join-Path $PSScriptRoot 'src\cli.mjs'), 'serve', '--open', (-not $NoBrowser).ToString().ToLowerInvariant())
if ($Port -gt 0) { $launchArgs += @('--port', $Port.ToString()) }
if ($Slot) { $launchArgs += @('--slot', $Slot) }
if ($GameDirectory) { $launchArgs += @('--game-dir', $GameDirectory) }
& $nodePath @launchArgs
exit $LASTEXITCODE
