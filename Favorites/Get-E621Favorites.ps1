#Requires -Version 7.0
<#
.SYNOPSIS
    Downloads a user's e621 favorites into Favorites\<user>\. No user = the logged-in account.

.DESCRIPTION
    Wrapper for Get-E6 in ..\E621.psm1. Downloads go into this folder, one subfolder per target.
    You can also Import-Module the .psm1 and call Get-E6 -Favorites directly.

.EXAMPLE
    ./Get-E621Favorites.ps1 -Username your_username -ApiKey <key>

.EXAMPLE
    ./Get-E621Favorites.ps1 someuser
#>
[CmdletBinding()]
param(
    [Parameter(Position = 0)][string[]]$User = @(''),
    [string[]]$ExtraTags,
    [string]$OutputRoot = $PSScriptRoot,
    [string]$Username,
    [object]$ApiKey,   # a SecureString; or leave out and set $env:E621_API_KEY
    [ValidateRange(0, 10000)][int]$DownloadDelayMs = 250
)
$ErrorActionPreference = 'Stop'
Import-Module (Join-Path $PSScriptRoot '..\E621.psm1') -Force

$params = @{
    OutputRoot       = $OutputRoot
    NoCategoryFolder = $true
    Username         = $Username
    ApiKey           = $ApiKey
    DownloadDelayMs  = $DownloadDelayMs
}
Get-E6 -Favorites $User -ExtraTags $ExtraTags @params
