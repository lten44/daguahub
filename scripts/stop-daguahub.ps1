$ErrorActionPreference = "SilentlyContinue"

$root = $PSScriptRoot
if (-not $root) { $root = Split-Path -Parent $MyInvocation.MyCommand.Path }
$ports = 8765, 5173, 8188, 8766

function Test-ProjectProcess($process) {
    if (-not $process) { return $false }
    $prefix = [System.IO.Path]::GetFullPath($root).TrimEnd('\') + '\'
    $executable = [string]$process.ExecutablePath
    $command = ([string]$process.CommandLine).Replace('/', '\')
    # An interpreter in this folder can also launch another project's code.
    # Inspect its arguments, excluding the executable token itself.
    $arguments = [regex]::Replace($command, '^\s*(?:"[^"]*"|\S+)\s*', '')
    if ([System.IO.Path]::GetFileName($executable) -match '^(node|pythonw?|cmd|powershell|pwsh)\.exe$') {
        return $arguments.IndexOf($prefix, [System.StringComparison]::OrdinalIgnoreCase) -ge 0
    }
    return $executable.StartsWith($prefix, [System.StringComparison]::OrdinalIgnoreCase)
}

# Ask ComfyUI to unload models / free VRAM before terminating it.
$comfyConnection = Get-NetTCPConnection -LocalPort 8188 -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
if ($comfyConnection -and (Test-ProjectProcess (Get-CimInstance Win32_Process -Filter "ProcessId=$($comfyConnection.OwningProcess)"))) {
    try {
        Invoke-RestMethod -Uri "http://127.0.0.1:8188/free" -Method Post `
            -ContentType "application/json" `
            -Body '{"unload_models":true,"free_memory":true}' `
            -TimeoutSec 3 | Out-Null
    } catch { Write-Warning "ComfyUI did not confirm model unloading; continuing to stop this project's processes." }
}

function Get-ProcessTree([int]$rootPid) {
    $all = Get-CimInstance Win32_Process
    $result = New-Object System.Collections.Generic.List[int]
    $queue = New-Object System.Collections.Generic.Queue[int]
    $queue.Enqueue($rootPid)
    while ($queue.Count -gt 0) {
        $current = $queue.Dequeue()
        if ($result.Contains($current)) { continue }
        $result.Add($current)
        foreach ($child in $all | Where-Object { $_.ParentProcessId -eq $current }) {
            $queue.Enqueue([int]$child.ProcessId)
        }
    }
    return $result
}

$targets = New-Object System.Collections.Generic.HashSet[int]

# 1. Processes that own the app ports.
foreach ($port in $ports) {
    foreach ($connection in @(Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue)) {
        $owner = Get-CimInstance Win32_Process -Filter "ProcessId=$($connection.OwningProcess)"
        if (-not (Test-ProjectProcess $owner)) {
            Write-Warning "Port $port belongs to another application; leaving it running."
            continue
        }
        foreach ($procId in (Get-ProcessTree ([int]$connection.OwningProcess))) {
            [void]$targets.Add($procId)
        }
    }
}

# 2. ComfyUI python and launcher processes.
Get-CimInstance Win32_Process |
    Where-Object {
        (Test-ProjectProcess $_) -and (
            ($_.Name -match "python" -and $_.CommandLine -match "ComfyUI[\\/]main\.py") -or
            ($_.Name -eq "cmd.exe" -and $_.CommandLine -match "run_nvidia_gpu.*\.bat"))
    } |
    ForEach-Object { [void]$targets.Add([int]$_.ProcessId) }

# 3. Daguahub Node dev processes and project Cloudflare tunnel.
Get-CimInstance Win32_Process |
    Where-Object {
        (Test-ProjectProcess $_) -and (
            ($_.Name -eq "node.exe" -and $_.CommandLine -match "daguahub|@daguahub") -or
            ($_.Name -eq "cloudflared.exe" -and $_.CommandLine -match "Daguahub[\\/]tools"))
    } |
    ForEach-Object { [void]$targets.Add([int]$_.ProcessId) }

# Kill children before parents.
foreach ($procId in @($targets)) {
    if (Get-Process -Id $procId -ErrorAction SilentlyContinue) {
        Stop-Process -Id $procId -Force -ErrorAction SilentlyContinue
    }
}

Start-Sleep -Milliseconds 500
Write-Output "Daguahub background processes stopped."
