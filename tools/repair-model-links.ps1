$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$canonical = Join-Path $root "models\ComfyUI"

if (-not (Test-Path -LiteralPath $canonical)) {
    throw "Canonical model root not found: $canonical"
}

function Link-Models([string]$Link) {
    if (-not (Test-Path -LiteralPath $Link)) { return }
    $item = Get-Item -LiteralPath $Link -Force
    if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) {
        cmd.exe /c rmdir "$Link" | Out-Null
    } else {
        $count = @(Get-ChildItem -LiteralPath $Link -Force -ErrorAction SilentlyContinue).Count
        if ($count -gt 0) {
            Write-Host "skip non-empty directory: $Link"
            return
        }
        Remove-Item -LiteralPath $Link -Force
    }
    New-Item -ItemType Junction -Path $Link -Target $canonical | Out-Null
    Write-Host "linked: $Link -> $canonical"
}

$moss = Join-Path $root "models\Moss-SFT-16\models"
if (Test-Path -LiteralPath $moss) { Link-Models $moss }

Write-Host "Done. ComfyUI uses --models-directory ..\models\ComfyUI."
