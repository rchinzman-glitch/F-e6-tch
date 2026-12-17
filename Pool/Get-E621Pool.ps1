#Requires -Version 7.0
<#
.SYNOPSIS
    Downloads an e621 pool, in pool order, into Pool\<id> - <name>\.

.DESCRIPTION
    Wrapper for Get-E6 in ..\E621.psm1. Downloads go into this folder, one subfolder per target.
    You can also Import-Module the .psm1 and call Get-E6 -Pool directly.

.EXAMPLE
    ./Get-E621Pool.ps1 12345

.EXAMPLE
    ./Get-E621Pool.ps1 https://e621.net/pools/12345

.EXAMPLE
    ./Get-E621Pool.ps1 'Some Comic Name'
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory, Position = 0)][string[]]$Pool,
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
Get-E6 -Pool $Pool -ExtraTags $ExtraTags @params
