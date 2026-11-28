$ErrorActionPreference = "Stop"

$root = $PSScriptRoot
if (-not $root) { $root = Split-Path -Parent $MyInvocation.MyCommand.Path }
$hub = Join-Path $root "daguahub"
$comfy = Join-Path $root "ComfyUI_windows_portable"
$node = Join-Path $root "runtime\node.exe"
if (-not (Test-Path $node)) {
    $nodeCommand = Get-Command node -ErrorAction SilentlyContinue
    if ($nodeCommand) { $node = $nodeCommand.Source }
}
$pnpm = $env:DAGUA_PNPM
if (-not $pnpm) {
    $candidate = Join-Path $root "runtime\pnpm.cjs"
    if (Test-Path $candidate) { $pnpm = $candidate }
}
if (-not $pnpm) {
    $pnpmCommand = Get-Command pnpm -ErrorAction SilentlyContinue
    if ($pnpmCommand) { $pnpm = $pnpmCommand.Source }
}
function Invoke-Pnpm {
    param([Parameter(ValueFromRemainingArguments = $true)][string[]]$PnpmArgs)
    if (-not $pnpm) { throw "pnpm not found. Install Node.js + pnpm, or set DAGUA_PNPM." }
    if ($pnpm -match '\.(mjs|cjs|js)$') {
        & $node $pnpm @PnpmArgs
    } else {
        & $pnpm @PnpmArgs
    }
}
$webDist = Join-Path $hub "apps\web\dist\index.html"
$serverEntry = Join-Path $hub "apps\server\dist\index.js"

function Test-Port([int]$port) {
    return [bool](Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue)
}

# CIM launches a hidden process without inherited output handles.
function Start-BackgroundProcess([string]$File, [string]$Arguments, [string]$WorkDir) {
    $cmdLine = "`"$File`" $Arguments"
    $startup = New-CimInstance -ClassName Win32_ProcessStartup -Namespace root/cimv2 -ClientOnly -Property @{
        ShowWindow = [uint16]0
    }
    $result = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{
        CommandLine = $cmdLine
        CurrentDirectory = $WorkDir
        ProcessStartupInformation = $startup
    }
    if ($result.ReturnValue -ne 0 -or -not $result.ProcessId) { throw "Unable to start $File (code $($result.ReturnValue))." }
    return $result.ProcessId
}

# Build once when a production artifact is missing.
if (-not (Test-Path $webDist) -or -not (Test-Path $serverEntry)) {
    Invoke-Pnpm @("--filter", "@daguahub/web", "build") | Out-Null
    Invoke-Pnpm @("--filter", "@daguahub/server", "build") | Out-Null
}

# The user-facing app is served by the Hub on 8765.
# Port 5173 may belong to another project or an acceptance run. Never stop it.

if (-not (Test-Port 8765)) {
    [void](Start-BackgroundProcess $node "`"$serverEntry`"" $hub)
}

if (-not (Test-Port 8188)) {
    $python = Join-Path $comfy "python_embeded\python.exe"
    $comfyModels = Join-Path $root "models\ComfyUI"
    $comfyOutput = Join-Path $root "library\generated"
    New-Item -ItemType Directory -Force $comfyOutput | Out-Null
    $comfyArgs = "-s `"ComfyUI\main.py`" --windows-standalone-build --disable-auto-launch --models-directory `"$comfyModels`" --output-directory `"$comfyOutput`""
    [void](Start-BackgroundProcess $python $comfyArgs $comfy)
}

$ready = $false
for ($i = 0; $i -lt 40; $i++) {
    try {
        $probe = Invoke-WebRequest -Uri "http://127.0.0.1:8765/api/health" `
            -UseBasicParsing -TimeoutSec 2
        $health = $probe.Content | ConvertFrom-Json
        if ($probe.StatusCode -eq 200 -and $health.ok -eq $true -and $health.version) { $ready = $true; break }
    } catch {
    }
    Start-Sleep -Milliseconds 500
}
if (-not $ready) { throw "DAGUA Hub did not become ready on port 8765. Check the existing process and local logs." }
