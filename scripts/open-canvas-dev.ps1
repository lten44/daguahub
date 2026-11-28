$ErrorActionPreference = "SilentlyContinue"

# Start Hub, Dagua canvas, ComfyUI and the named tunnel.
& (Join-Path $PSScriptRoot "start-daguahub.ps1")

$url = "http://127.0.0.1:5173"
for ($i = 0; $i -lt 40; $i++) {
    try {
        $probe = Invoke-WebRequest -Uri $url -UseBasicParsing -TimeoutSec 2
        if ($probe.StatusCode -eq 200) { break }
    } catch {
    }
    Start-Sleep -Milliseconds 500
}
$chrome = "C:\Program Files\Google\Chrome\Application\chrome.exe"

if (Test-Path $chrome) {
    # Reuse an existing Daguahub window instead of opening duplicates.
    $existing = Get-Process -Name chrome -ErrorAction SilentlyContinue |
        Where-Object { $_.MainWindowTitle -match "Dagua" }
    if (-not $existing) {
        # Open in Chrome app mode: no address bar or tab strip.
        Start-Process -FilePath $chrome -ArgumentList @(
            "--app=$url",
            "--window-size=1600,1000",
            "--disable-features=Translate,AutofillServerCommunication"
        )
    }
} else {
    Start-Process $url
}
