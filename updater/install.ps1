# Auto Key Presser - one-time installer
#  1. downloads the extension to %LOCALAPPDATA%\AutoKeyPresser\extension
#  2. creates a scheduled task that checks GitHub for updates every hour
#  3. opens Edge's extensions page so you can "Load unpacked" that folder once

$ErrorActionPreference = 'Stop'
$Repo   = 'jiatanasak-collab/auto-key-presser'
$Branch = 'main'
$Root   = Join-Path $env:LOCALAPPDATA 'AutoKeyPresser'
$Dest   = Join-Path $Root 'extension'
$Task   = 'AutoKeyPresser Updater'
$Base   = "https://raw.githubusercontent.com/$Repo/$Branch/updater"

[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

Write-Host ''
Write-Host '=== Auto Key Presser installer ===' -ForegroundColor Cyan

New-Item -ItemType Directory -Force -Path $Root | Out-Null
foreach ($f in 'update.ps1', 'run-hidden.vbs') {
  Invoke-WebRequest -UseBasicParsing "$Base/$f`?t=$([DateTime]::UtcNow.Ticks)" -OutFile (Join-Path $Root $f)
}

Write-Host '[1/3] Downloading the extension...'
& (Join-Path $Root 'update.ps1') -Force
$ver = (Get-Content (Join-Path $Dest 'manifest.json') -Raw -Encoding UTF8 | ConvertFrom-Json).version
Write-Host "      OK  v$ver  ->  $Dest" -ForegroundColor Green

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
    -Description 'Checks GitHub every hour for a new version of the Auto Key Presser Edge extension.' -Force | Out-Null
  Write-Host '      OK  (checks every hour, also after the PC wakes up)' -ForegroundColor Green
} catch {
  Write-Host "      Could not create the task: $($_.Exception.Message)" -ForegroundColor Yellow
  Write-Host '      Auto-update will not run. Try running install.bat again (right-click > Run as administrator).' -ForegroundColor Yellow
}

Write-Host '[3/3] Last step, only once:'
Set-Clipboard -Value $Dest
Write-Host '      In Edge (edge://extensions):' -ForegroundColor Cyan
Write-Host '        - Remove the old "Auto Key Presser" if you have one'
Write-Host '        - Turn on "Developer mode"'
Write-Host '        - Click "Load unpacked", paste this folder path (already copied):'
Write-Host "          $Dest" -ForegroundColor White
Start-Process explorer.exe $Dest
try { Start-Process 'msedge.exe' 'edge://extensions' } catch {}
Write-Host ''
Write-Host 'Done. From now on the extension updates itself.' -ForegroundColor Green
