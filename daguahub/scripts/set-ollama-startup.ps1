# 为 DAGUA 工作台设置/取消「Ollama 开机自启（常驻后台）」
# 用法：
#   设置：powershell -ExecutionPolicy Bypass -File .\set-ollama-startup.ps1
#   取消：powershell -ExecutionPolicy Bypass -File .\set-ollama-startup.ps1 -Remove
param([switch]$Remove)

$ErrorActionPreference = "Stop"
$startup = [Environment]::GetFolderPath("Startup")
$cmd = Join-Path $startup "DAGUA-Ollama.cmd"

if ($Remove) {
  if (Test-Path $cmd) { Remove-Item $cmd -Force }
  Write-Host "已取消 Ollama 开机自启。" -ForegroundColor Yellow
  return
}

$exe = (Get-Command ollama -ErrorAction SilentlyContinue).Source
if (-not $exe) { $exe = "$env:LOCALAPPDATA\Programs\Ollama\ollama.exe" }
if (-not (Test-Path $exe)) { throw "未找到 ollama.exe，请先安装 Ollama。" }

$lines = @(
  "@echo off",
  "set OLLAMA_MODELS=E:\Daguahub\models\ollama",
  "start `"`" /min `"$exe`" serve"
)
Set-Content -Path $cmd -Value ($lines -join "`r`n") -Encoding ASCII
Write-Host "已设置 Ollama 开机自启（登录后最小化后台运行）。" -ForegroundColor Green
Write-Host "启动项：$cmd"
Write-Host "提示：模型空闲 5 分钟会自动卸载释放显存，服务本身常驻占用很小。"
