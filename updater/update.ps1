# Auto Key Presser - updater
# Downloads the newest extension from GitHub into %LOCALAPPDATA%\AutoKeyPresser\extension
# when the version on GitHub differs from the one on this computer.
# The extension notices the new files and reloads itself.
param([switch]$Force)

$ErrorActionPreference = 'Stop'
$Repo   = 'jiatanasak-collab/auto-key-presser'
$Branch = 'main'
$Root   = Join-Path $env:LOCALAPPDATA 'AutoKeyPresser'
$Dest   = Join-Path $Root 'extension'
$Log    = Join-Path $Root 'update.log'

function Write-Log($msg) {
  New-Item -ItemType Directory -Force -Path $Root | Out-Null
  "$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')  $msg" | Add-Content -Path $Log -Encoding UTF8
  # keep the log small
  $lines = Get-Content $Log -Encoding UTF8
  if ($lines.Count -gt 300) { $lines | Select-Object -Last 200 | Set-Content $Log -Encoding UTF8 }
}

[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

$tmp = $null
try {
  $stamp  = [DateTime]::UtcNow.Ticks
  $raw    = (Invoke-WebRequest -UseBasicParsing "https://raw.githubusercontent.com/$Repo/$Branch/extension/manifest.json?t=$stamp").Content
  $remote = ($raw | ConvertFrom-Json).version

  $localFile = Join-Path $Dest 'manifest.json'
  $local = $null
  if (Test-Path $localFile) {
    $local = (Get-Content $localFile -Raw -Encoding UTF8 | ConvertFrom-Json).version
  }

  if (-not $Force -and $local -eq $remote) {
    Write-Log "up to date (v$local)"
    return
  }

  $tmp = Join-Path $env:TEMP ('akp-' + [guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Path $tmp | Out-Null
  $zip = Join-Path $tmp 'src.zip'
  Invoke-WebRequest -UseBasicParsing "https://codeload.github.com/$Repo/zip/refs/heads/$Branch" -OutFile $zip
  Expand-Archive -Path $zip -DestinationPath $tmp -Force

  $src    = Get-ChildItem $tmp -Directory | Select-Object -First 1
  $srcExt = Join-Path $src.FullName 'extension'
  if (-not (Test-Path (Join-Path $srcExt 'manifest.json'))) { throw 'download has no extension\manifest.json' }

  New-Item -ItemType Directory -Force -Path $Dest | Out-Null
  # copy everything except manifest.json first, then manifest.json last,
  # so the extension only sees the new version once all other files are in place
  robocopy $srcExt $Dest /MIR /XF manifest.json /R:2 /W:1 /NFL /NDL /NJH /NJS /NP | Out-Null
  if ($LASTEXITCODE -ge 8) { throw "robocopy failed (code $LASTEXITCODE)" }
  Copy-Item (Join-Path $srcExt 'manifest.json') $localFile -Force

  # keep the updater itself up to date
  foreach ($f in 'update.ps1', 'run-hidden.vbs') {
    $p = Join-Path $src.FullName "updater\$f"
    if (Test-Path $p) { Copy-Item $p (Join-Path $Root $f) -Force }
  }

  Write-Log "updated v$local -> v$remote"
} catch {
  Write-Log "error: $($_.Exception.Message)"
  if ($Force) { throw }
} finally {
  if ($tmp -and (Test-Path $tmp)) { Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue }
}
