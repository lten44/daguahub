$ErrorActionPreference = 'Stop'
# Windows shell operations stay in this launcher-owned PowerShell process.
$port = 8766
$expected = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot 'daguahub\data\library')).TrimEnd('\')
$logPath = Join-Path $PSScriptRoot 'daguahub\data\desktop-helper.log'
function Write-HelperLog([string]$Message) {
    try { Add-Content -LiteralPath $logPath -Value ('[' + [DateTime]::UtcNow.ToString('o') + '] ' + $Message) -Encoding UTF8 }
    catch { [Console]::Error.WriteLine('Desktop helper log failed: ' + $_.Exception.Message) }
}
function Send-HelperResponse($Stream, [int]$Status, $Payload) {
    $bytes = [Text.Encoding]::UTF8.GetBytes(($Payload | ConvertTo-Json -Compress -Depth 8))
    $reason = @{200='OK';400='Bad Request';403='Forbidden';404='Not Found';503='Service Unavailable'}[$Status]
    $header = [Text.Encoding]::ASCII.GetBytes("HTTP/1.1 $Status $reason`r`nContent-Type: application/json; charset=utf-8`r`nContent-Length: $($bytes.Length)`r`nConnection: close`r`n`r`n")
    $Stream.Write($header, 0, $header.Length)
    $Stream.Write($bytes, 0, $bytes.Length)
    $Stream.Flush()
}
$listener = New-Object Net.Sockets.TcpListener([Net.IPAddress]::Loopback, $port)
try {
    $listener.Start()
    Write-HelperLog 'listening on 8766; PowerShell desktop helper revision 3'
    while ($true) {
        $client = $listener.AcceptTcpClient()
        $stream = $client.GetStream()
        $stream.ReadTimeout = 5000
        try {
            $headerBytes = New-Object 'System.Collections.Generic.List[byte]'
            do {
                $next = $stream.ReadByte()
                if ($next -lt 0 -or $headerBytes.Count -ge 16384) { throw 'Invalid request headers' }
                $headerBytes.Add([byte]$next)
                $count = $headerBytes.Count
            } while ($count -lt 4 -or $headerBytes[$count-4] -ne 13 -or $headerBytes[$count-3] -ne 10 -or $headerBytes[$count-2] -ne 13 -or $headerBytes[$count-1] -ne 10)
            $lines = [Text.Encoding]::ASCII.GetString($headerBytes.ToArray()).Split(@("`r`n"), [StringSplitOptions]::None)
            $request = $lines[0].Split(' ')
            if ($request.Count -ne 3) { throw 'Invalid request line' }
            $headers = @{}
            foreach ($line in $lines | Select-Object -Skip 1) {
                if (-not $line) { continue }
                $colon = $line.IndexOf(':')
                if ($colon -lt 1) { throw 'Invalid header' }
                $key = $line.Substring(0, $colon).Trim().ToLowerInvariant()
                if ($headers.ContainsKey($key)) { throw 'Duplicate header' }
                $headers[$key] = $line.Substring($colon+1).Trim()
            }
            $length = 0
            if ($headers.ContainsKey('transfer-encoding') -or ($headers.ContainsKey('content-length') -and -not [int]::TryParse([string]$headers['content-length'], [ref]$length)) -or $length -lt 0 -or $length -gt 65536) { throw 'Invalid body length' }
            $body = New-Object byte[] $length
            $offset = 0
            while ($offset -lt $length) {
                $read = $stream.Read($body, $offset, $length-$offset)
                if ($read -eq 0) { throw 'Incomplete body' }
                $offset += $read
            }
            if ($request[0] -eq 'GET' -and $request[1] -eq '/ping') {
                Send-HelperResponse $stream 200 @{ok=$true; revision=3}; continue
            }
            if ($headers['host'] -ne '127.0.0.1:8766' -or $headers.ContainsKey('origin') -or $headers.ContainsKey('sec-fetch-site') -or $headers['x-daguahub-desktop'] -ne '1') {
                Send-HelperResponse $stream 403 @{ok=$false; error='Only the local Hub may open the asset folder'}; continue
            }
            if ($request[0] -ne 'POST' -or $request[1] -ne '/open') {
                Send-HelperResponse $stream 404 @{ok=$false; error='Not found'}; continue
            }
            $payload = [Text.Encoding]::UTF8.GetString($body) | ConvertFrom-Json
            $folder = Get-Item -LiteralPath ([string]$payload.path) -ErrorAction SilentlyContinue
            if (-not $folder -or -not $folder.PSIsContainer -or ($folder.Attributes -band [IO.FileAttributes]::ReparsePoint) -or -not $folder.FullName.TrimEnd('\').Equals($expected, [StringComparison]::OrdinalIgnoreCase)) {
                Send-HelperResponse $stream 403 @{ok=$false; error='Only the asset library folder can be opened'}; continue
            }
            try {
                $result = (& (Join-Path $PSScriptRoot 'desktop-open-folder.ps1') -Folder $expected) | ConvertFrom-Json
                if ($result.ok -ne $true -or $result.verified -ne $true -or $result.opened -ne $true) { throw 'Explorer confirmation missing' }
                Write-HelperLog ('verified Explorer window: ' + $expected + '; window=' + $result.window)
                Send-HelperResponse $stream 200 $result
            } catch {
                Write-HelperLog ('Explorer open failed: ' + $_.Exception.Message)
                Send-HelperResponse $stream 503 @{ok=$false; opened=$false; error='Unable to confirm the asset folder window'}
            }
        } catch {
            Write-HelperLog ('Request failed: ' + $_.Exception.Message)
            try { Send-HelperResponse $stream 400 @{ok=$false; error='Invalid request'} }
            catch { Write-HelperLog ('Response failed: ' + $_.Exception.Message) }
        } finally { $stream.Dispose(); $client.Dispose() }
    }
} finally { $listener.Stop() }
