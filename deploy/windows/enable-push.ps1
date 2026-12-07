#Requires -RunAsAdministrator
<#
.SYNOPSIS
  Turns on push notifications to the Android app (v1.26, DEPLOY.md B15).

.DESCRIPTION
  1. Checks the Firebase service-account JSON (valid JSON, type service_account, project_id,
     client_email, private_key). Its content is never printed (only the project id).
  2. Copies it to <SecretsDir>\firebase-admin.json and sets the permissions: inheritance off;
     SYSTEM and Administrators full control; the service account read only; nobody else.
  3. Backs up <AppDir>\backend\.env to <SecretsDir>\backend.env.before-push-<timestamp>, then sets
     FIREBASE_SERVICE_ACCOUNT_FILE in it (UTF-8 without BOM; other lines unchanged).
  4. Checks that the server reaches fcm.googleapis.com and oauth2.googleapis.com on port 443
     (warning only: push needs outbound HTTPS to both).
  5. Restarts bbs-meeting-api, waits for GET /api/v1/health and prints whether push is enabled.
  Server layout (v1.25): app C:\bbs\app, data F:\bbs\{uploads,decisions,logs,backups,secrets,app-downloads}.

.EXAMPLE
  .\enable-push.ps1 -JsonPath C:\Users\admin\Desktop\bbs-meeting-firebase-adminsdk.json
  # Afterwards delete the downloaded file from the Desktop (the copy in F:\bbs\secrets is the one used).
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)] [string] $JsonPath,
  [string] $AppDir = 'C:\bbs\app',
  [string] $SecretsDir = 'F:\bbs\secrets',
  [string] $LogDir = 'F:\bbs\logs',
  [string] $ServiceUser = 'bbsmeeting',
  [string] $ServiceName = 'bbs-meeting-api',
  [string] $ApiBase = 'http://127.0.0.1:4000'
)

$ErrorActionPreference = 'Stop'
$TargetName = 'firebase-admin.json'

function Fail([string] $Message) {
  Write-Host "STOP: $Message" -ForegroundColor Red
  exit 1
}

# --- 1. Checks (nothing is changed before all of them pass) ------------------------------------
if (-not (Test-Path -LiteralPath $JsonPath -PathType Leaf)) { Fail "JSON file not found: $JsonPath" }
$source = (Get-Item -LiteralPath $JsonPath).FullName
try {
  $account = [IO.File]::ReadAllText($source) | ConvertFrom-Json
} catch {
  Fail 'The file is not valid JSON. Download the key again: Firebase console > Project settings > Service accounts > Generate new private key.'
}
if ($account.type -ne 'service_account' -or -not $account.project_id -or -not $account.client_email -or -not $account.private_key) {
  Fail 'This is not a Firebase service-account key (google-services.json is the APP file and does not belong on the server).'
}
$EnvFile = Join-Path $AppDir 'backend\.env'
if (-not (Test-Path -LiteralPath $EnvFile -PathType Leaf)) {
  Fail "backend .env not found: $EnvFile. Use -AppDir <folder> (the folder that contains backend\.env)."
}
if (-not (Test-Path -LiteralPath $SecretsDir -PathType Container)) {
  Fail "Secrets folder not found: $SecretsDir (use -SecretsDir)."
}
if (-not (Get-Service -Name $ServiceName -ErrorAction SilentlyContinue)) { Fail "Service $ServiceName not found." }
Write-Host "Firebase project: $($account.project_id)"

# --- 2. Copy + permissions ---------------------------------------------------------------------
$target = Join-Path $SecretsDir $TargetName
if ($source -ne [IO.Path]::GetFullPath($target)) {
  Copy-Item -LiteralPath $source -Destination $target -Force
}
# SIDs instead of names: S-1-5-18 = SYSTEM, S-1-5-32-544 = Administrators (any Windows language).
& icacls $target /inheritance:r /grant:r '*S-1-5-18:(F)' '*S-1-5-32-544:(F)' "${ServiceUser}:(R)" | Out-Null
if ($LASTEXITCODE -ne 0) { Fail "icacls could not set the permissions on $target" }
Write-Host "Key file: $target (SYSTEM + Administrators full control, $ServiceUser read only)"

# --- 3. backend\.env (backup first) ------------------------------------------------------------
$utf8NoBom = New-Object Text.UTF8Encoding $false
$lines = [Collections.Generic.List[string]]::new()
foreach ($l in [IO.File]::ReadAllLines($EnvFile, $utf8NoBom)) { $lines.Add($l) }
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$backup = Join-Path $SecretsDir "backend.env.before-push-$stamp"
Copy-Item -LiteralPath $EnvFile -Destination $backup
Write-Host "Backup of .env: $backup"
$line = 'FIREBASE_SERVICE_ACCOUNT_FILE=' + ($target -replace '\\', '/')
$index = -1
for ($i = 0; $i -lt $lines.Count; $i++) {
  if ($lines[$i] -match '^\s*#?\s*FIREBASE_SERVICE_ACCOUNT_FILE\s*=') { $index = $i; break }
}
if ($index -ge 0) { $lines[$index] = $line } else { $lines.Add($line) }
[IO.File]::WriteAllLines($EnvFile, $lines, $utf8NoBom)
Write-Host "Updated $EnvFile ($line)"

# --- 4. Outbound HTTPS (warning only) ----------------------------------------------------------
foreach ($googleHost in @('fcm.googleapis.com', 'oauth2.googleapis.com')) {
  $reachable = $false
  try {
    $reachable = (Test-NetConnection -ComputerName $googleHost -Port 443 -WarningAction SilentlyContinue).TcpTestSucceeded
  } catch { }
  if ($reachable) {
    Write-Host "Outbound HTTPS to ${googleHost}: OK"
  } else {
    Write-Host "WARNING: ${googleHost}:443 is not reachable. Ask the network team to allow outbound HTTPS to fcm.googleapis.com and oauth2.googleapis.com, or no push will arrive." -ForegroundColor Yellow
  }
}

# --- 5. Restart + check ------------------------------------------------------------------------
Restart-Service -Name $ServiceName
$health = $null
for ($try = 1; $try -le 12 -and -not $health; $try++) {
  Start-Sleep -Seconds 5
  try { $health = Invoke-RestMethod -Uri "$ApiBase/api/v1/health" -TimeoutSec 10 } catch { }
}
if (-not $health) {
  Fail "$ServiceName did not answer /api/v1/health within 60 s. Check $LogDir\bbs-meeting-api*.log. The previous .env is $backup."
}
if ($health.push -eq 'enabled') {
  Write-Host 'Push notifications: ENABLED' -ForegroundColor Green
  Write-Host 'Test: open the app on a phone, log in, then user menu > the test notification button (DEPLOY.md B15).'
} else {
  Write-Host 'Push notifications: DISABLED' -ForegroundColor Red
  Fail "The API started but could not use the key. Look for 'Push notifications disabled' in $LogDir\bbs-meeting-api*.log (it names the problem, e.g. 'cannot be read (EACCES)')."
}
