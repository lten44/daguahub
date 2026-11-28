param([Parameter(Mandatory = $true)][string]$Folder)
$ErrorActionPreference = 'Stop'
trap { [Console]::Error.WriteLine($_.ScriptStackTrace); throw $_ }
$expected = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot 'daguahub\data\library')).TrimEnd('\')
$target = (Get-Item -LiteralPath $Folder -ErrorAction Stop).FullName.TrimEnd('\')
if (-not [IO.Directory]::Exists($target) -or -not $target.Equals($expected, [StringComparison]::OrdinalIgnoreCase)) {
    throw 'Only the local asset library folder may be opened.'
}

$shell = New-Object -ComObject Shell.Application
$script:lastInspectionError = ''
function Find-LibraryWindow {
    try { $windows = @($shell.Windows()) }
    catch { $script:lastInspectionError = $_.Exception.Message; return $null }
    foreach ($window in $windows) {
        try {
            if ([IO.Path]::GetFileName([string]$window.FullName) -ine 'explorer.exe') { continue }
            $location = [string]$window.Document.Folder.Self.Path
            if ($location.TrimEnd('\').Equals($target, [StringComparison]::OrdinalIgnoreCase)) { return $window }
        } catch { $script:lastInspectionError = $_.Exception.Message }
    }
    return $null
}
function Wait-LibraryWindow {
    $until = [DateTime]::UtcNow.AddSeconds(4)
    do {
        $window = Find-LibraryWindow
        if ($window) { return $window }
        Start-Sleep -Milliseconds 150
    } while ([DateTime]::UtcNow -lt $until)
    return $null
}
$window = Find-LibraryWindow
if (-not $window) {
    # Ask the interactive Windows shell, rather than treating process spawn as success.
    try { $shell.Open($target) }
    catch { $script:lastInspectionError = $_.Exception.Message }
    $window = Wait-LibraryWindow
}
if (-not $window) {
    # A new visible Explorer window is explicitly requested by the user's button.
    Start-Process -FilePath (Join-Path $env:WINDIR 'explorer.exe') -ArgumentList ('/n,"' + $target + '"') -WindowStyle Normal
    $window = Wait-LibraryWindow
}
if (-not $window) { throw ('Explorer did not confirm the asset library window. ' + $script:lastInspectionError) }
$handle = [IntPtr][long]$window.HWND
$foreground = $false
try {
    $window.Visible = $true
    $activation = New-Object -ComObject WScript.Shell
    $foreground = $activation.AppActivate([string]$window.LocationName)
} catch { [Console]::Error.WriteLine('Explorer is open but could not be brought to the foreground: ' + $_.Exception.Message) }
@{ ok = $true; opened = $true; verified = $true; foreground = [bool]$foreground; path = $target; window = [long]$handle } | ConvertTo-Json -Compress
