param(
    [string]$Destination = "E:\Daguahub-public",
    [switch]$Force
)

$ErrorActionPreference = "Stop"
$source = Split-Path -Parent $PSScriptRoot
$destination = [System.IO.Path]::GetFullPath($Destination)

if (Test-Path $destination) {
    if (-not $Force) {
        throw "Destination already exists: $destination. Use -Force to overwrite."
    }
    Remove-Item $destination -Recurse -Force
}
New-Item -ItemType Directory -Force $destination | Out-Null

$rootFiles = @(
    "README.md",
    "ACKNOWLEDGEMENTS.md",
    "PUBLISHING.md",
    ".gitignore",
    "dagua.ico",
    "open-canvas.ps1",
    "open-canvas.cmd",
    "open-canvas-dev.ps1",
    "start-daguahub.ps1",
    "start-daguahub-app.ps1",
    "stop-daguahub.ps1",
    "stop-daguahub.cmd"
)

foreach ($file in $rootFiles) {
    $from = Join-Path $source $file
    if (Test-Path $from) {
        Copy-Item $from (Join-Path $destination $file) -Force
    }
}

# Tools: source/scripts only. Never copy cloudflared token, logs or binaries.
$toolFiles = @(
    "DaguaLauncher.cs",
    "consolidate-models.ps1",
    "repair-model-links.ps1"
)
New-Item -ItemType Directory -Force (Join-Path $destination "tools") | Out-Null
foreach ($file in $toolFiles) {
    $from = Join-Path $source "tools\$file"
    if (Test-Path $from) {
        Copy-Item $from (Join-Path $destination "tools\$file") -Force
    }
}

if (Test-Path (Join-Path $source "resources")) {
    robocopy (Join-Path $source "resources") (Join-Path $destination "resources") /E /NFL /NDL /NJH /NJS /NP | Out-Null
}

# Main application: copy source only. Data, build output and dependencies are excluded.
$excludeDirs = @(
    "node_modules", "data", ".chrome-profile", "exports", "dist", ".vite", "smoke"
)
$excludeFiles = @("*.log", "*.db", "*.sqlite", "*.sqlite3", "*.token", "*.tsbuildinfo")

$appSource = Join-Path $source "daguahub"
$appDestination = Join-Path $destination "daguahub"
$args = @(
    $appSource, $appDestination, "/E", "/NFL", "/NDL", "/NJH", "/NJS", "/NP",
    "/XD"
) + $excludeDirs + @("/XF") + $excludeFiles

robocopy @args | Out-Null

if (Test-Path (Join-Path $source "plans")) {
    robocopy (Join-Path $source "plans") (Join-Path $destination "plans") /E /NFL /NDL /NJH /NJS /NP | Out-Null
}

# Remove any accidental secret-shaped files from the copy.
Get-ChildItem $destination -Recurse -File -Include "*.log", "*.token", "*.db", "*.sqlite", "*.sqlite3" -ErrorAction SilentlyContinue |
    Remove-Item -Force


# GPT/MCP is a private add-on and is not part of the open-source copy.
$mcpPaths = @(
    (Join-Path $destination "daguahub\apps\server\src\mcp.ts"),
    (Join-Path $destination "daguahub\apps\server\src\mcp-http.ts"),
    (Join-Path $destination "daguahub\apps\server\src\mcp-stdio.ts"),
    (Join-Path $destination "daguahub\docs\chatgpt"),
    (Join-Path $destination "daguahub\docs\knowledge")
)
foreach ($mcpPath in $mcpPaths) {
    if (Test-Path $mcpPath) { Remove-Item $mcpPath -Recurse -Force }
}
Get-ChildItem (Join-Path $destination "daguahub\apps\server") -Filter "test-*mcp*.mjs" -File -ErrorAction SilentlyContinue |
    Remove-Item -Force

# Drop the private add-on build entry so the public server builds without it.
$tsupPath = Join-Path $destination "daguahub\apps\server\tsup.config.ts"
if (Test-Path $tsupPath) {
    $tsup = Get-Content $tsupPath -Raw
    $tsup = $tsup.Replace('entry: ["src/index.ts", "src/mcp-http.ts", "src/mcp-stdio.ts"]', 'entry: ["src/index.ts"]')
    Set-Content -LiteralPath $tsupPath -Value $tsup -Encoding UTF8
}

# The SDK is only used by the private add-on.
$pkgPath = Join-Path $destination "daguahub\apps\server\package.json"
if (Test-Path $pkgPath) {
    $pkg = Get-Content $pkgPath -Raw | ConvertFrom-Json
    if ($pkg.dependencies.PSObject.Properties["@modelcontextprotocol/sdk"]) {
        $pkg.dependencies.PSObject.Properties.Remove("@modelcontextprotocol/sdk")
        $pkg | ConvertTo-Json -Depth 20 | Set-Content -LiteralPath $pkgPath -Encoding UTF8
    }
}

$size = (Get-ChildItem $destination -Recurse -File | Measure-Object Length -Sum).Sum
Write-Host ""
Write-Host "Public copy created: $destination"
Write-Host ("Files: {0}  Size: {1:N1} MB" -f (Get-ChildItem $destination -Recurse -File).Count, ($size / 1MB))
Write-Host ""
Write-Host "Next:"
Write-Host "  cd `"$destination`""
Write-Host "  pnpm install"
Write-Host "  pnpm -r build"
Write-Host "  git init"
Write-Host ""
Write-Host "Do not copy models/, ComfyUI_windows_portable/, runtime/ or any data/ folder."
