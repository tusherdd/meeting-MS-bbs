#Requires -RunAsAdministrator
<#
.SYNOPSIS
  Stops and removes the BBS Meeting Windows Services (v1.22.1).

.DESCRIPTION
  Removes only the two services. The code, backend\.env, the data folders (uploads, decisions), the logs,
  the backups and the database are NOT touched. With -RemoveServiceUser the local service account is
  deleted too (after the services are gone).

.EXAMPLE
  .\uninstall-services.ps1 -NssmPath C:\tools\nssm\win64\nssm.exe
#>
[CmdletBinding(SupportsShouldProcess = $true, ConfirmImpact = 'High')]
param(
  [string] $NssmPath = 'C:\tools\nssm\win64\nssm.exe',
  [string] $ServiceUser = 'bbsmeeting',
  [switch] $RemoveServiceUser
)

$ErrorActionPreference = 'Stop'
if (-not (Test-Path $NssmPath)) { throw "NSSM not found at $NssmPath" }

foreach ($name in @('bbs-meeting-web', 'bbs-meeting-api')) {
  if (-not (Get-Service -Name $name -ErrorAction SilentlyContinue)) {
    Write-Host "$name is not installed"
    continue
  }
  if ($PSCmdlet.ShouldProcess($name, 'Stop and remove service')) {
    & $NssmPath stop $name | Out-Null
    & $NssmPath remove $name confirm | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "nssm remove $name failed (exit $LASTEXITCODE)" }
    Write-Host "Removed $name"
  }
}

if ($RemoveServiceUser -and (Get-LocalUser -Name $ServiceUser -ErrorAction SilentlyContinue)) {
  if ($PSCmdlet.ShouldProcess($ServiceUser, 'Remove local account')) {
    Remove-LocalUser -Name $ServiceUser
    Write-Host "Removed local account $ServiceUser (folder rights for it stay as orphaned entries)"
  }
}
