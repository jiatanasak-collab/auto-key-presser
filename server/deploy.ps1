# akp-vpn - create your own VPN server on Fly.io (run once on Windows)
# Usage (PowerShell):
#   Set-ExecutionPolicy Bypass -Scope Process -Force; irm https://raw.githubusercontent.com/jiatanasak-collab/auto-key-presser/main/server/deploy.ps1 | iex
# Region: set $env:AKP_REGION before running (default sin = Singapore; nrt = Tokyo, lax = Los Angeles, fra = Frankfurt)

# 'Continue': flyctl prints progress on stderr, which 'Stop' would turn into errors in PowerShell 5.1.
# Every step checks its own result instead.
$ErrorActionPreference = 'Continue'
$Repo   = 'jiatanasak-collab/auto-key-presser'
$Branch = 'main'
$Region = if ($env:AKP_REGION) { $env:AKP_REGION } else { 'sin' }
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

function Step($msg) { Write-Host ''; Write-Host "==> $msg" -ForegroundColor Cyan }

# 1. flyctl
$flyBin = Join-Path $env:USERPROFILE '.fly\bin'
if (-not (Get-Command flyctl -ErrorAction SilentlyContinue)) {
  if (-not (Test-Path (Join-Path $flyBin 'flyctl.exe'))) {
    Step 'Installing flyctl (Fly.io command line tool)'
    Invoke-RestMethod https://fly.io/install.ps1 -ErrorAction Stop | Invoke-Expression
  }
  $env:Path = "$flyBin;$env:Path"
  if (-not (Get-Command flyctl -ErrorAction SilentlyContinue)) { throw 'flyctl install failed' }
}

# 2. login
Step 'Signing in to Fly.io (a browser window may open)'
cmd /c "flyctl auth whoami >nul 2>&1"
if ($LASTEXITCODE -ne 0) {
  flyctl auth login
  if ($LASTEXITCODE -ne 0) { throw 'Fly.io login failed' }
}

# 3. source
$tmp = Join-Path $env:TEMP ('akp-vpn-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $tmp -ErrorAction Stop | Out-Null
try {
  Step 'Downloading server code'
  $zip = Join-Path $tmp 'src.zip'
  Invoke-WebRequest -UseBasicParsing "https://codeload.github.com/$Repo/zip/refs/heads/$Branch" -OutFile $zip -ErrorAction Stop
  Expand-Archive -Path $zip -DestinationPath $tmp -Force -ErrorAction Stop
  $src = Join-Path (Get-ChildItem $tmp -Directory | Select-Object -First 1).FullName 'server'

  # 4. app + secrets
  $suffix = -join ((48..57) + (97..122) | Get-Random -Count 6 | ForEach-Object { [char]$_ })
  $app  = "akp-vpn-$suffix"
  $user = 'akp'
  $bytes = New-Object byte[] 24
  [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
  $pass = ([Convert]::ToBase64String($bytes)) -replace '[+/=]', ''

  $toml = Join-Path $src 'fly.toml'
  (Get-Content $toml -Raw) -replace 'app = "akp-vpn"', "app = `"$app`"" -replace 'primary_region = "sin"', "primary_region = `"$Region`"" |
    Set-Content $toml -Encoding ASCII -ErrorAction Stop

  Step "Creating app $app (region $Region)"
  flyctl apps create $app
  if ($LASTEXITCODE -ne 0) { throw 'could not create the app (has a payment card been added at fly.io/dashboard?)' }
  flyctl secrets set "PROXY_USER=$user" "PROXY_PASS=$pass" --app $app --stage
  if ($LASTEXITCODE -ne 0) { throw 'could not set secrets' }

  # 5. deploy (built on Fly's servers, nothing to install locally)
  Step 'Deploying (takes 1-3 minutes)'
  Push-Location $src
  try {
    flyctl deploy --app $app --remote-only --ha=false --yes
    if ($LASTEXITCODE -ne 0) { throw 'deploy failed' }
  } finally { Pop-Location }
  # usually done by the first deploy already; errors here just mean it exists
  cmd /c "flyctl ips allocate-v4 --shared --yes --app $app >nul 2>&1"
  cmd /c "flyctl ips allocate-v6 --app $app >nul 2>&1"

  # 6. result
  $code = "https://${user}:${pass}@${app}.fly.dev:443"
  $file = Join-Path ([Environment]::GetFolderPath('Desktop')) 'akp-vpn.txt'
  @(
    'Auto Key Presser VPN',
    '',
    'Connection code (paste into the VPN tab of the extension):',
    $code,
    '',
    "Fly.io app: $app   region: $Region",
    'Delete the server (stop all charges):  flyctl apps destroy ' + $app
  ) | Set-Content $file -Encoding UTF8
  try { Set-Clipboard -Value $code } catch {}

  Write-Host ''
  Write-Host 'Done! Connection code (already copied to clipboard):' -ForegroundColor Green
  Write-Host $code -ForegroundColor Yellow
  Write-Host "Also saved to $file"
  Write-Host 'Open the extension > VPN tab > paste the code > press the blue button.'
} finally {
  Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue
}
