$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$family = 'Microsoft.DesktopAppInstaller_8wekyb3d8bbwe'
$winget = Join-Path $env:LOCALAPPDATA 'Microsoft\WindowsApps\winget.exe'

# Windows may already have App Installer staged for a newly signed-in user.
try {
    Add-AppxPackage -RegisterByFamilyName -MainPackage $family
    & $winget --version
    if ($LASTEXITCODE -eq 0) { exit 0 }
} catch {}

[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
$repository = Get-PSRepository -Name PSGallery -ErrorAction SilentlyContinue
if (!$repository) {
    Register-PSRepository -Default
    $repository = Get-PSRepository -Name PSGallery
}
if ($repository.SourceLocation.TrimEnd('/') -ne 'https://www.powershellgallery.com/api/v2') {
    throw 'PowerShell Gallery is configured with an unexpected address.'
}

$workspace = Join-Path ([IO.Path]::GetTempPath()) ('AppSet-WinGet-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $workspace | Out-Null
try {
    Install-PackageProvider -Name NuGet -Scope CurrentUser -MinimumVersion 2.8.5.201 -Force | Out-Null
    Save-Module -Name Microsoft.WinGet.Client -Repository PSGallery -Path $workspace -Force
    $manifest = Get-ChildItem -Path (Join-Path $workspace 'Microsoft.WinGet.Client') -Recurse -Filter Microsoft.WinGet.Client.psd1 |
        Select-Object -First 1
    Import-Module $manifest.FullName
    Repair-WinGetPackageManager -Latest
} finally {
    Remove-Item -LiteralPath $workspace -Recurse -Force -ErrorAction SilentlyContinue
}
