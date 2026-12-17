#Requires -Version 7.0
<#
.SYNOPSIS
    Downloads an e621 post set into Set\<set>\.

.DESCRIPTION
    Wrapper for Get-E6 in ..\E621.psm1. Downloads go into this folder, one subfolder per target.
    You can also Import-Module the .psm1 and call Get-E6 -Set directly.

.EXAMPLE
    ./Get-E621Set.ps1 my_otter_set

.EXAMPLE
    ./Get-E621Set.ps1 https://e621.net/post_sets/12345
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory, Position = 0)][string[]]$Set,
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
Get-E6 -Set $Set -ExtraTags $ExtraTags @params
