#Requires -RunAsAdministrator
<#
.SYNOPSIS
  Registers the BBS Meeting backend and frontend as Windows Services with NSSM (v1.22.1, v1.23).

.DESCRIPTION
  - bbs-meeting-api : node dist\main.js           (working folder: <AppRoot>\backend; reads backend\.env)
  - bbs-meeting-web : node server.js              (working folder: <AppRoot>\frontend\.next\standalone,
                                                   NODE_ENV=production, PORT=3000, HOSTNAME=127.0.0.1,
                                                   BACKEND_URL=http://127.0.0.1:4000 for the /api/v1 proxy)
  Both: automatic start (delayed), restart on failure, stdout/stderr to <DataRoot>\logs (rotated at 10 MB),
  run under a dedicated local NON-admin account (default "bbsmeeting").
  The script creates that account when it is missing (asks for a NEW strong password, never stored),
  and gives it only the folder rights it needs. Run it again after changing a setting: it updates the services.
  v1.23 (lessons from the Windows Server 2016 deployment):
  - on a re-run the account already exists: its password is SET to the one typed now, so the account and the
    services always share the same password (no "logon failure" when the services start);
  - the web service gets BACKEND_URL (the Next.js server proxies /api/v1/* to it);
  - frontend\.next\standalone\.next\cache is created and the service account may modify it (Next.js writes its
    image / fetch cache there; the rest of the code stays read-only).

  Build first (DEPLOY.md Part B): npm ci -> npm run build -> migration:run:prod -> seed -> npm prune --omit=dev.

.EXAMPLE
  .\install-services.ps1 -NssmPath C:\tools\nssm\win64\nssm.exe
#>
[CmdletBinding()]
param(
  [string] $AppRoot = 'C:\bbs-meeting\app',
  [string] $DataRoot = 'C:\bbs-meeting',
  [string] $ServiceUser = 'bbsmeeting',
  [string] $NssmPath = 'C:\tools\nssm\win64\nssm.exe',
  [string] $PostgresService = 'postgresql-x64-17',
  [int]    $WebPort = 3000,
  [string] $BackendUrl = 'http://127.0.0.1:4000'
)

$ErrorActionPreference = 'Stop'

function Invoke-Nssm {
  & $NssmPath @args | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "nssm $($args -join ' ') failed (exit $LASTEXITCODE)" }
}

# --- Checks -----------------------------------------------------------------------------------------
if (-not (Test-Path $NssmPath)) { throw "NSSM not found at $NssmPath (download nssm 2.24 from nssm.cc)" }
$node = (Get-Command node.exe -ErrorAction Stop).Source
$backend = Join-Path $AppRoot 'backend'
$standalone = Join-Path $AppRoot 'frontend\.next\standalone'
foreach ($f in @((Join-Path $backend 'dist\main.js'), (Join-Path $backend '.env'), (Join-Path $standalone 'server.js'))) {
  if (-not (Test-Path $f)) { throw "Missing $f - build first (DEPLOY.md Part B)" }
}

# --- Service account (local, not in Administrators) ------------------------------------------------
$account = Get-LocalUser -Name $ServiceUser -ErrorAction SilentlyContinue
$password = Read-Host -AsSecureString "Password of the service account '$ServiceUser' (a NEW strong password; an existing account is set to it)"
if (-not $account) {
  New-LocalUser -Name $ServiceUser -Password $password -PasswordNeverExpires `
    -UserMayNotChangePassword -Description 'BBS Meeting services (no admin rights)' | Out-Null
  Write-Host "Created local account $ServiceUser"
} else {
  # Re-run: the services below get this password, so the account must have it too (else "logon failure").
  Set-LocalUser -Name $ServiceUser -Password $password -PasswordNeverExpires $true
  if (-not $account.Enabled) { Enable-LocalUser -Name $ServiceUser }
  Write-Host "Account $ServiceUser exists: password set to the one entered"
}
$admins = Get-LocalGroupMember -Group 'Administrators' | Where-Object { $_.Name -like "*\$ServiceUser" }
if ($admins) { throw "$ServiceUser is in Administrators - remove it first (the services must not run as admin)" }

# --- Folders and rights ----------------------------------------------------------------------------
$logs = Join-Path $DataRoot 'logs'
foreach ($d in @($logs, (Join-Path $DataRoot 'uploads'), (Join-Path $DataRoot 'decisions'))) {
  New-Item -ItemType Directory -Force -Path $d | Out-Null
  # Modify for the service account; folders and files below inherit it.
  icacls $d /grant "${ServiceUser}:(OI)(CI)M" | Out-Null
}
# Code: read + execute only. Chrome for the PDFs lives in backend\.cache\puppeteer (backend\.puppeteerrc.cjs).
icacls $AppRoot /grant "${ServiceUser}:(OI)(CI)RX" | Out-Null
# v1.23: the Next.js cache inside the standalone build must be writable by the web service.
$nextCache = Join-Path $standalone '.next\cache'
New-Item -ItemType Directory -Force -Path $nextCache | Out-Null
icacls $nextCache /grant "${ServiceUser}:(OI)(CI)M" | Out-Null
# backend\.env: only SYSTEM, Administrators and the service account (read).
$envFile = Join-Path $backend '.env'
icacls $envFile /inheritance:r /grant:r 'SYSTEM:F' 'Administrators:F' "${ServiceUser}:R" | Out-Null

# --- Services ----------------------------------------------------------------------------------------
$plain = [Runtime.InteropServices.Marshal]::PtrToStringAuto(
  [Runtime.InteropServices.Marshal]::SecureStringToBSTR($password))

$services = @(
  @{ Name = 'bbs-meeting-api'; Display = 'BBS Meeting API'; Args = 'dist\main.js'; Dir = $backend;
     Env = @('NODE_ENV=production') },
  @{ Name = 'bbs-meeting-web'; Display = 'BBS Meeting frontend'; Args = 'server.js'; Dir = $standalone;
     Env = @('NODE_ENV=production', "PORT=$WebPort", 'HOSTNAME=127.0.0.1', "BACKEND_URL=$BackendUrl") }
)

try {
  foreach ($s in $services) {
    $name = $s.Name
    if (-not (Get-Service -Name $name -ErrorAction SilentlyContinue)) {
      Invoke-Nssm install $name $node $s.Args
    } else {
      & $NssmPath stop $name | Out-Null
      Invoke-Nssm set $name Application $node
      Invoke-Nssm set $name AppParameters $s.Args
    }
    Invoke-Nssm set $name DisplayName $s.Display
    Invoke-Nssm set $name AppDirectory $s.Dir
    Invoke-Nssm set $name AppEnvironmentExtra @($s.Env)
    Invoke-Nssm set $name Start SERVICE_DELAYED_AUTO_START
    # Restart on failure: wait 5 s; NSSM throttles a service that keeps crashing quickly.
    Invoke-Nssm set $name AppExit Default Restart
    Invoke-Nssm set $name AppRestartDelay 5000
    Invoke-Nssm set $name AppStopMethodConsole 15000
    # Logs (never contain passwords, tokens or request bodies): rotated at 10 MB.
    Invoke-Nssm set $name AppStdout (Join-Path $logs "$name.out.log")
    Invoke-Nssm set $name AppStderr (Join-Path $logs "$name.err.log")
    Invoke-Nssm set $name AppRotateFiles 1
    Invoke-Nssm set $name AppRotateOnline 1
    Invoke-Nssm set $name AppRotateBytes 10485760
    # Dedicated non-admin account (NSSM grants it "Log on as a service").
    Invoke-Nssm set $name ObjectName ".\$ServiceUser" $plain
  }
  if (Get-Service -Name $PostgresService -ErrorAction SilentlyContinue) {
    Invoke-Nssm set bbs-meeting-api DependOnService $PostgresService
  } else {
    Write-Warning "PostgreSQL service '$PostgresService' not found: bbs-meeting-api has no start dependency"
  }
} finally {
  $plain = $null
}

foreach ($s in $services) { Invoke-Nssm start $s.Name }
Start-Sleep -Seconds 5
Get-Service bbs-meeting-api, bbs-meeting-web | Format-Table Name, Status, StartType -AutoSize
Write-Host "Logs: $logs   Health: Invoke-RestMethod http://127.0.0.1:4000/api/v1/health"
