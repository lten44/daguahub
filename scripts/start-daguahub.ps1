$ErrorActionPreference = "SilentlyContinue"

$root = $PSScriptRoot
if (-not $root) { $root = Split-Path -Parent $MyInvocation.MyCommand.Path }
$hub = Join-Path $root "daguahub"
$comfy = Join-Path $root "ComfyUI_windows_portable"
$tools = Join-Path $root "tools"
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
if (-not $pnpm) {
    Write-Host "pnpm not found. Install Node.js + pnpm, or set DAGUA_PNPM."
    exit 1
}
$pnpmIsScript = $pnpm -match '\.(mjs|cjs|js)$'
$pnpmFile = if ($pnpmIsScript) { $node } else { $pnpm }
$pnpmPrefix = if ($pnpmIsScript) { @($pnpm) } else { @() }

function Test-Port([int]$port) {
    return [bool](Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue)
}

# 1. Daguahub Hub (MCP + Qwen API)
if (-not (Test-Port 8765)) {
    Start-Process -FilePath $pnpmFile -ArgumentList (@($pnpmPrefix) + @("--filter", "@daguahub/server", "dev")) -WorkingDirectory $hub -WindowStyle Hidden
}

# 2. Dagua original canvas (self-built)
if (-not (Test-Port 5173)) {
    Start-Process -FilePath $pnpmFile -ArgumentList (@($pnpmPrefix) + @("--filter", "@daguahub/web", "dev")) -WorkingDirectory $hub -WindowStyle Hidden
}

# 3. ComfyUI
if (-not (Test-Port 8188)) {
    Start-Process -FilePath (Join-Path $comfy "run_nvidia_gpu.bat") -WorkingDirectory $comfy -WindowStyle Hidden
}

# 4. Named Cloudflare Tunnel
$tokenFile = Join-Path $tools "cloudflared-token.txt"
if (-not (Test-Path $tokenFile)) {
    $tokenFile = Join-Path $env:USERPROFILE ".daguahub\cloudflared-token.txt"
}
$token = if (Test-Path $tokenFile) { (Get-Content $tokenFile -Raw).Trim() } else { $env:CLOUDFLARED_TOKEN }
$alreadyRunning = Get-CimInstance Win32_Process -Filter "Name='cloudflared.exe'" |
    Where-Object { $_.CommandLine -match "run --token" }
if ($token -and -not $alreadyRunning) {
    Start-Process -FilePath (Join-Path $tools "cloudflared.exe") `
        -ArgumentList @("tunnel", "--no-autoupdate", "run", "--token", $token) `
        -WindowStyle Hidden
}
