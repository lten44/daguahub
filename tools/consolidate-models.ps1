$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$canonical = Join-Path $root "models\ComfyUI"
$comfyModels = Join-Path $root "ComfyUI_windows_portable\ComfyUI\models"
$mossModels = Join-Path $root "models\Moss-SFT-16\models"
$nbRoot = Get-ChildItem -LiteralPath (Join-Path $root "apps\NBLauncher") -Directory -Recurse -ErrorAction SilentlyContinue |
  Where-Object { $_.Name -eq "models" } |
  Select-Object -First 1
$nbModels = if ($nbRoot) { $nbRoot.FullName } else { $null }

$script:moved = 0
$script:merged = 0
$script:variants = 0

function Ensure-Dir([string]$Path) {
  if (-not (Test-Path -LiteralPath $Path)) {
    New-Item -ItemType Directory -Force -Path $Path | Out-Null
  }
}

function Move-UniqueFile([string]$Source, [string]$Target) {
  if (-not (Test-Path -LiteralPath $Target)) {
    Move-Item -LiteralPath $Source -Destination $Target
    $script:moved++
    return
  }
  $s = Get-Item -LiteralPath $Source -Force
  $t = Get-Item -LiteralPath $Target -Force
  if ($s.Length -eq $t.Length) {
    $links = & fsutil hardlink list $Source 2>$null
    $targetRel = $Target.Substring(2)
    if ($links -match [regex]::Escape($targetRel)) {
      Remove-Item -LiteralPath $Source -Force
      $script:merged++
      return
    }
    $hs = (Get-FileHash -LiteralPath $Source -Algorithm SHA256).Hash
    $ht = (Get-FileHash -LiteralPath $Target -Algorithm SHA256).Hash
    if ($hs -eq $ht) {
      Remove-Item -LiteralPath $Source -Force
      $script:merged++
      return
    }
  }
  $dir = Split-Path -Parent $Target
  $name = [IO.Path]::GetFileNameWithoutExtension($Target)
  $ext = [IO.Path]::GetExtension($Target)
  $n = 2
  do {
    $candidate = Join-Path $dir ("{0}.variant{1}{2}" -f $name, $n, $ext)
    $n++
  } while (Test-Path -LiteralPath $candidate)
  Move-Item -LiteralPath $Source -Destination $candidate
  $script:variants++
}

function Merge-ModelDir([string]$Source, [string]$Target) {
  Ensure-Dir $Target
  foreach ($item in Get-ChildItem -LiteralPath $Source -Force) {
    $next = Join-Path $Target $item.Name
    if ($item.PSIsContainer) {
      if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) {
        # Do not follow or move junctions here.
        continue
      }
      if (Test-Path -LiteralPath $next) {
        Merge-ModelDir $item.FullName $next
        if (-not (Get-ChildItem -LiteralPath $item.FullName -Force -ErrorAction SilentlyContinue)) {
          Remove-Item -LiteralPath $item.FullName -Force
        }
      } else {
        Move-Item -LiteralPath $item.FullName -Destination $next
        $script:moved++
      }
    } else {
      Move-UniqueFile $item.FullName $next
    }
  }
}

function Set-ModelJunction([string]$Link, [string]$Target) {
  if (Test-Path -LiteralPath $Link) {
    $item = Get-Item -LiteralPath $Link -Force
    if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { return }
    $remaining = @(Get-ChildItem -LiteralPath $Link -Force -ErrorAction SilentlyContinue)
    if ($remaining.Count -gt 0) {
      throw "Refusing to replace non-empty model directory: $Link"
    }
    Remove-Item -LiteralPath $Link -Force
  }
  New-Item -ItemType Junction -Path $Link -Target $Target | Out-Null
}

Ensure-Dir (Join-Path $root "models")

if (-not (Test-Path -LiteralPath $canonical)) {
  if (-not (Test-Path -LiteralPath $comfyModels)) { throw "ComfyUI models directory not found" }
  Move-Item -LiteralPath $comfyModels -Destination $canonical
  Write-Host "Moved ComfyUI model tree -> $canonical"
} else {
  Write-Host "Canonical model tree already exists: $canonical"
  if (Test-Path -LiteralPath $comfyModels) {
    $ci = Get-Item -LiteralPath $comfyModels -Force
    if (-not ($ci.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
      Merge-ModelDir $comfyModels $canonical
    }
  }
}

# ComfyUI reads the canonical tree through --models-directory; do not create
# an absolute junction here, so the folder stays portable.
Ensure-Dir $comfyModels
Write-Host "ComfyUI models directory kept empty; launcher uses $canonical"

if (Test-Path -LiteralPath $mossModels) {
  $mi = Get-Item -LiteralPath $mossModels -Force
  if (-not ($mi.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
    Merge-ModelDir $mossModels $canonical
  }
  Set-ModelJunction $mossModels $canonical
  Write-Host "MOSS models -> $canonical"
}

if ($nbModels) {
  $ni = Get-Item -LiteralPath $nbModels -Force
  if (-not ($ni.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
    Merge-ModelDir $nbModels $canonical
  }
  Set-ModelJunction $nbModels $canonical
  Write-Host "NB models -> $canonical"
}

$summary = [pscustomobject]@{
  Canonical = $canonical
  Moved = $script:moved
  Deduped = $script:merged
  Variants = $script:variants
}
$summary | Format-List
