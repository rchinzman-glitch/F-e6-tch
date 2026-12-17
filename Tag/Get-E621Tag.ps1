#Requires -Version 7.0
<#
.SYNOPSIS
    Downloads every post matching an e621 tag search into Tag\<query>\.

.DESCRIPTION
    Wrapper for Get-E6 in ..\E621.psm1. Downloads go into this folder, one subfolder per target.
    You can also Import-Module the .psm1 and call Get-E6 -Tag directly.
    Quote the search whenever it has a -exclusion or > / < in it.

.EXAMPLE
    ./Get-E621Tag.ps1 river_otter

.EXAMPLE
    ./Get-E621Tag.ps1 'otter rating:s -comic score:>50' -Name 'otters safe'
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory, Position = 0, ValueFromRemainingArguments)][string[]]$Tags,
    [string]$Name,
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
if ($Name) { $params.Name = $Name }
Get-E6 -Tag $Tags @params
