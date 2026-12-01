$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$OutputEncoding = [Console]::OutputEncoding

function Install-Exceed([string]$Installer, [string]$Destination) {
    $options = @('/VERYSILENT', '/NORESTART', '/SUPPRESSMSGBOXES')
    if ($Destination) { $options += "/DIR=""$Destination""" }
    $result = Start-Process -FilePath $Installer -ArgumentList $options -WindowStyle Hidden -Wait -PassThru
    if ($result.ExitCode -ne 0) { throw "Installer exited with $($result.ExitCode)" }
}

# This scenario belongs on a clean Windows CI runner, never on a developer's active profile.
if ($env:GITHUB_ACTIONS -ne 'true') { throw 'Use a disposable GitHub Actions runner.' }
$registeredApp = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\{C4B31B63-BB6E-495D-9EAF-09A91D2C2438}_is1'
if (Test-Path $registeredApp) { throw 'Test requires a fresh runner.' }
$prior = Join-Path $env:RUNNER_TEMP 'exceed-previous.exe'
Invoke-WebRequest -Uri 'https://github.com/accidnet/exceed-browser/releases/download/v0.1.0/ExceedBrowser-0.1.0-windows-x64-setup.exe' -OutFile $prior
if ((Get-FileHash -Algorithm SHA256 $prior).Hash -ne 'E8D84C135D95A9FD103BA993B8CF0CFF235B92972C92216AEECD1D8AB8AE6A19') { throw 'Unexpected v0.1.0 installer' }
Install-Exceed $prior
$default = Join-Path $env:LOCALAPPDATA 'Programs\Exceed Browser'
if (!(Test-Path -LiteralPath "$default\Exceed.exe")) { throw 'Missing default installation' }
$marker = Join-Path $default 'user-owned.txt'
Set-Content -LiteralPath $marker -Value 'keep' -Encoding utf8
$setup = (Get-ChildItem 'dist/*setup.exe').FullName
$custom = Join-Path $env:RUNNER_TEMP '개인 앱, Browser\Exceed'
Install-Exceed $setup $custom
if (Test-Path -LiteralPath "$default\Exceed.exe") { throw 'Old launcher still present' }
if (!(Test-Path -LiteralPath $marker)) { throw 'Removed a user-owned file' }
Install-Exceed $setup
$location = (Get-ItemProperty -LiteralPath $registeredApp).InstallLocation.TrimEnd('\')
if ($location -ne $custom) { throw "Unexpected installation location: $location" }
$manifest = (Get-Item 'HKCU:\Software\Chromium\NativeMessagingHosts\com.exceed.browser').GetValue('')
if ($manifest -ne "$custom\host\com.exceed.browser.json") { throw "Native host registered to wrong location: $manifest" }
$menu = [Environment]::GetFolderPath('Programs')
$shortcut = Get-Item -LiteralPath (Join-Path $menu 'Exceed Browser.lnk')
$shell = New-Object -ComObject Shell.Application
$link = $shell.Namespace($shortcut.DirectoryName).ParseName($shortcut.Name)
$target = $link.ExtendedProperty('System.Link.TargetParsingPath')
if ([string]::IsNullOrWhiteSpace($target)) { throw "Cannot resolve shortcut: $($shortcut.FullName)" }
# Shell links may expose the Windows short (8.3) form of a Unicode path.
$canonical = & node -e "console.log(require('fs').realpathSync.native(process.argv[1]))" $target
if ($LASTEXITCODE -ne 0) { throw "Invalid shortcut target: $target (expected $custom\Exceed.exe)" }
$expected = & node -e "console.log(require('fs').realpathSync.native(process.argv[1]))" "$custom\Exceed.exe"
if ($canonical -ne $expected) { throw "Shortcut points to '$canonical', expected '$expected'" }
node tests/browser-harness.mjs "$custom\engine\chrome.exe"
if ($LASTEXITCODE) { exit $LASTEXITCODE }
