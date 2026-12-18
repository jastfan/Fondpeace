#!/usr/bin/env pwsh
<#
.SYNOPSIS
  Install or update FondPeace AI Agent (.vsix) directly from GitHub Releases (no marketplace required).
.EXAMPLE
  irm https://raw.githubusercontent.com/jastfan/Fondpeace/master/scripts/install.ps1 | iex
#>
$ErrorActionPreference = "Stop"

$vsixUrl = "https://github.com/jastfan/Fondpeace/releases/latest/download/fondpeace-agent.vsix"
$tmpVsix = Join-Path $env:TEMP "fondpeace-agent.vsix"

Write-Host "Downloading FondPeace extension from GitHub Releases..." -ForegroundColor Cyan
Invoke-WebRequest -Uri $vsixUrl -OutFile $tmpVsix -UseBasicParsing

$candidates = @(
    @{ Name = "Microsoft VS Code"; Bin = (Get-Command code -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Source -First 1) },
    @{ Name = "Microsoft VS Code (Local)"; Bin = "$env:LOCALAPPDATA\Programs\Microsoft VS Code\bin\code.cmd" },
    @{ Name = "Cursor"; Bin = (Get-Command cursor -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Source -First 1) },
    @{ Name = "VSCodium"; Bin = (Get-Command codium -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Source -First 1) }
)

$installedAny = $false
$seen = @{}
foreach ($item in $candidates) {
    $bin = $item.Bin
    if (-not $bin -or -not (Test-Path $bin)) { continue }
    $real = (Resolve-Path $bin).Path.ToLowerInvariant()
    if ($seen.ContainsKey($real)) { continue }
    $seen[$real] = $true

    Write-Host "Installing FondPeace into $($item.Name)..." -ForegroundColor Green
    & $bin --install-extension $tmpVsix --force
    if ($LASTEXITCODE -eq 0) { $installedAny = $true }
}

Remove-Item $tmpVsix -Force -ErrorAction SilentlyContinue

if (-not $installedAny) {
    Write-Warning "No VS Code / Cursor / VSCodium CLI found in PATH. Download fondpeace-agent.vsix manually from https://github.com/jastfan/Fondpeace/releases/latest and use Extensions -> Install from VSIX..."
    exit 1
}

Write-Host "Done! Open FondPeace with Ctrl+L inside your editor (requires Python 3 on PATH for local agent runtime)." -ForegroundColor Cyan
