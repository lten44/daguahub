param([int]$Port = 7861)
$ErrorActionPreference = 'Stop'
$conn = Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $conn) { Write-Host "Breeze TTS not listening on $Port"; exit 0 }
$p = Get-Process -Id $conn.OwningProcess -ErrorAction SilentlyContinue
if ($p) {
  Stop-Process -Id $p.Id -Force
  Write-Host "stopped pid=$($p.Id) port=$Port"
} else {
  Write-Host "no process for port $Port"
}
