# Auto Key Presser - updater
# Keeps every extension folder in this repo up to date on this computer:
#   repo folder  -> %LOCALAPPDATA%\AutoKeyPresser\<folder>
#   extension    -> SealClick (formerly Auto Key Presser)
#   refine       -> Auto Refine
# A folder is downloaded when its manifest version on GitHub differs from the local one.
# Each extension notices its new files and reloads itself.
param([switch]$Force)

$ErrorActionPreference = 'Stop'
$Repo     = 'jiatanasak-collab/auto-key-presser'
$Branch   = 'main'
$Root     = Join-Path $env:LOCALAPPDATA 'AutoKeyPresser'
$Log      = Join-Path $Root 'update.log'
$Packages = @('extension', 'refine')

function Write-Log($msg) {
  New-Item -ItemType Directory -Force -Path $Root | Out-Null
  "$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')  $msg" | Add-Content -Path $Log -Encoding UTF8
  $lines = Get-Content $Log -Encoding UTF8
  if ($lines.Count -gt 300) { $lines | Select-Object -Last 200 | Set-Content $Log -Encoding UTF8 }
}

function Get-LocalVersion($name) {
  $f = Join-Path (Join-Path $Root $name) 'manifest.json'
  if (Test-Path $f) { return (Get-Content $f -Raw -Encoding UTF8 | ConvertFrom-Json).version }
  return $null
}

[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

$tmp = $null
try {
  # which packages need an update?
  $todo = @()
  foreach ($name in $Packages) {
    $stamp = [DateTime]::UtcNow.Ticks
    $remote = $null
    try {
      $raw = (Invoke-WebRequest -UseBasicParsing "https://raw.githubusercontent.com/$Repo/$Branch/$name/manifest.json?t=$stamp").Content
      $remote = ($raw | ConvertFrom-Json).version
    } catch {
      Write-Log "skip $name (not on GitHub: $($_.Exception.Message))"
      continue
    }
    $local = Get-LocalVersion $name
    if ($Force -or $local -ne $remote) { $todo += [pscustomobject]@{ Name = $name; From = $local; To = $remote } }
    else { Write-Log "$name up to date (v$local)" }
  }
  if ($todo.Count -eq 0) { return }

  $tmp = Join-Path $env:TEMP ('akp-' + [guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Path $tmp | Out-Null
  $zip = Join-Path $tmp 'src.zip'
  Invoke-WebRequest -UseBasicParsing "https://codeload.github.com/$Repo/zip/refs/heads/$Branch" -OutFile $zip
  Expand-Archive -Path $zip -DestinationPath $tmp -Force
  $src = Get-ChildItem $tmp -Directory | Select-Object -First 1

  foreach ($p in $todo) {
    $srcDir = Join-Path $src.FullName $p.Name
    $dest   = Join-Path $Root $p.Name
    if (-not (Test-Path (Join-Path $srcDir 'manifest.json'))) { Write-Log "skip $($p.Name): no manifest in download"; continue }
    New-Item -ItemType Directory -Force -Path $dest | Out-Null
    # manifest.json last, so the extension only sees the new version once all files are in place
    robocopy $srcDir $dest /MIR /XF manifest.json /R:2 /W:1 /NFL /NDL /NJH /NJS /NP | Out-Null
    if ($LASTEXITCODE -ge 8) { throw "robocopy failed for $($p.Name) (code $LASTEXITCODE)" }
    Copy-Item (Join-Path $srcDir 'manifest.json') (Join-Path $dest 'manifest.json') -Force
    Write-Log "updated $($p.Name) v$($p.From) -> v$($p.To)"
  }

  # keep the updater itself up to date
  foreach ($f in 'update.ps1', 'run-hidden.vbs') {
    $u = Join-Path $src.FullName "updater\$f"
    if (Test-Path $u) { Copy-Item $u (Join-Path $Root $f) -Force }
  }
} catch {
  Write-Log "error: $($_.Exception.Message)"
  if ($Force) { throw }
} finally {
  if ($tmp -and (Test-Path $tmp)) { Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue }
}
