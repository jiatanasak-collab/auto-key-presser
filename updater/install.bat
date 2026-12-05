@echo off
title Auto Key Presser installer
powershell -NoProfile -ExecutionPolicy Bypass -Command "$ErrorActionPreference='Stop'; [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12; $f = Join-Path $env:TEMP 'akp-install.ps1'; Invoke-WebRequest -UseBasicParsing ('https://raw.githubusercontent.com/jiatanasak-collab/auto-key-presser/main/updater/install.ps1?t=' + [DateTime]::UtcNow.Ticks) -OutFile $f; & $f"
echo.
pause
