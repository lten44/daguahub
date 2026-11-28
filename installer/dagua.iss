; DAGUA 工作台安装包（Inno Setup 6）
; 用 ISCC.exe 编译： "C:\Program Files (x86)\Inno Setup 6\ISCC.exe" installer\dagua.iss
;
; 设计取舍：
; - 程序默认装到 %LOCALAPPDATA%\Programs\DAGUA 工作台（不写 Program Files，不需要管理员）；
;   目标位置页可以随便改到别的盘（已实测 E:\ 可装），只是默认值挑了个不用提权的位置。
; - 数据（模型 / 成片 / 素材 / 画布数据库）默认就放在安装文件夹里——装到哪个盘，就落在哪个盘，
;   绿色软件式自包含；安装向导仍可单独指一个大容量数据目录（data-root.txt）。
;   老用户升级：data-root.txt 已存在时沿用旧数据根，绝不覆盖。
; - 卸载：若数据在安装文件夹里，先问一次要不要挪到旁边保留（默认保留）；数据在外部目录时一律不碰。

#define AppName "DAGUA 工作台"
#define AppVersion "0.3.0"
#define AppPublisher "DAGUA"
#define AppExe "DAGUA工作台.exe"
#define SrcDir "..\dist-desktop\DAGUA工作台"

