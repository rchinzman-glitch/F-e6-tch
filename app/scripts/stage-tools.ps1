#Requires -Version 5.1
<#
    Copies the external tools Compact uses into app\tools so the installer can ship them:
        tools\7zip\  7z.exe, 7z.dll, License.txt        (7-Zip, LGPL)
        tools\jxl\   cjxl.exe, djxl.exe, licenses        (libjxl, BSD-3-Clause)
    Uses the installed 7-Zip and the winget libjxl package; installs them with winget if missing.
    Stops if the 7-Zip found is older than 25.01 (older versions have known security holes),
    and prints the SHA-256 of every staged file so a build can be checked.
#>
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$tools = Join-Path $root 'tools'

function Find-7Zip {
    foreach ($d in @("$env:ProgramFiles\7-Zip", "${env:ProgramFiles(x86)}\7-Zip", "$env:ProgramW6432\7-Zip")) {
        if ($d -and (Test-Path "$d\7z.exe") -and (Test-Path "$d\7z.dll")) { return $d }
    }
}
function Find-Jxl {
    $pk = Join-Path $env:LOCALAPPDATA 'Microsoft\WinGet\Packages'
    Get-ChildItem $pk -Directory -Filter 'libjxl.*' -ErrorAction SilentlyContinue | ForEach-Object {
        $bin = Join-Path $_.FullName 'x64-windows-static\bin'
        if (Test-Path "$bin\cjxl.exe") { return (Split-Path $bin -Parent) }
    }
}

$sz = Find-7Zip
if (-not $sz) { winget install --id 7zip.7zip -e --scope user --accept-source-agreements --accept-package-agreements; $sz = Find-7Zip }
if (-not $sz) { throw '7-Zip not found after install.' }
$minVersion = [version]'25.01'
$szVersion = [version]((Get-Item "$sz\7z.exe").VersionInfo.ProductVersion -replace '[^\d.].*$', '')
if ($szVersion -lt $minVersion) { throw "7-Zip $szVersion in $sz is older than $minVersion. Update it (winget upgrade 7zip.7zip) and build again." }
Write-Host "7-Zip $szVersion from $sz"
$jx = Find-Jxl
if (-not $jx) { winget install --id libjxl.libjxl -e --accept-source-agreements --accept-package-agreements; $jx = Find-Jxl }
if (-not $jx) { throw 'libjxl not found after install.' }

$d7 = Join-Path $tools '7zip'; $dj = Join-Path $tools 'jxl'
New-Item -ItemType Directory -Force $d7, $dj | Out-Null
Copy-Item "$sz\7z.exe", "$sz\7z.dll", "$sz\License.txt" $d7 -Force
Copy-Item "$jx\bin\cjxl.exe", "$jx\bin\djxl.exe" $dj -Force
if (Test-Path "$jx\licenses") { Copy-Item "$jx\licenses" (Join-Path $dj 'licenses') -Recurse -Force }
Write-Host "Staged tools in $tools" -ForegroundColor Green
Get-ChildItem $tools -Recurse -File | ForEach-Object { '  {0,-40} {1,12:N0}  {2}' -f $_.FullName.Substring($tools.Length + 1), $_.Length, (Get-FileHash $_.FullName -Algorithm SHA256).Hash.ToLower() }
