#ifndef ProductVersion
#error Pass /DProductVersion
#endif
#ifndef EngineDir
#error Pass /DEngineDir
#endif
#define ProfileId "ExceedBrowserURL"
[Setup]
AppId={{C4B31B63-BB6E-495D-9EAF-09A91D2C2438}
AppName=Exceed Browser
AppVersion={#ProductVersion}
AppPublisher=Exceed Browser contributors
AppPublisherURL=https://github.com/accidnet/exceed-browser
AppUpdatesURL=https://github.com/accidnet/exceed-browser/releases/latest
DefaultDirName={localappdata}\Programs\Exceed Browser
DisableDirPage=no
UsePreviousAppDir=yes
AlwaysShowDirOnReadyPage=yes
DefaultGroupName=Exceed Browser
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0.17763
UninstallDisplayIcon={app}\Exceed.exe
SetupIconFile=..\..\build\exceed.ico
Compression=lzma2/fast
SolidCompression=yes
OutputDir=..\..\dist
OutputBaseFilename=ExceedBrowser-{#ProductVersion}-windows-x64-setup
WizardStyle=modern
ChangesAssociations=yes
CloseApplications=yes
RestartApplications=no
[Languages]
Name: "ko"; MessagesFile: "compiler:Languages\Korean.isl"
Name: "en"; MessagesFile: "compiler:Default.isl"
[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; Flags: unchecked
[Files]
Source: "..\..\build\Exceed.exe"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\..\build\ExceedHost.exe"; DestDir: "{app}\host"; Flags: ignoreversion
Source: "com.exceed.browser.json"; DestDir: "{app}\host"; Flags: ignoreversion
Source: "{#EngineDir}\*"; DestDir: "{app}\engine"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "..\..\extension\*"; DestDir: "{app}\extension"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "..\..\packaging\licenses\*"; DestDir: "{app}\licenses"
; Finish relocation only after all new program files have been copied.
Source: "..\..\THIRD_PARTY.md"; DestDir: "{app}"; Flags: ignoreversion; AfterInstall: FinishRelocation
[Icons]
Name: "{userprograms}\Exceed Browser"; Filename: "{app}\Exceed.exe"
Name: "{userdesktop}\Exceed Browser"; Filename: "{app}\Exceed.exe"; Tasks: desktopicon
[Registry]
Root: HKCU; Subkey: "Software\Chromium\NativeMessagingHosts\com.exceed.browser"; ValueType: string; ValueData: "{app}\host\com.exceed.browser.json"; Flags: uninsdeletekey
Root: HKCU; Subkey: "Software\RegisteredApplications"; ValueType: string; ValueName: "Exceed Browser"; ValueData: "Software\Clients\StartMenuInternet\ExceedBrowser\Capabilities"; Flags: uninsdeletevalue
Root: HKCU; Subkey: "Software\Clients\StartMenuInternet\ExceedBrowser"; ValueType: string; ValueData: "Exceed Browser"; Flags: uninsdeletekey
Root: HKCU; Subkey: "Software\Clients\StartMenuInternet\ExceedBrowser\DefaultIcon"; ValueType: string; ValueData: "{app}\Exceed.exe,0"
Root: HKCU; Subkey: "Software\Clients\StartMenuInternet\ExceedBrowser\shell\open\command"; ValueType: string; ValueData: """{app}\Exceed.exe"""
Root: HKCU; Subkey: "Software\Clients\StartMenuInternet\ExceedBrowser\Capabilities"; ValueType: string; ValueName: "ApplicationName"; ValueData: "Exceed Browser"
Root: HKCU; Subkey: "Software\Clients\StartMenuInternet\ExceedBrowser\Capabilities"; ValueType: string; ValueName: "ApplicationDescription"; ValueData: "Chromium browser with a personal AI assistant"
Root: HKCU; Subkey: "Software\Clients\StartMenuInternet\ExceedBrowser\Capabilities\URLAssociations"; ValueType: string; ValueName: "https"; ValueData: "{#ProfileId}"
Root: HKCU; Subkey: "Software\Clients\StartMenuInternet\ExceedBrowser\Capabilities\URLAssociations"; ValueType: string; ValueName: "http"; ValueData: "{#ProfileId}"
Root: HKCU; Subkey: "Software\Classes\{#ProfileId}"; ValueType: string; ValueData: "Exceed Browser URL"; Flags: uninsdeletekey
Root: HKCU; Subkey: "Software\Classes\{#ProfileId}"; ValueType: string; ValueName: "URL Protocol"; ValueData: ""
Root: HKCU; Subkey: "Software\Classes\{#ProfileId}\DefaultIcon"; ValueType: string; ValueData: "{app}\Exceed.exe,0"
Root: HKCU; Subkey: "Software\Classes\{#ProfileId}\shell\open\command"; ValueType: string; ValueData: """{app}\Exceed.exe"" ""%1"""
[Run]
Filename: "{app}\Exceed.exe"; Description: "Exceed Browser"; Flags: nowait postinstall skipifsilent

#include "relocate.iss"