[Setup]
AppId={{8F2A6C51-4D2E-4B7A-9C1E-2D5B7E9A3C10}
AppName={#AppName}
AppVersion={#AppVersion}
AppPublisher={#AppPublisher}
DefaultDirName={localappdata}\Programs\DAGUA 工作台
DefaultGroupName=DAGUA 工作台
DisableProgramGroupPage=yes
; 目标位置页必须显示，且任意盘都可选（不写死 C 盘）
DisableDirPage=no
AllowRootDirectory=no
OutputDir=output
OutputBaseFilename=DAGUA工作台-{#AppVersion}-setup
SetupIconFile=..\dagua.ico
; 装完最后一页直接把「东西放哪」摊给用户，不用去翻 README
InfoAfterFile=resources\资源放哪.txt
UninstallDisplayIcon={app}\{#AppExe}
Compression=lzma2/max
SolidCompression=yes
WizardStyle=modern
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
; lowest = 不弹 UAC，因此只能写用户可写目录；想装到 Program Files 请改用 highest 重新编译
PrivilegesRequired=lowest
MinVersion=10.0

[Languages]
; 6.x 自带简体中文，别再用 compiler:Default.isl（那是英文）
Name: "chinesesimplified"; MessagesFile: "compiler:Languages\ChineseSimplified.isl"

[Messages]
; 目标位置页：把「可以装到别的盘」写清楚，避免以为只能装 C 盘
SelectDirLabel3=安装程序将把 [name] 装到下面的文件夹。%n%n模型、成片、素材默认也放这个文件夹（装在哪个盘就落在哪个盘）；下一步也可以单独指一个大容量目录。%n%n想装到别的盘，点「浏览」换一个即可，例如 D:\DAGUA工作台——任意一个盘都行。

[Tasks]
Name: "desktopicon"; Description: "在桌面创建快捷方式"; GroupDescription: "快捷方式："; Flags: checkedonce

[Files]
Source: "{#SrcDir}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs
; 同一份说明也留在安装目录，之后随时能打开
Source: "resources\资源放哪.txt"; DestDir: "{app}"; Flags: ignoreversion

[Icons]
Name: "{group}\{#AppName}"; Filename: "{app}\{#AppExe}"
Name: "{group}\资源放哪（模型·素材·成片）"; Filename: "{app}\资源放哪.txt"
Name: "{group}\卸载 {#AppName}"; Filename: "{uninstallexe}"
Name: "{autodesktop}\{#AppName}"; Filename: "{app}\{#AppExe}"; Tasks: desktopicon

[Run]
Filename: "{app}\{#AppExe}"; Description: "现在启动 {#AppName}"; Flags: nowait postinstall skipifsilent

[UninstallDelete]
; 只清自己写的指针文件；数据目录一律不动。
Type: files; Name: "{app}\data-root.txt"

[Code]
var
  DataRootPage: TInputDirWizardPage;

procedure InitializeWizard;
begin
  DataRootPage := CreateInputDirPage(
    wpSelectDir,
    '数据目录',
    '数据放在哪？',
    '默认：跟程序放同一个文件夹（装到哪个盘，模型、成片、素材就落在哪个盘；卸载时会先问你要不要保留数据）。' + #13#10 +
    '也可以单独指一个大容量目录（可以和程序不同盘）：library\（成片、资产库、素材中心）、models\ComfyUI\（模型）、data\（画布数据库）都会建在它下面。' + #13#10 +
    '装完后想换盘：编辑安装目录下的 data-root.txt，只写一行绝对路径，重启即生效。',
    False,
    '选择数据目录');
  DataRootPage.Add('数据目录：');
  // 默认值在 CurPageChanged 里填（那时才知道装到哪）；静默安装时留空 → ssPostInstall 兜底用安装目录。
  DataRootPage.Values[0] := '';
end;

procedure CurPageChanged(CurPageID: Integer);
begin
  if CurPageID = DataRootPage.ID then
  begin
    if DataRootPage.Values[0] = '' then
      DataRootPage.Values[0] := WizardDirValue();
  end;
end;

function NextButtonClick(CurPageID: Integer): Boolean;
begin
  Result := True;
  if CurPageID = DataRootPage.ID then
  begin
    if DataRootPage.Values[0] = '' then
      DataRootPage.Values[0] := WizardDirValue();
    if not ForceDirectories(DataRootPage.Values[0]) then
    begin
      MsgBox('这个目录建不出来，换一个能写的路径。', mbError, MB_OK);
      Result := False;
    end;
  end;
end;

procedure CurStepChanged(CurStep: TSetupStep);
var
  Root: String;
  Existing: AnsiString;
begin
  if CurStep = ssInstall then
  begin
    // 上次安装被强杀时会留下 is-*.tmp 残骸，装之前清一次。
    DelTree(ExpandConstant('{app}\is-*.tmp'), False, True, False);
  end;
  if CurStep = ssPostInstall then
  begin
    // 老用户升级：data-root.txt 已存在时沿用旧数据根，不覆盖、不迁移。
    // 但只认「还在用」的目录：文件里指向的路径已经不存在（老版安装写死了开发库
    // E:\Daguahub，用户把那个文件夹删了），或者那里连 library / models / data
    // 一个都没有（等于空壳），就丢弃旧值，回到「数据根 = 安装目录」。
    // \daguahub 是老版数据目录名，留着认得出老安装。
    Root := '';
    if LoadStringFromFile(ExpandConstant('{app}\data-root.txt'), Existing) then
    begin
      Existing := Trim(Existing);
      if (Existing <> '') and DirExists(Existing) then
      begin
        if DirExists(Existing + '\library') or DirExists(Existing + '\models') or DirExists(Existing + '\data') or DirExists(Existing + '\daguahub') then
          Root := Existing;
      end;
    end;
    if Root = '' then
    begin
      Root := DataRootPage.Values[0];
      if Root = '' then
        Root := WizardDirValue();
      // ANSI 只是引导值：应用端读不了会按安装目录自愈重写 UTF-8（见 main.cjs resolveDataRoot）。
      if not SaveStringToFile(ExpandConstant('{app}\data-root.txt'), Root, False) then
        MsgBox('写 data-root.txt 失败，启动后可以在安装目录手动补一个。', mbInformation, MB_OK);
    end;
    ForceDirectories(Root + '\library');
    ForceDirectories(Root + '\models\ComfyUI');
    ForceDirectories(Root + '\data');
    // 02/03/04 三个快捷方式指向的子目录也当场建好：
    // 否则装完到首次启动之间点开会报「路径不存在」。
    ForceDirectories(Root + '\library\generated');
    ForceDirectories(Root + '\library\assets');
    ForceDirectories(Root + '\library\catalog');
    // 安装目录里放数据目录的快捷方式：用户点开安装文件夹就能直达，不用记路径。
    // CreateShellLink 参数序：lnk 路径、描述(悬停提示)、目标、参数、工作目录、图标、图标序号。
    CreateShellLink(ExpandConstant('{app}\01-模型库.lnk'), '模型权重都在这里', Root + '\models\ComfyUI', '', '', '', 0, SW_SHOWNORMAL);
    CreateShellLink(ExpandConstant('{app}\02-成片.lnk'), 'ComfyUI 生成的成片', Root + '\library\generated', '', '', '', 0, SW_SHOWNORMAL);
    CreateShellLink(ExpandConstant('{app}\03-资产库.lnk'), '上传与收藏的资产', Root + '\library\assets', '', '', '', 0, SW_SHOWNORMAL);
    CreateShellLink(ExpandConstant('{app}\04-素材中心.lnk'), '素材中心下载的素材', Root + '\library\catalog', '', '', '', 0, SW_SHOWNORMAL);
    CreateShellLink(ExpandConstant('{app}\05-数据根目录.lnk'), '整个数据目录（含画布数据库）', Root, '', '', '', 0, SW_SHOWNORMAL);
  end;
end;

// 卸载：数据若在安装文件夹里（自包含模式），删 {app} 前先问一次要不要挪出去保留。
// 静默卸载 /VERYSILENT 不弹框，默认保留（SuppressibleMsgBox 静默时返回 IDYES）。
// 数据根在外部目录（data-root.txt 指向别处）时，这里检测不到数据目录，一律不碰。
procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
var
  AppDir, BackupDir: String;
  ResultCode: Integer;
begin
  if CurUninstallStep = usUninstall then
  begin
    // 卸载前先把程序本体（连同它拉起的 Hub 子进程）收掉：
    // 程序还开着时 {app} 里的 exe 被占用，卸载会留一堆删不掉的文件——这是「卸不干净」最常见的一种。
    // /T 连带子进程（resources\node\node.exe 是它的孩子）；只认这个 exe 名，不碰别的 node。
    Exec('taskkill.exe', '/F /T /IM "' + ExpandConstant('{#AppExe}') + '"', '',
      SW_HIDE, ewWaitUntilTerminated, ResultCode);

    AppDir := ExpandConstant('{app}');
    if (DirExists(AppDir + '\models') or DirExists(AppDir + '\library') or DirExists(AppDir + '\data') or DirExists(AppDir + '\daguahub')) then
    begin
      if SuppressibleMsgBox(
           '安装文件夹里还有你的模型 / 成片 / 画布数据。' + #13#10 +
           '卸载前把它们挪到旁边的「xxx-数据备份」文件夹保留吗？' + #13#10 + #13#10 +
           '选「否」就随程序一起删除。',
           mbConfirmation, MB_YESNO, IDYES) = IDYES then
      begin
        BackupDir := AppDir + '-数据备份';
        // 备份目录已存在（重装后再卸一次）时加时间戳，避免 RenameFile 撞名。
        // GetDateTimeString 的第 2/3 个参数是 Char，传 '' 会在运行时抛 Type Mismatch
        // （卸载直接失败、什么都不删）——必须传 #0 表示不要分隔符。
        if DirExists(BackupDir) then
          BackupDir := BackupDir + '-' + GetDateTimeString('yyyymmddhhnnss', #0, #0);
        ForceDirectories(BackupDir);
        if DirExists(AppDir + '\models') then RenameFile(AppDir + '\models', BackupDir + '\models');
        if DirExists(AppDir + '\library') then RenameFile(AppDir + '\library', BackupDir + '\library');
        if DirExists(AppDir + '\data') then RenameFile(AppDir + '\data', BackupDir + '\data');
        // 0.2.1 及以前的数据目录名，老安装卸载时也要跟着搬走。
        if DirExists(AppDir + '\daguahub') then RenameFile(AppDir + '\daguahub', BackupDir + '\daguahub');
        SuppressibleMsgBox('数据已挪到：' + BackupDir, mbInformation, MB_OK, IDOK);
      end;
    end;
    Exit;
  end;

  if CurUninstallStep = usPostUninstall then
  begin
    // Electron 的 userData（窗口状态 / 缓存 / Local Storage / 日志）不在安装目录里，
    // 不删就会留一个 %APPDATA%\DaguahubDesktop，用户看到「还有文件夹」以为没卸干净。
    // 这里面只有缓存和窗口状态，画布与素材都在数据目录（data / library），删掉无损。
    DelTree(ExpandConstant('{userappdata}\DaguahubDesktop'), True, True, True);
    DelTree(ExpandConstant('{localappdata}\DaguahubDesktop'), True, True, True);
    // 0.2.1 及以前 Electron 用的默认目录名（setName 之前建出来的）
    DelTree(ExpandConstant('{userappdata}\DAGUA 工作台'), True, True, True);
    DelTree(ExpandConstant('{userappdata}\daguahub'), True, True, True);
    DelTree(ExpandConstant('{userappdata}\Daguahub'), True, True, True);

    // 安装目录里的 5 个数据入口快捷方式和应用自己写的 .shortcut-root 标记：
    // 它们不是 [Files] 装进去的，Inno 不追踪，不显式删就会留下一个「看着还有东西」的空壳文件夹，
    // 用户同样会认为没卸干净。只删这几个具名文件；RemoveDir 只在目录已空时才成功，
    // 用户自己往安装目录里放的东西不会被误删。
    DeleteFile(ExpandConstant('{app}\01-模型库.lnk'));
    DeleteFile(ExpandConstant('{app}\02-成片.lnk'));
    DeleteFile(ExpandConstant('{app}\03-资产库.lnk'));
    DeleteFile(ExpandConstant('{app}\04-素材中心.lnk'));
    DeleteFile(ExpandConstant('{app}\05-数据根目录.lnk'));
    DeleteFile(ExpandConstant('{app}\.shortcut-root'));
    RemoveDir(ExpandConstant('{app}'));
    Exit;
  end;
end;
