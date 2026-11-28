param(
  [string]$Model = 'E:\Daguahub\tools\models\breeze-tts-2',
  [int]$Port = 7861
)
$ErrorActionPreference = 'Stop'
$root = 'E:\Daguahub\tools\breeze-src\breeze-tts-main'
$py = 'E:\Daguahub\tools\breeze-venv\Scripts\python.exe'
$log = 'E:\Daguahub\tools\breeze-tts.out.log'
$err = 'E:\Daguahub\tools\breeze-tts.err.log'

if (Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction SilentlyContinue) {
  Write-Host "Breeze TTS already listening on $Port"
  exit 0
}
if (-not (Test-Path $py)) { throw "venv python not found: $py" }
if (-not (Test-Path (Join-Path $Model 'model.safetensors.index.json'))) { throw "model not found: $Model" }

$ttsArgs = @('server_dagua.py', $Model, '--host', '127.0.0.1', '--port', "$Port")
$p = Start-Process -FilePath $py -ArgumentList $ttsArgs -WorkingDirectory $root -WindowStyle Hidden `
  -RedirectStandardOutput $log -RedirectStandardError $err -PassThru
Write-Host "started pid=$($p.Id) port=$Port"
for ($i = 0; $i -lt 600; $i++) {
  Start-Sleep -Seconds 2
  try {
    $h = Invoke-RestMethod "http://127.0.0.1:$Port/health" -TimeoutSec 3
    if ($h.ok) { Write-Host ("ready " + ($h | ConvertTo-Json -Compress)); exit 0 }
  } catch { }
  if ($p.HasExited) { throw "Breeze TTS exited; see $err" }
}
throw "Breeze TTS did not become ready; see $log / $err"
