# SealClick - one-time installer
#  1. downloads the extensions to %LOCALAPPDATA%\AutoKeyPresser\extension and \refine
#  2. creates a scheduled task that checks GitHub for updates every hour
#  3. opens Edge's extensions page so you can "Load unpacked" that folder once

$ErrorActionPreference = 'Stop'
$Repo   = 'jiatanasak-collab/auto-key-presser'
$Branch = 'main'
$Root   = Join-Path $env:LOCALAPPDATA 'AutoKeyPresser'
$Dest   = Join-Path $Root 'extension'
$Refine = Join-Path $Root 'refine'
$Task   = 'AutoKeyPresser Updater'
$Base   = "https://raw.githubusercontent.com/$Repo/$Branch/updater"

[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

Write-Host ''
Write-Host '=== SealClick + Auto Refine installer ===' -ForegroundColor Cyan

New-Item -ItemType Directory -Force -Path $Root | Out-Null
foreach ($f in 'update.ps1', 'run-hidden.vbs') {
  Invoke-WebRequest -UseBasicParsing "$Base/$f`?t=$([DateTime]::UtcNow.Ticks)" -OutFile (Join-Path $Root $f)
}

Write-Host '[1/3] Downloading the extensions...'
& (Join-Path $Root 'update.ps1') -Force
foreach ($d in $Dest, $Refine) {
  $mf = Join-Path $d 'manifest.json'
  if (Test-Path $mf) {
    $m = Get-Content $mf -Raw -Encoding UTF8 | ConvertFrom-Json
    Write-Host "      OK  $($m.name) v$($m.version)  ->  $d" -ForegroundColor Green
  }
}

Write-Host '[2/3] Creating hourly auto-update task...'
$vbs = Join-Path $Root 'run-hidden.vbs'
if (Test-Path "$env:WINDIR\System32\wscript.exe") {
  $action = New-ScheduledTaskAction -Execute 'wscript.exe' -Argument "`"$vbs`""
} else {
  $action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$(Join-Path $Root 'update.ps1')`""
}
$trigger  = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(2) -RepetitionInterval (New-TimeSpan -Hours 1)
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
            -ExecutionTimeLimit (New-TimeSpan -Minutes 10) -MultipleInstances IgnoreNew
try {
  Register-ScheduledTask -TaskName $Task -Action $action -Trigger $trigger -Settings $settings `
    -Description 'Checks GitHub every hour for a new version of the SealClick and Auto Refine Edge extensions.' -Force | Out-Null
  Write-Host '      OK  (checks every hour, also after the PC wakes up)' -ForegroundColor Green
} catch {
  Write-Host "      Could not create the task: $($_.Exception.Message)" -ForegroundColor Yellow
  Write-Host '      Auto-update will not run. Try running install.bat again (right-click > Run as administrator).' -ForegroundColor Yellow
}

Write-Host '[3/3] Last step, only once per extension:'
Set-Clipboard -Value $Refine
Write-Host '      In Edge (edge://extensions):' -ForegroundColor Cyan
Write-Host '        - Turn on "Developer mode"'
Write-Host '        - Click "Load unpacked" and pick each folder that is not loaded yet:'
Write-Host "          SealClick        : $Dest" -ForegroundColor White
Write-Host "          Auto Refine      : $Refine   (path already copied, paste with Ctrl+V)" -ForegroundColor White
Write-Host '        - Skip a folder if that extension already shows "Loaded from" this path'
Start-Process explorer.exe $Root
try { Start-Process 'msedge.exe' 'edge://extensions' } catch {}
Write-Host ''
Write-Host 'Done. From now on the extension updates itself.' -ForegroundColor Green
