#Requires -Version 7.0
<#
.SYNOPSIS
    Downloads every post by an e621 artist into Artist\<artist>\.

.DESCRIPTION
    Wrapper for Get-E6 in ..\E621.psm1. Downloads go into this folder, one subfolder per target.
    You can also Import-Module the .psm1 and call Get-E6 -Artist directly.

.EXAMPLE
    ./Get-E621Artist.ps1 srvn

.EXAMPLE
    ./Get-E621Artist.ps1 srvn, other_artist -ExtraTags 'rating:s'
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory, Position = 0)][string[]]$Artist,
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
Get-E6 -Artist $Artist -ExtraTags $ExtraTags @params
