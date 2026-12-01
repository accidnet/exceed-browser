# Run in a Developer PowerShell with depot_tools available. Use a dedicated checkout.
param([Parameter(Mandatory=$true)][string]$Checkout)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$OutputEncoding = [Console]::OutputEncoding
$project = Split-Path -Parent $PSScriptRoot
$engine = Get-Content -Raw -Encoding UTF8 (Join-Path $project 'packaging/chromium.lock.json') | ConvertFrom-Json
$tag = $engine.release.Split('-')[0]
$env:DEPOT_TOOLS_WIN_TOOLCHAIN = '0'
function Invoke-Checked { param([string]$Tool,[string[]]$Arguments)
  & $Tool @Arguments
  if ($LASTEXITCODE -ne 0) { throw "$Tool exited with code $LASTEXITCODE" }
}
New-Item -ItemType Directory -Force -Path $Checkout | Out-Null
Push-Location $Checkout
try {
  if (!(Test-Path .gclient)) {
    Invoke-Checked 'gclient' @('config','https://chromium.googlesource.com/chromium/src.git')
  }
  if ((Test-Path 'src/.git') -and (git -C src status --porcelain --untracked-files=no)) {
    throw 'Use a clean dedicated Chromium checkout.'
  }
  Invoke-Checked 'gclient' @('sync','--no-history','--revision',"src@refs/tags/$tag")
  Push-Location src
  try {
    $patchFiles = @('product-branding.patch','bundled-assistant.patch') | ForEach-Object { Join-Path $PSScriptRoot "patches/$_" }
    Invoke-Checked 'git' (@('apply','--check') + $patchFiles)
    Invoke-Checked 'git' (@('apply') + $patchFiles)
    Invoke-Checked 'node' @((Join-Path $PSScriptRoot 'stage-assistant.mjs'), (Get-Location).Path)
    New-Item -ItemType Directory -Force -Path out/Exceed | Out-Null
    [IO.File]::WriteAllText((Join-Path (Get-Location) 'out/Exceed/args.gn'), "is_debug=false`nis_component_build=false`nsymbol_level=0`n", [Text.UTF8Encoding]::new($false))
    Invoke-Checked 'gn' @('gen','out/Exceed')
    Invoke-Checked 'autoninja' @('-C','out/Exceed','chrome')
  } finally { Pop-Location }
} finally { Pop-Location }
