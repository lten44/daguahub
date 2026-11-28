// 打「便携版」桌面壳：把 Electron 运行时 + 已构建的 server/web + 技能提示词装进一个目录，
// 双击 DAGUA工作台.exe 就能跑，不需要用户装 Node 或 pnpm。
//
// 用法（在 daguahub/ 下）：
//   node scripts/pack-desktop.mjs
//
// 产物：<仓库根>/dist-desktop/DAGUA工作台/
// 说明：这是便携目录，不是安装包；要分发时整目录压缩即可。
import { cpSync, copyFileSync, existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { createRequire } from "node:module";

// 目录布局表与 server / Electron 共用，打包脚本不另拼一套。
const pathLayout = createRequire(import.meta.url)("../apps/shared/path-layout.cjs");

const repo = path.resolve(import.meta.dirname, "..");
const out = path.resolve(repo, "..", "dist-desktop", "DAGUA工作台");
const appDir = path.join(out, "resources", "app");

function log(step) {
  process.stdout.write(`[pack] ${step}\n`);
}

if (existsSync(out)) {
  log(`清理旧产物 ${out}`);
  // 用 PowerShell 删而不是 fs.rmSync：这台机器上 Node 23 的 rmSync 删一万多个文件时
  // 会静默 exit 1（没有异常文本），PowerShell 的 Remove-Item 稳定。
  execFileSync(
    "powershell",
    ["-NoProfile", "-Command", `Remove-Item -LiteralPath '${out.replace(/'/g, "''")}' -Recurse -Force -ErrorAction Stop`],
    { stdio: "inherit" },
  );
}
mkdirSync(appDir, { recursive: true });

// 1. Electron 运行时
const electronDist = path.join(repo, "apps", "desktop", "node_modules", "electron", "dist");
if (!existsSync(path.join(electronDist, "electron.exe"))) {
  throw new Error(`找不到 Electron 运行时：${electronDist}`);
}
log("复制 Electron 运行时");
cpSync(electronDist, out, { recursive: true });
const exeTarget = path.join(out, "DAGUA工作台.exe");
if (existsSync(exeTarget)) rmSync(exeTarget, { force: true });
renameSync(path.join(out, "electron.exe"), exeTarget);

// 2. 壳代码
log("复制 main.cjs / preload.cjs");
copyFileSync(path.join(repo, "apps", "desktop", "main.cjs"), path.join(appDir, "main.cjs"));
// 目录布局表：main.cjs 与 server 共用（打包后位于 resources/app/apps/shared）。
cpSync(path.join(repo, "apps", "shared"), path.join(appDir, "apps", "shared"), { recursive: true });
if (existsSync(path.join(repo, "apps", "desktop", "preload.cjs"))) {
  copyFileSync(path.join(repo, "apps", "desktop", "preload.cjs"), path.join(appDir, "preload.cjs"));
}
writeFileSync(
  path.join(appDir, "package.json"),
  JSON.stringify({ name: "daguahub-desktop", version: "0.3.0", private: true, main: "main.cjs" }, null, 2) + "\n",
  "utf8",
);

// 3. 服务端（含生产依赖，pnpm deploy 会把 workspace 包一起摊平）
// node-linker=hoisted：默认的符号链接布局在便携目录里能用，但一旦被安装包
// （Inno Setup）复制到另一个盘就会变成断链，fastify 直接 MODULE_NOT_FOUND。
// 摊平成实体文件，便携目录与安装目录才是同一份东西。
log("deploy 服务端与生产依赖");
const deployTmp = path.join(appDir, "apps", "server.__deploy");
rmSync(deployTmp, { recursive: true, force: true });
mkdirSync(path.join(appDir, "apps", "server"), { recursive: true });
execFileSync(
  "pnpm",
  ["--filter", "@daguahub/server", "deploy", "--prod", "--config.node-linker=hoisted", deployTmp],
  {
    cwd: repo,
    stdio: "inherit",
    shell: true,
  },
);
// pnpm 的 node_modules 里仍有大量指向 .pnpm store 的符号链接。便携目录可读，
// 但装到别的盘（Inno Setup 复制文件）就成断链。这里 dereference 一次，
// 把链接全部落成实体文件，产物才能随便搬。
log("展开符号链接（dereference）");
cpSync(deployTmp, path.join(appDir, "apps", "server"), { recursive: true, dereference: true });
rmSync(deployTmp, { recursive: true, force: true });

// 4. 前端静态资源
log("复制前端构建产物");
cpSync(path.join(repo, "apps", "web", "dist"), path.join(appDir, "apps", "web", "dist"), { recursive: true });

// 5. 技能提示词（server 用 repoRoot/packages/prompts 解析正文）
log("复制技能提示词");
cpSync(path.join(repo, "packages", "prompts"), path.join(appDir, "packages", "prompts"), { recursive: true });

// 5.1 资源包（工作流 JSON 等）：server 的 resourcesRoot = repoRoot/../resources，
// 打包后就是 resources/app/resources，不复制会让资源中心把工作流包判成缺件。
const resourcesSrc = path.join(repo, "..", "resources");
if (existsSync(resourcesSrc)) {
  log("复制资源包");
  cpSync(resourcesSrc, path.join(appDir, "resources"), { recursive: true });
}

// 6. 图标：仓库根的 dagua.ico 是唯一真源（不在 daguahub/ 里，容易被漏掉）
const iconCandidates = [path.join(repo, "dagua.ico"), path.join(repo, "..", "dagua.ico")];
const icon = iconCandidates.find((candidate) => existsSync(candidate)) || "";
if (icon) {
  log(`复制图标 ${icon}`);
  // resources/dagua.ico 给窗口与托盘（main.cjs 按 APP_ROOT/.. 找它）
  copyFileSync(icon, path.join(out, "resources", "dagua.ico"));
  // exe 同目录再放一份，资源管理器/快捷方式手工指定时好找
  copyFileSync(icon, path.join(out, "dagua.ico"));
} else {
  log("跳过图标：仓库根没有 dagua.ico");
}

// 6.1 exe 文件图标：默认写入 dagua.ico。
// Electron 官方 Windows 二进制本来就没有签名（Get-AuthenticodeSignature 一直是
// NotSigned），改资源不会"丢失"签名，只是让 Windows 每次都当成新的未知程序。
// 用户已经明确要 DAGUA 图标，所以默认开；想保持 Electron 原始二进制时设
// DAGUAHUB_PACK_ICON=0。
if (icon && process.env.DAGUAHUB_PACK_ICON !== "0") {
  const rceditExe = path.join(repo, "apps", "desktop", "node_modules", "rcedit", "bin", "rcedit-x64.exe");
  if (existsSync(rceditExe)) {
    try {
      execFileSync(rceditExe, [
        exeTarget,
        "--set-icon", icon,
        "--set-version-string", "ProductName", "DAGUA 工作台",
        "--set-version-string", "FileDescription", "DAGUA 工作台",
        "--set-version-string", "CompanyName", "DAGUA",
        "--set-version-string", "LegalCopyright", "本地创作工作台",
        "--set-file-version", "0.3.0",
        "--set-product-version", "0.3.0",
      ], { stdio: "pipe" });
      log("已写入 exe 图标与版本信息");
    } catch (error) {
      log(`exe 图标写入失败：${error.message}`);
    }
  } else {
    log("跳过 exe 图标：没有 rcedit（pnpm add -D rcedit --filter @daguahub/desktop）");
  }
}
// 6.2 模型目录指针：便携包在 resources/app 里，推不出仓库的 models/ComfyUI，
// 给用户一个能直接改的文本文件（也可以改用环境变量 DAGUAHUB_MODELS）。
writeFileSync(
  path.join(out, "models-path.txt"),
  [
    "# DAGUA 工作台：ComfyUI 的模型目录，写到 ComfyUI 下 models 这一级（含 diffusion_models 等子目录）。",
    "# 只写一行路径，不写就以本文件所在目录为基准，依次尝试：",
    "#   ./models/ComfyUI",
    "#   ../models/ComfyUI",
    "#   ../../models/ComfyUI",
    "# 环境变量 DAGUAHUB_MODELS 优先于本文件。",
    "",
    `# ${pathLayout.modelsUnder(path.resolve(repo, ".."))}`,
    "",
  ].join("\r\n"),
  "utf8",
);
log("已写入 models-path.txt（模型目录指针）");

// 6.3 便携字体目录：simhei / 微软雅黑 是商业字体，打进安装包再分发属于再分发，
// 所以这里只建空目录 + 说明。首次启动时 server 会从本机系统字体复制一份进来
// （apps/server/src/system/fonts.ts），换盘 / 换机后仍能烧字幕。
const fontsDir = path.join(out, "fonts");
mkdirSync(fontsDir, { recursive: true });
writeFileSync(
  path.join(fontsDir, "放字体在这里.txt"),
  [
    "# 字幕字体目录",
    "#",
    "# 首次启动时软件会自动从本机系统字体（C:\\Windows\\Fonts）复制一份 simhei 到这里，",
    "# 一般不用手动放。想用自己的字体：把任意 .ttf / .ttc 复制进本目录，再设置环境变量",
    "#   DAGUAHUB_FONT=<本目录下的字体文件绝对路径>",
    "# 本目录里的字体只在本机使用，不会被打进安装包（商业字体不得再分发）。",
  ].join("\r\n"),
  "utf8",
);
log("已创建 fonts 目录（字幕字体，首次启动自动从系统字体复制）");


// 7. 自带 Node 运行时：Electron 33 内置 Node 20.18 不支持 node:sqlite（server 需要 Node 22+），
// 所以把打包机上的 node.exe 一起带上，运行时优先用它。
const systemNode = process.env.DAGUAHUB_PACK_NODE || "node";
log("复制自带 Node 运行时");
const nodeDir = path.join(out, "resources", "node");
mkdirSync(nodeDir, { recursive: true });
const bundledNodeExe = path.join(nodeDir, "node.exe");
try {
  const nodeExe = execFileSync(systemNode === "node" ? "where" : "cmd", systemNode === "node" ? ["node"] : ["/c", systemNode], { encoding: "utf8" })
    .split(/\r?\n/).map(s => s.trim()).filter(Boolean)[0];
  copyFileSync(nodeExe, bundledNodeExe);
  log(`自带 node: ${nodeExe}`);
} catch (error) {
  throw new Error(
    `复制自带 Node 失败：${error.message}。` +
      "这个 node.exe 是必需品：Electron 33 内置 Node 20.18 的 require() 读不了 ESM-only 包" +
      "（@fastify/static 依赖 content-disposition 的 ESM 版本会 ERR_REQUIRE_ESM），服务端会秒退。" +
      "装一个 Node 22+ 或用 DAGUAHUB_PACK_NODE 指向 node.exe 再打包。",
  );
}
// 硬性校验：node.exe 必须 ≥ 22。低于 22 时 require(ESM) 不可用，Hub 起来就崩，
// 而这种坏包只有装机用户才会撞上，必须在这里拦住。
{
  const versionText = execFileSync(bundledNodeExe, ["--version"], { encoding: "utf8" }).trim();
  const major = Number.parseInt(versionText.replace(/^v/, "").split(".")[0], 10);
  if (!Number.isFinite(major) || major < 22) {
    throw new Error(
      `自带 Node 版本过低（${versionText}）：服务端需要 Node 22+（require(ESM) 与 node:sqlite）。` +
        "换 Node 22+ 重新打包，或用 DAGUAHUB_PACK_NODE 指定一个 Node 22+ 的 node.exe。",
    );
  }
  log(`自带 node 版本校验通过：${versionText}`);
}

// 7. 去掉 Electron 自带的默认应用，避免 resources/app 与 default_app.asar 同时存在时的歧义
const defaultApp = path.join(out, "resources", "default_app.asar");
if (existsSync(defaultApp)) {
  rmSync(defaultApp, { force: true });
}

log(`完成：${out}`);
log("双击 DAGUA工作台.exe 即可启动（首次启动会在数据目录初始化数据库）。");
