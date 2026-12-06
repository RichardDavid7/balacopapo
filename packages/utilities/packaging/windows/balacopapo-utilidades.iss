; Instalador oficial do Balacopapo Utilidades (Windows x64) — Inno Setup 6
; Instala por usuário em %LOCALAPPDATA%\Balacopapo Utilidades (sem UAC e compatível com auto-update silencioso).

#define MyAppName "Balacopapo Utilidades"
#define MyAppVersion "1.3.0"
#define MyAppPublisher "Balacopapo"
#define MyAppURL "https://github.com/RichardDavid7/balacopapo"
#define MyAppExeName "Balacopapo-Utilidades.exe"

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

[Languages]
Name: "brazilianportuguese"; MessagesFile: "compiler:Languages\BrazilianPortuguese.isl"
Name: "english"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"
Name: "autostart"; Description: "Iniciar o Balacopapo Utilidades automaticamente com o Windows"; GroupDescription: "Sistema:"; Flags: unchecked

[Files]
Source: "..\..\..\..\balacopapo-utilidades-windows-x64\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{autoprograms}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"
Name: "{autodesktop}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"; Tasks: desktopicon

[Registry]
; Auto-start opcional
Root: HKCU; Subkey: "Software\Microsoft\Windows\CurrentVersion\Run"; ValueType: string; ValueName: "BalacopapoUtilidades"; ValueData: """{app}\{#MyAppExeName}"""; Flags: uninsdeletevalue; Tasks: autostart

[Run]
Filename: "{app}\{#MyAppExeName}"; Description: "{cm:LaunchProgram,{#StringChange(MyAppName, '&', '&&')}}"; Flags: nowait postinstall skipifsilent
