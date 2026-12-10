; Inno Setup script — builds RoadmapPlanner-Setup-<version>.exe from dist\RoadmapPlanner
; Compile with:  set "APP_VERSION=1.0.0" && "C:\Program Files (x86)\Inno Setup 6\ISCC.exe" packaging\installer.iss

#define AppVersion GetEnv("APP_VERSION")
#if AppVersion == ""
  #define AppVersion "0.0.0"
#endif

[Setup]
AppId={{0732BDCD-64D1-4148-8854-D94D7A78899B}
AppName=Roadmap Planner
AppVersion={#AppVersion}
AppPublisher=Faldi Harido Fihan
AppPublisherURL=https://github.com/Falllll/roadmap-planner
DefaultDirName={autopf}\Roadmap Planner
DefaultGroupName=Roadmap Planner
DisableProgramGroupPage=yes
; per-user install by default, so no admin rights are needed
PrivilegesRequired=lowest
PrivilegesRequiredOverridesAllowed=dialog
OutputDir=..\dist
OutputBaseFilename=RoadmapPlanner-Setup-{#AppVersion}
SetupIconFile=..\assets\icon.ico
UninstallDisplayIcon={app}\RoadmapPlanner.exe
Compression=lzma2
SolidCompression=yes
WizardStyle=modern

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"

[Files]
Source: "..\dist\RoadmapPlanner\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{group}\Roadmap Planner"; Filename: "{app}\RoadmapPlanner.exe"
Name: "{autodesktop}\Roadmap Planner"; Filename: "{app}\RoadmapPlanner.exe"; Tasks: desktopicon

[Run]
Filename: "{app}\RoadmapPlanner.exe"; Description: "{cm:LaunchProgram,Roadmap Planner}"; Flags: nowait postinstall skipifsilent
