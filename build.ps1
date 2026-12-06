# Builds dist\SlipVault.exe (a single file, no console window).
# Needs: Python 3.10+ and PyInstaller (python -m pip install pyinstaller).
# Usage:  .\build.ps1            build only
#         .\build.ps1 -Install   build, then copy to %LOCALAPPDATA%\Programs\SlipVault and add Desktop + Start menu shortcuts
param([switch]$Install)
$root = $PSScriptRoot

# PyInstaller logs to stderr; judge success by its exit code, not by stderr output.
$ErrorActionPreference = 'Continue'
python -m PyInstaller --noconfirm --clean --onefile --noconsole `
    --name SlipVault `
    --icon "$root\assets\icon.ico" `
    --add-data "$root\web;web" `
    --distpath "$root\dist" --workpath "$root\build" --specpath "$root\build" `
    "$root\SlipVault.pyw"
if ($LASTEXITCODE -ne 0) { throw "PyInstaller failed" }
$ErrorActionPreference = 'Stop'
$exe = Join-Path $root 'dist\SlipVault.exe'
Write-Host "Built $exe ($([math]::Round((Get-Item $exe).Length / 1MB, 1)) MB)"

if ($Install) {
    $dir = Join-Path $env:LOCALAPPDATA 'Programs\SlipVault'
    New-Item -ItemType Directory -Force $dir | Out-Null
    $target = Join-Path $dir 'SlipVault.exe'
    Copy-Item $exe $target -Force
    $shell = New-Object -ComObject WScript.Shell
    $links = @(
        (Join-Path ([Environment]::GetFolderPath('Desktop')) 'SlipVault.lnk'),
        (Join-Path ([Environment]::GetFolderPath('Programs')) 'SlipVault.lnk')
    )
    foreach ($l in $links) {
        $s = $shell.CreateShortcut($l)
        $s.TargetPath = $target
        $s.WorkingDirectory = $dir
        $s.IconLocation = "$target,0"
        $s.Description = 'SlipVault - Slippi replay manager'
        $s.Save()
    }
    Write-Host "Installed to $target with Desktop and Start menu shortcuts"
}
