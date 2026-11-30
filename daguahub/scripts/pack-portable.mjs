// 打「便携版 WebUI」：只装 Node 运行时 + 已构建的 server/web + 技能提示词，
// 不装 Electron、不写注册表、不碰系统盘。解压后双击「启动 DAGUA.cmd」即用，删目录即卸载。
//
// 用法（在 daguahub/ 下）：
//   node scripts/pack-portable.mjs
//
// 产物：<仓库根>/dist-portable/DAGUA工作台-portable/ 与同名 .zip
import { cpSync, copyFileSync, existsSync, mkdirSync, renameSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { createRequire } from "node:module";

const pathLayout = createRequire(import.meta.url)("../apps/shared/path-layout.cjs");

const repo = path.resolve(import.meta.dirname, "..");
const out = path.resolve(repo, "..", "dist-portable", "DAGUA工作台-portable");
const appDir = path.join(out, "app");

function log(step) {
  process.stdout.write(`[portable] ${step}\n`);
}

function rmrf(target) {
  if (!existsSync(target)) return;
  log(`清理旧产物 ${target}`);
  // Node 的 rmSync 在这台机器上删大目录会静默崩溃（0xC0000005），PowerShell 稳定。
  execFileSync(
    "powershell",
    ["-NoProfile", "-Command", `Remove-Item -LiteralPath '${target.replace(/'/g, "''")}' -Recurse -Force -ErrorAction Stop`],
    { stdio: "inherit" },
  );
}

rmrf(out);
mkdirSync(appDir, { recursive: true });

// 1. 服务端（含生产依赖，摊平成实体文件，便携目录可随便搬）
log("deploy 服务端与生产依赖");
const deployTmp = path.join(appDir, "apps", "server.__deploy");
rmrf(deployTmp);
mkdirSync(path.join(appDir, "apps", "server"), { recursive: true });
execFileSync("pnpm", ["--filter", "@daguahub/server", "deploy", "--prod", "--config.node-linker=hoisted", deployTmp], {
  cwd: repo,
  stdio: "inherit",
  shell: true,
});
log("展开符号链接（dereference）");
cpSync(deployTmp, path.join(appDir, "apps", "server"), { recursive: true, dereference: true });
rmrf(deployTmp);

// 2. 前端静态资源 + 技能提示词 + 资源包 + 布局表
log("复制前端构建产物");
cpSync(path.join(repo, "apps", "web", "dist"), path.join(appDir, "apps", "web", "dist"), { recursive: true });
log("复制技能提示词");
cpSync(path.join(repo, "packages", "prompts"), path.join(appDir, "packages", "prompts"), { recursive: true });
const resourcesSrc = path.join(repo, "..", "resources");
if (existsSync(resourcesSrc)) {
  log("复制资源包");
  cpSync(resourcesSrc, path.join(appDir, "resources"), { recursive: true });
}
cpSync(path.join(repo, "apps", "shared"), path.join(appDir, "apps", "shared"), { recursive: true });

// 3. Node 运行时（硬校验 ≥ 22）
const nodeCandidates = [
  process.env.DAGUAHUB_PACK_NODE,
  // 打包机自己跑脚本用的那个 node（只要 ≥22 就能直接带走）
  /node(\.exe)?$/i.test(process.execPath) ? process.execPath : undefined,
  path.join(process.env.LOCALAPPDATA ?? "", "Programs", "nodejs", "node.exe"),
  path.join(process.env.ProgramFiles ?? "", "nodejs", "node.exe"),
  path.join(repo, "..", "bin", "node.exe"),
].filter(Boolean);
const nodeSrc = nodeCandidates.find((file) => existsSync(file));
if (!nodeSrc) {
  throw new Error("找不到 node.exe：设置 DAGUAHUB_PACK_NODE 指向一个 Node 22+ 的 node.exe 再打包。");
}
mkdirSync(path.join(out, "node"), { recursive: true });
copyFileSync(nodeSrc, path.join(out, "node", "node.exe"));
const versionText = execFileSync(nodeSrc, ["--version"], { encoding: "utf8" }).trim();
const major = Number.parseInt(versionText.replace(/^v/, "").split(".")[0], 10);
if (!Number.isFinite(major) || major < 22) {
  throw new Error(`自带 Node 版本过低（${versionText}）：服务端需要 Node 22+（require(ESM) 与 node:sqlite）。`);
}
log(`自带 node：${nodeSrc}（${versionText}）`);

// 4. 数据骨架 + 字体占位 + bin
for (const dir of ["data", "library", "models", "exports", "temp", "logs", "fonts", "bin"]) {
  mkdirSync(path.join(out, dir), { recursive: true });
}
writeFileSync(path.join(out, "fonts", "放字体在这里.txt"), "把 simhei.ttf / msyh.ttc 等字体放进这个目录，字幕烧录会优先用它们。\n", "utf8");

// 5. 启动 / 停止脚本（CRLF，cmd 对 LF 不友好）
const crlf = (text) => text.replace(/\r?\n/g, "\r\n");

const startCmd = crlf(`@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"
set "DAGUAHUB_ROOT=%~dp0"
if "%DAGUAHUB_ROOT:~-1%"=="\\" set "DAGUAHUB_ROOT=%DAGUAHUB_ROOT:~0,-1%"
set "DAGUAHUB_DATA=%DAGUAHUB_ROOT%\\data"
set "DAGUAHUB_LIBRARY=%DAGUAHUB_ROOT%\\library"
set "DAGUAHUB_MODELS=%DAGUAHUB_ROOT%\\models"
set "DAGUAHUB_AUDIO_MODELS=%DAGUAHUB_ROOT%\\models\\audio"
set "DAGUAHUB_EXPORTS=%DAGUAHUB_ROOT%\\exports"
set "DAGUAHUB_RESOURCES=%DAGUAHUB_ROOT%\\app\\resources"
set "COMFY_OUTPUT_DIR=%DAGUAHUB_ROOT%\\library\\generated"
set "DAGUAHUB_OPEN_BROWSER=1"
set "DAGUAHUB_COMFY_DIR=%DAGUAHUB_ROOT%\\ComfyUI_windows_portable"
set "DAGUAHUB_AUDIO_DIR=%DAGUAHUB_ROOT%\\Aixora-Studio"
title DAGUA 工作台 - 关闭此窗口即停止服务
echo.
echo   正在启动 DAGUA 工作台...
echo   数据目录：%DAGUAHUB_ROOT%\\data
echo   就绪后会自动打开浏览器；关闭本窗口（或按 Ctrl+C）即停止服务。
echo.
"%~dp0node\\node.exe" "%~dp0app\\apps\\server\\dist\\index.js"
echo.
echo   服务已退出。按任意键关闭窗口。
pause >nul
`);

const stopCmd = crlf(`@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"
set "PORTFILE=%~dp0data\\hub-port.json"
if not exist "%PORTFILE%" (
  echo 没有找到 %PORTFILE%，服务可能没有在运行。
  echo 如果确认在运行，请直接关闭那个黑色的启动窗口。
  pause
  exit /b 0
)
for /f "usebackq tokens=*" %%p in (\`powershell -NoProfile -Command "(Get-Content -Raw -LiteralPath '%PORTFILE%' | ConvertFrom-Json).pid"\`) do set "HUBPID=%%p"
if "%HUBPID%"=="" (
  echo 读不到 pid，请直接关闭启动窗口。
  pause
  exit /b 0
)
echo 正在结束 DAGUA 工作台（pid=%HUBPID%）...
tasklist /FI "PID eq %HUBPID%" /FO CSV /NH | findstr /I "node.exe" >nul
if errorlevel 1 (
  echo 该 pid 不是 node.exe（可能已退出、被复用）。已忽略，请直接关闭那个黑色的启动窗口。
  del "%PORTFILE%" >nul 2>nul
  pause
  exit /b 0
)
taskkill /PID %HUBPID% /T /F
if errorlevel 1 (
  echo 结束失败：请直接关闭那个黑色的启动窗口。
) else (
  del "%PORTFILE%" >nul 2>nul
  echo 完成。
)
pause
`);

writeFileSync(path.join(out, "启动 DAGUA.cmd"), startCmd, "utf8");
writeFileSync(path.join(out, "停止 DAGUA.cmd"), stopCmd, "utf8");

const readme = `DAGUA 工作台 便携版（WebUI）

用法
  1. 双击「启动 DAGUA.cmd」。
  2. 等控制台出现「DAGUA 工作台已就绪：http://127.0.0.1:xxxx」，浏览器会自动打开；没打开就手动复制这个地址。
  3. 用完关掉那个黑色窗口（或双击「停止 DAGUA.cmd」）即停止服务。

目录
  data/       数据库与会话状态
  library/    成片、资产库、素材中心、回收站
  models/     模型（ComfyUI 权重；音频模型放 models/audio）
  exports/    导出目录
  temp/ logs/ 临时文件与日志
  fonts/      字幕字体（把 simhei.ttf 等放进来）
  app/        程序本体（不要手动改）

可选后端（放这些目录，软件会自动识别）
  ComfyUI_windows_portable/   图像/视频生成
  Aixora-Studio/              配音/音乐/ASR

说明
  - 所有数据都在本文件夹内，不写系统盘、不写注册表。
  - 删除整个文件夹即等于卸载。
  - 端口默认 8765，被占用会自动往后找；实际端口写在 data/hub-port.json。
`;
writeFileSync(path.join(out, "使用说明.txt"), readme, "utf8");

// 6. 打 zip（排除自身）
log("压缩 zip");
const zipPath = `${out}.zip`;
rmrf(zipPath);
execFileSync(
  "powershell",
  [
    "-NoProfile",
    "-Command",
    `Compress-Archive -LiteralPath '${out.replace(/'/g, "''")}' -DestinationPath '${zipPath.replace(/'/g, "''")}' -CompressionLevel Optimal -Force`,
  ],
  { stdio: "inherit" },
);

log(`完成：${out}`);
log(`压缩包：${zipPath}`);
