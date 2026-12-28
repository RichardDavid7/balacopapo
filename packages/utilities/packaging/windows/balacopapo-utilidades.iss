; Instalador oficial do Balacopapo Utilidades (Windows x64) — Inno Setup 6
; Instala por usuário em %LOCALAPPDATA%\Balacopapo Utilidades (sem UAC e compatível com auto-update silencioso).
; Inclui Modo Manutenção (Atualizar / Reparar / Desinstalar) espelhando o instalador do Balacopapo Desktop.

#define MyAppName "Balacopapo Utilidades"
#define MyAppVersion "1.10.5"
#define MyAppPublisher "Balacopapo"
#define MyAppURL "https://github.com/RichardDavid7/balacopapo"
#define MyAppExeName "Balacopapo-Utilidades.exe"
#define MyAppId "{C4E7F2A1-9B3D-4E8F-A612-5D9C8B7A2026}"

[Setup]
AppId={{C4E7F2A1-9B3D-4E8F-A612-5D9C8B7A2026}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppPublisher={#MyAppPublisher}
AppPublisherURL={#MyAppURL}
AppSupportURL={#MyAppURL}
DefaultDirName={localappdata}\Balacopapo Utilidades
DefaultGroupName={#MyAppName}
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
PrivilegesRequiredOverridesAllowed=dialog
OutputDir=..\..\..\..
OutputBaseFilename=Balacopapo-Utilidades-Setup-windows-x64
SetupIconFile=..\..\src-tauri\icons\icon.ico
UninstallDisplayIcon={app}\{#MyAppExeName}
Compression=lzma2/max
SolidCompression=yes
WizardStyle=modern
CloseApplications=yes
RestartApplications=no

[Languages]
Name: "brazilianportuguese"; MessagesFile: "compiler:Languages\BrazilianPortuguese.isl"
Name: "english"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"
Name: "autostart"; Description: "Iniciar o Balacopapo Utilidades automaticamente com o Windows"; GroupDescription: "Sistema:"; Flags: unchecked

[InstallDelete]
; Remove arquivos obsoletos do app e do runtime ao atualizar ou reparar (jamais toca em %APPDATA%\Balacopapo Utilidades).
Type: filesandordirs; Name: "{app}\app"
Type: filesandordirs; Name: "{app}\runtime"
Type: files; Name: "{app}\.apply-update.json"
Type: files; Name: "{app}\{#MyAppExeName}.old"

[Files]
Source: "..\..\..\..\balacopapo-utilidades-windows-x64\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{autoprograms}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"
Name: "{autodesktop}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"; Tasks: desktopicon; Check: not IsRepairMode
Name: "{autodesktop}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"; Check: IsRepairMode

[Registry]
; Auto-start opcional
Root: HKCU; Subkey: "Software\Microsoft\Windows\CurrentVersion\Run"; ValueType: string; ValueName: "BalacopapoUtilidades"; ValueData: """{app}\{#MyAppExeName}"""; Flags: uninsdeletevalue; Tasks: autostart

[Run]
Filename: "{app}\{#MyAppExeName}"; Description: "{cm:LaunchProgram,{#StringChange(MyAppName, '&', '&&')}}"; Flags: nowait postinstall skipifsilent
Filename: "{app}\{#MyAppExeName}"; Parameters: "--post-update"; Flags: nowait postinstall; Check: ShouldAutoLaunchAfterSilentUpdate

[Code]
var
  MaintPage: TWizardPage;
  MaintIntroLabel: TNewStaticText;
  MaintRadioUpdate: TNewRadioButton;
  MaintRadioRepair: TNewRadioButton;
  MaintRadioUninstall: TNewRadioButton;
  MaintDescLabel: TNewStaticText;
  MaintAction: String;
  ExistingInstallDir: String;
  ExistingUninstaller: String;
  HasExistingInstall: Boolean;

function IsPortuguese: Boolean;
begin
  Result := (ActiveLanguage = 'brazilianportuguese');
end;

function IsRepairMode: Boolean;
begin
  Result := HasExistingInstall and (MaintAction = 'repair');
end;

function ShouldAutoLaunchAfterSilentUpdate: Boolean;
begin
  Result := WizardSilent and (ExpandConstant('{param:LAUNCH|0}') = '1');
end;

function StripQuotes(const S: String): String;
begin
  Result := Trim(S);
  if (Length(Result) >= 2) and (Result[1] = '"') and (Result[Length(Result)] = '"') then
    Result := Copy(Result, 2, Length(Result) - 2);
end;

procedure DetectExistingInstall;
var
  RegKey, InstLoc, UninstStr, FallbackDir: String;
begin
  HasExistingInstall := False;
  ExistingInstallDir := '';
  ExistingUninstaller := '';
  RegKey := 'Software\Microsoft\Windows\CurrentVersion\Uninstall\{#MyAppId}_is1';

  if RegQueryStringValue(HKCU, RegKey, 'InstallLocation', InstLoc) then
    ExistingInstallDir := RemoveBackslashUnlessRoot(StripQuotes(InstLoc))
  else if RegQueryStringValue(HKLM, RegKey, 'InstallLocation', InstLoc) then
    ExistingInstallDir := RemoveBackslashUnlessRoot(StripQuotes(InstLoc));

  if RegQueryStringValue(HKCU, RegKey, 'UninstallString', UninstStr) then
    ExistingUninstaller := StripQuotes(UninstStr)
  else if RegQueryStringValue(HKLM, RegKey, 'UninstallString', UninstStr) then
    ExistingUninstaller := StripQuotes(UninstStr);

  if ExistingInstallDir = '' then
  begin
    FallbackDir := ExpandConstant('{localappdata}\Balacopapo Utilidades');
    if FileExists(FallbackDir + '\{#MyAppExeName}') or FileExists(FallbackDir + '\unins000.exe') then
      ExistingInstallDir := FallbackDir;
  end;

  if (ExistingUninstaller = '') and (ExistingInstallDir <> '') and FileExists(ExistingInstallDir + '\unins000.exe') then
    ExistingUninstaller := ExistingInstallDir + '\unins000.exe';

  if (ExistingInstallDir <> '') and (FileExists(ExistingInstallDir + '\{#MyAppExeName}') or FileExists(ExistingUninstaller)) then
    HasExistingInstall := True;
end;

procedure StopRunningApp;
var
  ResultCode: Integer;
begin
  { Encerra instância oculta na bandeja e o worker Node filho (/T) sem afetar outros processos node.exe do sistema. }
  Exec(ExpandConstant('{sys}\taskkill.exe'), '/IM {#MyAppExeName} /T /F', '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
  Sleep(450);
end;

procedure UpdateMaintDescription;
begin
  if MaintRadioRepair.Checked then
  begin
    MaintAction := 'repair';
    if IsPortuguese then
      MaintDescLabel.Caption := 'Verifica e reinstala todos os arquivos do programa, runtime Node e atalhos sem apagar seus perfis, chaves de API ou preferências.'
    else
      MaintDescLabel.Caption := 'Reinstalls all application files, Node runtime, and shortcuts without deleting your profiles, API keys, or settings.';
  end
  else if MaintRadioUninstall.Checked then
  begin
    MaintAction := 'uninstall';
    if IsPortuguese then
      MaintDescLabel.Caption := 'Abre o desinstalador oficial para remover o {#MyAppName} deste computador.'
    else
      MaintDescLabel.Caption := 'Launches the official uninstaller to remove {#MyAppName} from this computer.';
  end
  else
  begin
    MaintAction := 'update';
    if IsPortuguese then
      MaintDescLabel.Caption := 'Instala a versão deste instalador sobre a atual mantendo seus perfis, chaves de API e preferências.'
    else
      MaintDescLabel.Caption := 'Installs this setup version over your existing installation while keeping your profiles, API keys, and settings.';
  end;
end;

procedure OnMaintRadioClick(Sender: TObject);
begin
  UpdateMaintDescription;
end;

procedure InitializeWizard;
var
  TitleText, SubTitleText: String;
begin
  DetectExistingInstall;
  MaintAction := 'update';

  if HasExistingInstall and (ExistingInstallDir <> '') then
    WizardForm.DirEdit.Text := ExistingInstallDir;

  if IsPortuguese then
  begin
    TitleText := 'Manutenção do {#MyAppName}';
    SubTitleText := 'Escolha se deseja atualizar, reparar ou desinstalar a instalação existente.';
  end
  else
  begin
    TitleText := '{#MyAppName} Maintenance';
    SubTitleText := 'Choose whether to update, repair, or uninstall the existing installation.';
  end;

  MaintPage := CreateCustomPage(wpWelcome, TitleText, SubTitleText);

  MaintIntroLabel := TNewStaticText.Create(MaintPage);
  MaintIntroLabel.Parent := MaintPage.Surface;
  MaintIntroLabel.Left := 0;
  MaintIntroLabel.Top := 0;
  MaintIntroLabel.Width := MaintPage.SurfaceWidth;
  MaintIntroLabel.Height := ScaleY(36);
  MaintIntroLabel.WordWrap := True;
  if IsPortuguese then
    MaintIntroLabel.Caption := 'O {#MyAppName} já está instalado neste computador. Selecione a operação desejada abaixo:'
  else
    MaintIntroLabel.Caption := '{#MyAppName} is already installed on this computer. Select an operation below:';

  MaintRadioUpdate := TNewRadioButton.Create(MaintPage);
  MaintRadioUpdate.Parent := MaintPage.Surface;
  MaintRadioUpdate.Left := ScaleX(12);
  MaintRadioUpdate.Top := ScaleY(44);
  MaintRadioUpdate.Width := MaintPage.SurfaceWidth - ScaleX(24);
  MaintRadioUpdate.Height := ScaleY(22);
  if IsPortuguese then
    MaintRadioUpdate.Caption := 'Atualizar instalação (Recomendado)'
  else
    MaintRadioUpdate.Caption := 'Update installation (Recommended)';
  MaintRadioUpdate.Checked := True;
  MaintRadioUpdate.OnClick := @OnMaintRadioClick;

  MaintRadioRepair := TNewRadioButton.Create(MaintPage);
  MaintRadioRepair.Parent := MaintPage.Surface;
  MaintRadioRepair.Left := ScaleX(12);
  MaintRadioRepair.Top := ScaleY(72);
  MaintRadioRepair.Width := MaintPage.SurfaceWidth - ScaleX(24);
  MaintRadioRepair.Height := ScaleY(22);
  if IsPortuguese then
    MaintRadioRepair.Caption := 'Reparar instalação (Reinstalar arquivos e atalhos)'
  else
    MaintRadioRepair.Caption := 'Repair installation (Reinstall files and shortcuts)';
  MaintRadioRepair.OnClick := @OnMaintRadioClick;

  MaintRadioUninstall := TNewRadioButton.Create(MaintPage);
  MaintRadioUninstall.Parent := MaintPage.Surface;
  MaintRadioUninstall.Left := ScaleX(12);
  MaintRadioUninstall.Top := ScaleY(100);
  MaintRadioUninstall.Width := MaintPage.SurfaceWidth - ScaleX(24);
  MaintRadioUninstall.Height := ScaleY(22);
  if IsPortuguese then
    MaintRadioUninstall.Caption := 'Desinstalar o {#MyAppName}'
  else
    MaintRadioUninstall.Caption := 'Uninstall {#MyAppName}';
  MaintRadioUninstall.OnClick := @OnMaintRadioClick;

  MaintDescLabel := TNewStaticText.Create(MaintPage);
  MaintDescLabel.Parent := MaintPage.Surface;
  MaintDescLabel.Left := ScaleX(12);
  MaintDescLabel.Top := ScaleY(136);
  MaintDescLabel.Width := MaintPage.SurfaceWidth - ScaleX(24);
  MaintDescLabel.Height := ScaleY(54);
  MaintDescLabel.WordWrap := True;

  UpdateMaintDescription;
end;

function ShouldSkipPage(PageID: Integer): Boolean;
begin
  Result := False;
  if PageID = wpWelcome then
  begin
    if HasExistingInstall and (not WizardSilent) then
      Result := True;
  end
  else if PageID = MaintPage.ID then
  begin
    if (not HasExistingInstall) or WizardSilent then
      Result := True;
  end
  else if PageID = wpSelectDir then
  begin
    if HasExistingInstall and (ExistingInstallDir <> '') and ((MaintAction = 'update') or (MaintAction = 'repair')) then
      Result := True;
  end;
end;

function NextButtonClick(CurPageID: Integer): Boolean;
var
  ResultCode: Integer;
begin
  Result := True;
  if CurPageID = MaintPage.ID then
  begin
    UpdateMaintDescription;
    if MaintAction = 'uninstall' then
    begin
      if (ExistingUninstaller <> '') and FileExists(ExistingUninstaller) then
      begin
        if Exec(ExistingUninstaller, '', '', SW_SHOW, ewNoWait, ResultCode) then
        begin
          WizardForm.Close;
          Result := False;
          Exit;
        end;
        if IsPortuguese then
          MsgBox('Não foi possível iniciar o desinstalador do {#MyAppName}.', mbError, MB_OK)
        else
          MsgBox('Could not launch the {#MyAppName} uninstaller.', mbError, MB_OK);
      end
      else
      begin
        if IsPortuguese then
          MsgBox('Não foi possível localizar o desinstalador do {#MyAppName}. Selecione Reparar para restaurar a instalação.', mbInformation, MB_OK)
        else
          MsgBox('Could not locate the {#MyAppName} uninstaller. Select Repair to restore the installation.', mbInformation, MB_OK);
      end;
      Result := False;
    end;
  end;
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
begin
  StopRunningApp;
  Result := '';
end;

function InitializeUninstall: Boolean;
begin
  StopRunningApp;
  Result := True;
end;
