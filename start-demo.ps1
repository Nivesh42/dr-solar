# Dr Solar – starts the whole demo (API, dashboard, customer app, worker app) in separate windows.
# Usage:  right-click > Run with PowerShell   (or double-click start-demo.cmd)
#         .\start-demo.ps1 -Reset   -> wipe & reload the Udaipur demo data first

param([switch]$Reset)

$root = $PSScriptRoot
$env:Path = [System.Environment]::GetEnvironmentVariable("Path", "Machine") + ";" + [System.Environment]::GetEnvironmentVariable("Path", "User")

$ip = (Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.PrefixOrigin -eq 'Dhcp' -and $_.IPAddress -notlike '169.*' } | Select-Object -First 1).IPAddress
if (-not $ip) { $ip = 'localhost' }

# First run: install dependencies if missing
foreach ($dir in 'server', 'apps\dashboard', 'apps\customer', 'apps\worker') {
  if (-not (Test-Path (Join-Path $root "$dir\node_modules"))) {
    Write-Host "Installing dependencies in $dir ..." -ForegroundColor Yellow
    Push-Location (Join-Path $root $dir); npm install --no-audit --no-fund; Pop-Location
  }
}

if ($Reset) {
  Write-Host "Resetting demo data..." -ForegroundColor Yellow
  Push-Location (Join-Path $root 'server'); npm run reset; Pop-Location
} elseif (-not (Test-Path (Join-Path $root 'storage\db\PG_VERSION'))) {
  Push-Location (Join-Path $root 'server'); npm run seed; Pop-Location
}

function Start-Window($title, $dir, $cmd) {
  $full = Join-Path $root $dir
  $script = "`$host.UI.RawUI.WindowTitle = '$title'; Set-Location -LiteralPath '$($full -replace "'", "''")'; $cmd"
  Start-Process powershell -ArgumentList '-NoExit', '-Command', $script
}

# 'npm start' (not the auto-restarting 'dev' mode) – fewer restarts = less risk for the embedded database.
# Stop the API with Ctrl+C in its window; it closes the database safely and keeps backups in storage\backups.
Start-Window 'Dr Solar API :4000  (Ctrl+C to stop)' 'server' 'npm start'
Start-Sleep -Seconds 3
Start-Window 'Dr Solar Dashboard :5173' 'apps\dashboard' 'npm run dev'
Start-Window 'Dr Solar CUSTOMER app (scan QR)' 'apps\customer' 'npx expo start --port 8081 --lan'
Start-Window 'Dr Solar WORKER app (scan QR)' 'apps\worker' 'npx expo start --port 8082 --lan'

Write-Host ""
Write-Host "  Dr Solar demo is starting" -ForegroundColor Green
Write-Host "  Admin dashboard : http://localhost:5173   (also http://${ip}:5173 from any device)  password: admin123"
Write-Host "  API health      : http://${ip}:4000/api/health  (open this on the phone to test the Wi-Fi connection)"
Write-Host "  Customer app    : scan the QR in the 'CUSTOMER app' window with Expo Go"
Write-Host "  Worker app      : scan the QR in the 'WORKER app' window with Expo Go"
Write-Host ""
Start-Sleep -Seconds 5
Start-Process "http://localhost:5173"
