#Requires -RunAsAdministrator
<#
.SYNOPSIS
  Windows Firewall for the BBS Meeting server (v1.22.1).

.DESCRIPTION
  Inbound allowed: 80 and 443 (IIS or Caddy) from everywhere; RDP 3389 only from -OfficeNetwork.
  Explicitly blocked from the network: PostgreSQL 5432, backend 4000, frontend 3000, Caddy admin 2019
  (they are only used on 127.0.0.1). Windows Firewall stays on for every profile; default inbound = block.
  PostgreSQL itself must also listen on localhost only (DEPLOY.md Part B: postgresql.conf / pg_hba.conf).

.EXAMPLE
  .\firewall.ps1 -OfficeNetwork 10.10.0.0/16
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)]
  [string[]] $OfficeNetwork
)

$ErrorActionPreference = 'Stop'

Set-NetFirewallProfile -Profile Domain, Private, Public -Enabled True -DefaultInboundAction Block -DefaultOutboundAction Allow

function Set-Rule([string] $name, [hashtable] $opts) {
  Get-NetFirewallRule -DisplayName $name -ErrorAction SilentlyContinue | Remove-NetFirewallRule
  New-NetFirewallRule -DisplayName $name -Direction Inbound -Protocol TCP @opts | Out-Null
  Write-Host "rule: $name"
}

Set-Rule 'BBS Meeting HTTP 80'  @{ LocalPort = 80;  Action = 'Allow' }
Set-Rule 'BBS Meeting HTTPS 443' @{ LocalPort = 443; Action = 'Allow' }

# RDP: only from the office network. Disable the built-in "Remote Desktop" rules that allow any address.
Get-NetFirewallRule -DisplayGroup 'Remote Desktop' -ErrorAction SilentlyContinue | Disable-NetFirewallRule
Set-Rule 'BBS Meeting RDP (office only)' @{ LocalPort = 3389; Action = 'Allow'; RemoteAddress = $OfficeNetwork }

# Never reachable from the network (block rules win over allow rules).
Set-Rule 'BBS Meeting block internal ports' @{ LocalPort = @(3000, 4000, 5432, 2019); Action = 'Block' }

Get-NetFirewallRule -DisplayName 'BBS Meeting*' |
  Format-Table DisplayName, Enabled, Action -AutoSize
