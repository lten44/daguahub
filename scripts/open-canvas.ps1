$ErrorActionPreference = "Stop"

# ---------------------------------------------------------------------------
# Prefer the Electron desktop shell in daguahub/apps/desktop.
# The shell handles: instance arbitration -> start/reuse Hub(8765) -> health
# check -> open window -> stay in tray -> stop the Hub it started on exit.
# Fall back to the original Chrome --app route when:
#   * electron.exe cannot be found under node_modules
#   * DAGUA_NO_ELECTRON=1
#   * build output is missing (apps/server/dist, apps/web/dist)
# NOTE: this file must stay pure ASCII. PowerShell 5.1 reads a BOM-less script
# as ANSI, so non-ASCII comments would be garbled and can break parsing.
# ---------------------------------------------------------------------------
$desktopRoot = Join-Path $PSScriptRoot "daguahub\apps\desktop"
$serverDist = Join-Path $PSScriptRoot "daguahub\apps\server\dist\index.js"
$webDist = Join-Path $PSScriptRoot "daguahub\apps\web\dist\index.html"
$electronExe = $null
if ($env:DAGUA_NO_ELECTRON -ne "1" -and (Test-Path $desktopRoot) -and (Test-Path $serverDist) -and (Test-Path $webDist)) {
    # Only glob .pnpm\electron@* (one level). -Recurse over the whole .pnpm store
    # takes tens of seconds and makes a double-click look like "nothing happened".
    $pnpmStore = Join-Path $PSScriptRoot "daguahub\node_modules\.pnpm"
    if (Test-Path $pnpmStore) {
        $electronExe = Get-ChildItem -Path (Join-Path $pnpmStore "electron@*") -Directory -ErrorAction SilentlyContinue |
            ForEach-Object { Join-Path $_.FullName "node_modules\electron\dist\electron.exe" } |
            Where-Object { Test-Path $_ } |
            Sort-Object |
            Select-Object -Last 1
    }
}
if ($electronExe) {
    # Start-Process blocks forever on electron.exe under PowerShell 5.1, so use
    # the .NET API directly. DSH injects ELECTRON_RUN_AS_NODE=1, which would make
    # electron behave like plain node and crash the main process - drop it.
    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = $electronExe
    $psi.Arguments = '"' + $desktopRoot + '" --no-sandbox'
    $psi.WorkingDirectory = $desktopRoot
    $psi.UseShellExecute = $false
    $psi.EnvironmentVariables.Remove("ELECTRON_RUN_AS_NODE") | Out-Null
    [System.Diagnostics.Process]::Start($psi) | Out-Null
    return
}

# Start the single-port production app: Hub + ComfyUI, no Vite.
$launcher = Join-Path $PSScriptRoot "start-daguahub-app.ps1"
& $launcher

$url = "http://127.0.0.1:8765"

# Start the interactive desktop helper. It is launched by this shortcut so it
# can open Explorer windows on the user's desktop, even though the Hub itself
# runs in a hidden background process.
$helperPort = 8766
$helper = Join-Path $PSScriptRoot "desktop-helper.ps1"
if ((Test-Path $helper) -and -not (Get-NetTCPConnection -LocalPort $helperPort -State Listen -ErrorAction SilentlyContinue)) {
    Start-Process -FilePath "powershell.exe" -ArgumentList @(
        "-NoProfile",
        "-ExecutionPolicy",
        "Bypass",
        "-WindowStyle",
        "Hidden",
        "-File",
        "`"$helper`""
    ) -WindowStyle Hidden
}
$chromeCandidates = @(
    (Join-Path $env:ProgramFiles "Google\Chrome\Application\chrome.exe"),
    (Join-Path ${env:ProgramFiles(x86)} "Google\Chrome\Application\chrome.exe"),
    (Join-Path $env:LOCALAPPDATA "Google\Chrome\Application\chrome.exe")
)
$chrome = $chromeCandidates | Where-Object { Test-Path $_ } | Select-Object -First 1

if ($chrome) {
    # Dedicated Chrome profile: no IDM extension, no personal extensions.
    $profile = Join-Path $PSScriptRoot "daguahub\.chrome-app-profile"
    New-Item -ItemType Directory -Force -Path $profile | Out-Null

    $existing = $null
    $chromeProcesses = Get-CimInstance Win32_Process -Filter "Name='chrome.exe'" -ErrorAction SilentlyContinue |
        Where-Object { $_.CommandLine -and $_.CommandLine -match [regex]::Escape($profile) }
    foreach ($item in $chromeProcesses) {
        $candidate = Get-Process -Id $item.ProcessId -ErrorAction SilentlyContinue
        if ($candidate -and $candidate.MainWindowHandle -ne [IntPtr]::Zero) {
            $existing = $candidate
            break
        }
    }

    if ($existing) {
        try {
            Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class DaguaWindow {
    [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
}
"@
            $handle = $existing.MainWindowHandle
            if ($handle -ne [IntPtr]::Zero) {
                [DaguaWindow]::ShowWindow($handle, 9) | Out-Null
                [DaguaWindow]::SetForegroundWindow($handle) | Out-Null
            }
        } catch {
            $existing = $null
        }
    }

    if (-not $existing) {
        # App mode with a clean profile; --disable-extensions blocks IDM's browser plugin.
        Start-Process -FilePath $chrome -ArgumentList @(
            "--user-data-dir=$profile",
            "--disable-extensions",
            "--no-first-run",
            "--no-default-browser-check",
            "--app=$url",
            "--window-size=1600,1000",
            "--disable-features=Translate,AutofillServerCommunication"
        )
    }
} else {
    Start-Process $url
}
