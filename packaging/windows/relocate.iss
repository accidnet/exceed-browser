[CustomMessages]
en.RelocateBusy=Close all Exceed Browser windows and running AI tasks, then try again. A file in the previous installation is in use or cannot be opened for writing.
ko.RelocateBusy=Exceed Browser 창과 실행 중인 AI 작업을 모두 종료한 뒤 다시 시도하세요. 기존 설치 파일이 사용 중이거나 쓰기 권한이 없습니다.
en.RelocateInvalid=Windows could not verify the previous installation. Repair it in its original folder, or remove it in Windows Settings and run Setup again.
ko.RelocateInvalid=이전 설치 정보를 확인할 수 없습니다. 기존 폴더에 다시 설치하거나 Windows 설정에서 앱을 제거한 뒤 설치 파일을 실행하세요.
en.RelocateOverlap=Choose a separate installation folder. The two folders must not overlap or point to the same folder through an alias.
ko.RelocateOverlap=별도 설치 폴더를 선택하세요. 이전 폴더와 경로가 겹치거나 같은 위치를 가리킬 수 없습니다.
en.RelocatePermission=Setup cannot write to the selected folder. Choose a folder where your Windows account can create files.
ko.RelocatePermission=선택한 위치에 쓸 수 없습니다. 현재 Windows 계정으로 파일을 만들 수 있는 폴더를 선택하세요.
en.RelocateRemove=Setup could not finish removing the previous installation. Close Exceed Browser, check the old folder, then run Setup again.
ko.RelocateRemove=이전 설치를 제거하지 못했습니다. Exceed Browser를 닫고 기존 폴더를 확인한 뒤 다시 설치하세요.

[Code]
const
  UninstallKey = 'Software\Microsoft\Windows\CurrentVersion\Uninstall\{C4B31B63-BB6E-495D-9EAF-09A91D2C2438}_is1';
var
  OldDir, OldUninstaller: String;
  CommittingMove: Boolean;

function ExceedOpenFile(const Name: String; Access, Share: Cardinal; Security: THandle;
  Creation, Flags: Cardinal; Template: THandle): THandle;
  external 'CreateFileW@kernel32.dll stdcall';
function ExceedFinalName(Handle: THandle; Buffer: String; Size, Flags: Cardinal): Cardinal;
  external 'GetFinalPathNameByHandleW@kernel32.dll stdcall';
function ExceedCloseHandle(Handle: THandle): Boolean;
  external 'CloseHandle@kernel32.dll stdcall';

function PhysicalDir(const Dir: String): String;
var H: THandle; Size: Cardinal;
begin
  Result := '';
  H := ExceedOpenFile(Dir, 0, 7, 0, 3, $02000000, 0);
  if H = THandle(-1) then exit;
  try
    SetLength(Result, 32768);
    Size := ExceedFinalName(H, Result, Length(Result), 0);
    if Size >= Cardinal(Length(Result)) then Size := 0;
    SetLength(Result, Size);
  finally
    ExceedCloseHandle(H);
  end;
end;

function AvailableFile(const Name: String): Boolean;
var H: THandle;
begin
  Result := True;
  if not FileExists(Name) then exit;
  { Windows rejects exclusive write access to a running executable or mapped DLL. }
  H := ExceedOpenFile(Name, $40000000, 0, 0, 3, 0, 0);
  Result := H <> THandle(-1);
  if Result then ExceedCloseHandle(H);
end;

function OldFilesAvailable: Boolean;
begin
  Result := AvailableFile(OldDir + '\engine\chrome.exe') and
    AvailableFile(OldDir + '\engine\chrome.dll') and AvailableFile(OldDir + '\host\ExceedHost.exe') and
    AvailableFile(OldDir + '\Exceed.exe');
end;

function RegisteredUninstaller: String;
var Cmd, Name: String;
begin
  Result := '';
  if not RegQueryStringValue(HKCU64, UninstallKey, 'UninstallString', Cmd) then exit;
  Cmd := RemoveQuotes(Cmd);
  Name := Lowercase(ExtractFileName(Cmd));
  if (CompareText(ExtractFileDir(Cmd), OldDir) <> 0) or (Length(Name) <> 12) or
    (Copy(Name, 1, 5) <> 'unins') or (StrToIntDef(Copy(Name, 6, 3), -1) < 0) or
    (Copy(Name, 9, 4) <> '.exe') or not FileExists(Cmd) or
    not FileExists(ChangeFileExt(Cmd, '.dat')) then exit;
  Result := Cmd;
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
var Dest, A, B, Probe: String;
begin
  Result := '';
  OldUninstaller := '';
  Dest := RemoveBackslashUnlessRoot(ExpandFileName(WizardDirValue));
  if not RegKeyExists(HKCU64, UninstallKey) then exit;
  Result := CustomMessage('RelocateInvalid');
  if not RegQueryStringValue(HKCU64, UninstallKey, 'Inno Setup: App Path', OldDir) then exit;
  OldDir := RemoveBackslashUnlessRoot(OldDir);
  if CompareText(OldDir, Dest) = 0 then begin Result := ''; exit; end;
  if (not FileExists(OldDir + '\Exceed.exe')) or (RegisteredUninstaller = '') then exit;
  Result := CustomMessage('RelocatePermission');
  if not ForceDirectories(Dest) then exit;
  A := AddBackslash(Lowercase(PhysicalDir(OldDir)));
  B := AddBackslash(Lowercase(PhysicalDir(Dest)));
  if (A = '\') or (B = '\') then exit;
  Result := CustomMessage('RelocateOverlap');
  if (Pos(A, B) = 1) or (Pos(B, A) = 1) or FileExists(Dest + '\Exceed.exe') then exit;
  Result := CustomMessage('RelocatePermission');
  Probe := GenerateUniqueName(Dest, '.tmp');
  if not SaveStringToFile(Probe, 'Exceed Browser', False) then exit;
  if not DeleteFile(Probe) then exit;
  if not OldFilesAvailable then begin Result := CustomMessage('RelocateBusy'); exit; end;
  OldUninstaller := RegisteredUninstaller;
  if OldUninstaller = '' then begin Result := CustomMessage('RelocateInvalid'); exit; end;
  Result := '';
end;

{ Called after the last payload file was copied, before shortcuts and registry entries. }
procedure FinishRelocation;
var Status: Integer;
begin
  if OldUninstaller = '' then exit;
  if not OldFilesAvailable then RaiseException(CustomMessage('RelocateBusy'));
  if CompareText(OldUninstaller, RegisteredUninstaller) <> 0 then RaiseException(CustomMessage('RelocateInvalid'));
  CommittingMove := True;
  Log('Removing the previous Exceed installation from ' + OldDir);
  if not Exec(OldUninstaller, '/VERYSILENT /SUPPRESSMSGBOXES /NORESTART', ExpandConstant('{tmp}'),
    SW_HIDE, ewWaitUntilTerminated, Status) or (Status <> 0) or FileExists(OldDir + '\Exceed.exe') or
    RegKeyExists(HKCU64, UninstallKey) then RaiseException(CustomMessage('RelocateRemove'));
end;

procedure CancelButtonClick(CurPageID: Integer; var Cancel, Confirm: Boolean);
begin
  if CommittingMove then Cancel := False;
end;
