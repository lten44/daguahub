# 将 DAGUA 的文字处理（扩写/分镜 AI）切到本地未审查模型（Ollama），或回退到云端 DeepSeek。
# 用法：
#   安装并切换（默认推荐模型）：  powershell -ExecutionPolicy Bypass -File .\setup-local-llm.ps1
#   指定其它模型：                ... -Model "dolphin3:8b"
#   只启动 ollama 不拉模型：      ... -StartOnly
#   回退到云端 DeepSeek：         ... -Revert
param(
  [string]$Model = "huihui_ai/qwen2.5-abliterate:7b",
  [switch]$StartOnly,
  [switch]$Revert
)
$ErrorActionPreference = "Stop"
$settingsPath = "E:\Daguahub\daguahub\data\rewrite-settings.json"

function Read-Settings {
  if (Test-Path $settingsPath) { return Get-Content $settingsPath -Raw | ConvertFrom-Json }
  return [pscustomobject]@{}
}
function Save-Settings($obj) { $obj | ConvertTo-Json -Depth 10 | Set-Content -Path $settingsPath -Encoding UTF8 }

if ($Revert) {
  $s = Read-Settings
  $s | Add-Member -NotePropertyName baseUrl -NotePropertyValue "https://api.deepseek.com/v1" -Force
  $s | Add-Member -NotePropertyName model  -NotePropertyValue "deepseek-flash" -Force
  $s | Add-Member -NotePropertyName proxy  -NotePropertyValue "http://127.0.0.1:7897" -Force
  Save-Settings $s
  Write-Host "已回退到云端 DeepSeek（baseUrl=https://api.deepseek.com/v1, model=deepseek-flash）。" -ForegroundColor Yellow
  return
}

# 1) 确保 ollama 服务在跑
$running = $false
try { Invoke-RestMethod http://127.0.0.1:11434/api/tags -TimeoutSec 2 | Out-Null; $running = $true } catch {}
if (-not $running) {
  Write-Host "启动 ollama serve ..." -ForegroundColor Cyan
  $exe = (Get-Command ollama -ErrorAction SilentlyContinue).Source
  if (-not $exe) { $exe = "$env:LOCALAPPDATA\Programs\Ollama\ollama.exe" }
  Start-Process -FilePath $exe -ArgumentList "serve" -WindowStyle Hidden | Out-Null
  for ($i=0; $i -lt 30; $i++) { Start-Sleep -Milliseconds 500; try { Invoke-RestMethod http://127.0.0.1:11434/api/tags -TimeoutSec 2 | Out-Null; $running=$true; break } catch {} }
}
if (-not $running) { throw "ollama 未能启动，请手动运行 `ollama serve` 后重试。" }
Write-Host "ollama 已就绪。" -ForegroundColor Green

if (-not $StartOnly) {
  Write-Host "拉取未审查模型：$Model （首次需下载数 GB，请耐心等待）..." -ForegroundColor Cyan
  & ollama pull $Model
  if ($LASTEXITCODE -ne 0) { throw "模型拉取失败。" }

  # 2) 写入本地模型配置（清空 proxy，apiKey 留空——本地不需要）
  $s = Read-Settings
  $s | Add-Member -NotePropertyName baseUrl -NotePropertyValue "http://127.0.0.1:11434/v1" -Force
  $s | Add-Member -NotePropertyName model  -NotePropertyValue $Model -Force
  $s | Add-Member -NotePropertyName apiKey -NotePropertyValue "" -Force
  $s | Add-Member -NotePropertyName proxy  -NotePropertyValue "" -Force
  Save-Settings $s
  Write-Host "已切换到本地模型：$Model（baseUrl=http://127.0.0.1:11434/v1，无需 API Key，不走代理）。" -ForegroundColor Green
  Write-Host "测一下：POST /api/storyboard/script mode=ai 或 扩写窗口里直接改写。" -ForegroundColor Gray
}
