// DAGUA 工作台桌面外壳主进程。
// 职责：单实例 → 复用或拉起本机 Hub（apps/server/dist/index.js）→ 健康检查 → 载入界面
//       → 托盘常驻 → 退出时停自己拉起的 Hub。所有诊断写进 userData/logs/main.log。
//
// 注意：本文件含中文，只允许用能保证 UTF-8 的编辑器修改（PowerShell 5.1 的
// Get-Content/Set-Content 会按 ANSI 解码后再写回，把中文变成乱码并破坏字符串边界）。

// 最早的落地日志：GUI 进程里 stdout 会被系统丢弃，启动期的问题只能看文件。
// 引导阶段用环境变量 DAGUAHUB_DESKTOP_BOOT_LOG 指定路径，便于排障。
const bootLogPath = process.env.DAGUAHUB_DESKTOP_BOOT_LOG || "";

function bootLog(step) {
  if (!bootLogPath) return;
  try {
    require("node:fs").appendFileSync(bootLogPath, `${new Date().toISOString()} ${step}\n`);
  } catch {
    /* 排障日志失败不影响启动 */
  }
}

bootLog("main.cjs start");

const { app, BrowserWindow, Menu, Tray, dialog, ipcMain, nativeImage, session, shell } = require("electron");
bootLog("electron loaded");

const { spawn, spawnSync } = require("node:child_process");
const fs = require("node:fs");
const http = require("node:http");
const net = require("node:net");
const path = require("node:path");
const crypto = require("node:crypto");

// 目录布局的唯一事实来源：与服务端共用 apps/shared/path-layout.cjs（服务端经 src/paths.ts 派生）。
// 两个进程过去各自拼 <根>/library/catalog、<根>/models/audio，改一处忘另一处就会出现
// 「托盘快捷方式指向 A、服务端读 B」。此后 Electron 侧不再新增拼接，只从这张表取值。
// 仓库模式 main.cjs 在 apps/desktop/，便携包在 resources/app/，两处相对位置不同，按候选找。
const pathLayout = (() => {
  const candidates = [
    path.join(__dirname, "..", "shared", "path-layout.cjs"),
    path.join(__dirname, "apps", "shared", "path-layout.cjs"),
  ];
  for (const file of candidates) {
    if (fs.existsSync(file)) return require(file);
  }
  // 缺这个文件说明打包漏了 apps/shared：直接报错比带着错的路径启动安全
  // （历史事故就是静默用了错的根，建出「孪生目录」）。
  throw new Error(`找不到共享目录布局 path-layout.cjs，候选：${candidates.join(" 或 ")}`);
})();
bootLog(`path-layout loaded`);

// ---------------------------------------------------------------- 常量与路径

const APP_ID = "com.dagua.workbench";
const APP_TITLE = "DAGUA 工作台";
const DEFAULT_PORT = Number(process.env.DAGUAHUB_PORT || 8765) || 8765;
// 端口被别的程序占用时，往后最多再试这么多号（8765→8766→…），全部失败才报错。
const PORT_SCAN_LIMIT = 30;
const DEV_URL = process.env.DAGUAHUB_WEB_URL || "http://127.0.0.1:5173";
const HEALTH_TIMEOUT_MS = 90000;
const HEALTH_INTERVAL_MS = 600;
// 连续这么多次探测到「端口上有东西但不是我们的 Hub」，就立刻失败，不再等满 90 秒。
const PROBE_FATAL_ATTEMPTS = 3;
const LOG_MAX_BYTES = 5 * 1024 * 1024;

// 打包后的目录结构和仓库不一样：
//   仓库：  daguahub/apps/desktop/main.cjs  → APP_ROOT 要上退两级到 daguahub/
//   便携包：DAGUA工作台/resources/app/main.cjs → APP_ROOT 就是 resources/app（apps/server 就在它下面）
// 用「apps/server/dist/index.js 是否就在同级」来判断，避免多套环境变量。
const REPO_ROOT = path.resolve(__dirname, "..", "..");
const PACKAGED_ROOT = __dirname;
const PACKAGED = fs.existsSync(path.join(PACKAGED_ROOT, "apps", "server", "dist", "index.js"));

// 便携根：这个软件所有会写的东西都必须落在它下面（data/library/models/logs/temp），
// 不许写 %APPDATA%、%LOCALAPPDATA%、注册表、系统临时目录。
//   便携包：DAGUA工作台/resources/app/main.cjs → 上退两级 = DAGUA工作台
//   仓库：  daguahub/apps/desktop/main.cjs     → 上退一级 = 仓库根（套件根）
// 允许用 DAGUAHUB_ROOT 显式覆盖（用户把程序放到别的盘、或安装器指定）。
const PORTABLE_ROOT = (() => {
  const fromEnv = (process.env.DAGUAHUB_ROOT || "").trim();
  if (fromEnv) return path.resolve(fromEnv);
  return PACKAGED ? path.resolve(PACKAGED_ROOT, "..", "..") : path.resolve(REPO_ROOT, "..");
})();
// 服务端、ffmpeg 解析、字体候选都读这个变量；必须在 spawn 之前就设好。
process.env.DAGUAHUB_ROOT ||= PORTABLE_ROOT;
bootLog(`portable-root=${PORTABLE_ROOT}`);
const APP_ROOT = PACKAGED ? PACKAGED_ROOT : REPO_ROOT;
const SERVER_DIR = path.join(APP_ROOT, "apps", "server");
const SERVER_ENTRY = path.join(SERVER_DIR, "dist", "index.js");
// 图标可能在不同的位置：便携包是 resources/dagua.ico（APP_ROOT 的上一级），
// 仓库模式是 daguahub/ 的上一级（仓库根）。按顺序取第一个真实存在的，
// 找不到时留空字符串，让 Electron 用可执行文件自带的图标。
const TRAY_ICON = [
  path.join(path.resolve(APP_ROOT, ".."), "dagua.ico"),
  path.join(APP_ROOT, "dagua.ico"),
  path.join(process.resourcesPath || "", "dagua.ico"),
].find((candidate) => candidate && fs.existsSync(candidate)) || "";

bootLog(`paths root=${APP_ROOT} entry=${SERVER_ENTRY} icon=${TRAY_ICON}`);

const isDev = process.argv.includes("--dev");
const wantDevtools = process.argv.includes("--devtools");

// ---------------------------------------------------------------- 运行时状态

let mainWindow = null;
let splashWindow = null;
let tray = null;
let hubChild = null;      // 只有“我自己拉起的 Hub”才在这个变量里
let hubOwned = false;     // 本次运行是否由我启动 Hub
let hubUrl = "";
let quitting = false;

// ---------------------------------------------------------------- 日志

let logStream = null;
let logBytes = 0;
// 便携版从资源管理器双击时没有控制台，stdout 管道随时可能断。
// 一旦断开就不能再写：write 会 emit EPIPE，进了 uncaughtException 又调 log()，
// 就会变成"报错→记日志→再报错"的死循环，主进程卡死、窗口永远停在启动页。
let stdioBroken = false;

function writeStdio(text) {
  if (stdioBroken) return;
  try {
    process.stdout.write(text);
  } catch {
    stdioBroken = true;
  }
}

// 崩溃处理器专用：只写文件，绝不碰 stdout。
function logFileOnly(scope, message) {
  const line = `${new Date().toISOString()} [${scope}] ${message}`;
  try {
    bootLog(`log ${scope}: ${String(message).slice(0, 200)}`);
  } catch {
    /* 忽略 */
  }
  if (!logStream) return;
  try {
    logStream.write(`${line}\n`);
  } catch {
    /* 日志失败不能影响主流程 */
  }
}

function logDir() {
  return path.join(app.getPath("userData"), "logs");
}

function logFile() {
  return path.join(logDir(), "main.log");
}

function initLog() {
  try {
    fs.mkdirSync(logDir(), { recursive: true });
    const file = logFile();
    if (fs.existsSync(file)) {
      const size = fs.statSync(file).size;
      if (size > LOG_MAX_BYTES) {
        fs.renameSync(file, `${file}.1`);
      } else {
        logBytes = size;
      }
    }
    logStream = fs.createWriteStream(file, { flags: "a" });
  } catch (error) {
    logStream = null;
    try {
      process.stderr.write(`[desktop] 日志打不开：${error?.message || error}\n`);
    } catch {
      /* 连 stderr 都没有，也不能倒在这里 */
    }
  }
  // 管道断开（EPIPE）走的是 stream 的 error 事件，没人监听就变 uncaughtException。
  for (const stream of [process.stdout, process.stderr]) {
    stream.on("error", () => {
      stdioBroken = true;
    });
  }
}

function log(scope, message) {
  const line = `${new Date().toISOString()} [${scope}] ${message}`;
  writeStdio(`${line}\n`);
  bootLog(`log ${scope}: ${String(message).slice(0, 200)}`);
  if (!logStream) return;
  try {
    logStream.write(`${line}\n`);
    logBytes += Buffer.byteLength(line) + 1;
    if (logBytes > LOG_MAX_BYTES) {
      logStream.end();
      logStream = null;
      logBytes = 0;
      const file = logFile();
      try {
        fs.renameSync(file, `${file}.1`);
      } catch {
        /* 忽略滚动失败 */
      }
      logStream = fs.createWriteStream(file, { flags: "a" });
    }
  } catch {
    /* 日志失败不能影响主流程 */
  }
}

// ---------------------------------------------------------------- 简单 JSON 存储

function stateFile(name) {
  return path.join(app.getPath("userData"), name);
}

function readJson(name, fallback) {
  try {
    const raw = fs.readFileSync(stateFile(name), "utf8");
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function writeJson(name, value) {
  try {
    fs.mkdirSync(path.dirname(stateFile(name)), { recursive: true });
    fs.writeFileSync(stateFile(name), JSON.stringify(value, null, 2), "utf8");
  } catch (error) {
    log("state", `写入 ${name} 失败：${error?.message || error}`);
  }
}

// ---------------------------------------------------------------- HTTP 探测

function requestJson(url, { method = "GET", timeoutMs = 4000, body } = {}) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? null : Buffer.from(JSON.stringify(body), "utf8");
    const req = http.request(
      url,
      {
        method,
        headers: payload ? { "content-type": "application/json", "content-length": payload.length } : undefined,
        timeout: timeoutMs,
      },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          let parsed = null;
          try {
            parsed = text ? JSON.parse(text) : null;
          } catch {
            parsed = null;
          }
          resolve({ status: res.statusCode || 0, body: parsed, text });
        });
      },
    );
    req.on("timeout", () => req.destroy(new Error("timeout")));
    req.on("error", reject);
    if (payload) req.write(payload);
    req.end();
  });
}

// 最近一次探测失败的原因：超时报错时写进日志，省得下一个人只能看到「没有就绪」。
let lastProbeError = "";
// 本次 spawn 期望的进程身份：/api/health 回显的 bootId 必须与它一致，才算「我们自己的 Hub」。
let expectedBootId = "";
// 实际使用的端口（可能不是 8765，被占用时会往后找）。
let resolvedPort = 0;

/**
 * 探测 /api/health，返回 { health, kind }：
 *   ok      自家 Hub 已就绪（bootId 匹配；服务端是旧版、不返回 bootId 时也按 ok 处理）
 *   foreign 端口上有 HTTP 服务但不是自家 Hub（404 / 非 JSON / bootId 不匹配）→ 立刻判定冲突
 *   down    连不上（还没起来）
 *   unknown 其它异常（超时等）
 * 这一层是修 GitHub issue #1 的关键：以前 404 只会被记进日志再重试 90 秒。
 */
async function probeHealth(baseUrl, timeoutMs = 1500) {
  let res;
  try {
    res = await requestJson(`${baseUrl}/api/health`, { timeoutMs });
  } catch (error) {
    lastProbeError = (error && error.message) || String(error);
    return { health: null, kind: "down" };
  }
  if (res.status === 200 && res.body && res.body.ok) {
    if (expectedBootId && res.body.bootId && res.body.bootId !== expectedBootId) {
      lastProbeError = `端口上是另一个实例（bootId ${String(res.body.bootId).slice(0, 8)} ≠ 期望 ${expectedBootId.slice(0, 8)}）`;
      return { health: null, kind: "foreign" };
    }
    return { health: res.body, kind: "ok" };
  }
  lastProbeError = `HTTP ${res.status} ${String(res.text || "").slice(0, 200)}`;
  return { health: null, kind: res.status === 404 ? "foreign" : "unknown" };
}

/** 端口上有没有人在监听（TCP 能连上就算被占用）。 */
function portBusy(port, timeoutMs = 700) {
  return new Promise((resolve) => {
    const socket = net.connect({ host: "127.0.0.1", port });
    let settled = false;
    const done = (busy) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(busy);
    };
    socket.setTimeout(timeoutMs);
    socket.once("connect", () => done(true));
    socket.once("timeout", () => done(false));
    socket.once("error", () => done(false));
  });
}

/** 从 preferred 开始找一个空闲端口；找不到返回 0。 */
async function pickPort(preferred) {
  for (let offset = 0; offset < PORT_SCAN_LIMIT; offset += 1) {
    const port = preferred + offset;
    if (port > 65535) break;
    if (!(await portBusy(port))) {
      if (offset > 0) log("hub", `端口 ${preferred} 被占用，改用 ${port}`);
      return port;
    }
    log("hub", `端口 ${port} 已被占用，试 ${port + 1}`);
  }
  return 0;
}

/** 尽力查出占端口的进程名（Windows：netstat -ano + tasklist），失败返回空串。 */
function describePortHolder(port) {
  if (process.platform !== "win32") return "";
  try {
    const out = spawnSync("netstat", ["-ano", "-p", "tcp"], { encoding: "utf8", windowsHide: true, timeout: 5000 });
    const line = String(out.stdout || "")
      .split(/\r?\n/)
      .find((row) => new RegExp(`:${port}\\s`).test(row) && /LISTENING/i.test(row));
    if (!line) return "";
    const pid = line.trim().split(/\s+/).pop();
    if (!pid) return "";
    const task = spawnSync("tasklist", ["/FI", `PID eq ${pid}`, "/FO", "CSV", "/NH"], { encoding: "utf8", windowsHide: true, timeout: 5000 });
    const name = String(task.stdout || "").split(",")[0].replace(/"/g, "").trim();
    return name ? `${name}（pid ${pid}）` : `pid ${pid}`;
  } catch {
    return "";
  }
}

/** 给用户看的端口冲突说明：谁占了、怎么关、怎么换端口。 */
function portConflictMessage(port) {
  const holder = describePortHolder(port);
  const top = Math.min(port + PORT_SCAN_LIMIT - 1, 65535);
  return [
    `端口 ${port} 被其它程序占用了${holder ? `：${holder}` : ""}。`,
    `常见原因是本机别的服务（数据库、代理、开发服务器）先占了这个号，跟 ${APP_TITLE} 本身无关。`,
    "",
    `办法一：关掉占用该端口的程序，再重新打开 ${APP_TITLE}。`,
    `办法二：换个端口启动，在命令行执行：`,
    `    set DAGUAHUB_PORT=8766`,
    `    "DAGUA工作台.exe"`,
    `（还会自动往后找空闲端口，走到这一步说明 ${port}–${top} 都被占用了。）`,
    "",
    `排查用：netstat -ano | findstr :${port}  →  tasklist /FI "PID eq <上面的PID>"`,
    `端口来源：${process.env.DAGUAHUB_PORT ? "环境变量 DAGUAHUB_PORT" : "默认值 8765"}`,
  ].join("\n");
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// ---------------------------------------------------------------- Hub 生命周期

function resolveNodeBinary() {
  const candidates = [];
  if (process.env.DAGUAHUB_NODE) candidates.push(process.env.DAGUAHUB_NODE);
  if (process.env.ProgramFiles) candidates.push(path.join(process.env.ProgramFiles, "nodejs", "node.exe"));
  if (process.env["ProgramFiles(x86)"]) candidates.push(path.join(process.env["ProgramFiles(x86)"], "nodejs", "node.exe"));
  if (process.env.LOCALAPPDATA) candidates.push(path.join(process.env.LOCALAPPDATA, "Programs", "nodejs", "node.exe"));
  for (const candidate of candidates) {
    if (candidate && fs.existsSync(candidate)) return candidate;
  }
  // 退回到 PATH 上的 node
  const probe = spawnSync(process.platform === "win32" ? "where" : "which", ["node"], { encoding: "utf8" });
  if (probe.status === 0) {
    const first = String(probe.stdout || "")
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)[0];
    if (first && fs.existsSync(first)) return first;
  }
  return null;
}

// 便携包的模型目录：优先读 exe 目录下的 models-path.txt（一行路径，可写 # 注释），
// 没有再按常见位置探测。仓库模式的 models 在 daguahub/../models/ComfyUI，
// 便携包（resources/app/...）推导不出这个位置，所以必须显式找。
function resolveModelsDir(appDir) {
  const configPath = path.join(appDir, "models-path.txt");
  try {
    const line = fs.readFileSync(configPath, "utf8")
      .split(/\r?\n/)
      .map((text) => text.trim())
      .find((text) => text && !text.startsWith("#"));
    if (line && fs.existsSync(line)) return line;
  } catch {
    /* 没有配置文件就按候选位置找 */
  }
  return [
    pathLayout.modelsUnder(appDir),
    pathLayout.modelsUnder(path.resolve(appDir, "..")),
    pathLayout.modelsUnder(path.resolve(appDir, "..", "..")),
  ].find((candidate) => fs.existsSync(candidate)) || "";
}

// 数据根目录：安装版写在安装目录的 data-root.txt 里（library / models / data 都在它下面）。
// 仓库模式就是仓库根。托盘菜单和「打开某个目录」都从这里派生，避免再去拼 APP_ROOT/data 这种不存在的路径。
let dataRootDir = "";
// 读 data-root.txt：安装器写的是 UTF-8；用户用记事本另存的可能是 GBK(ANSI)。
// 先按 UTF-8 解并剥 BOM；出现替换符再按 GBK 解；两边都拿不到干净路径就交给
// resolveDataRoot 的回落（安装目录本身）——含 U+FFFD 的乱码路径绝不能当数据根用。
function readDataRootFile(file) {
  const raw = fs.readFileSync(file);
  const utf8 = raw.toString("utf8").replace(/^\uFEFF/, "");
  if (!utf8.includes("\uFFFD")) return { text: utf8, legacyEncoding: false };
  try {
    const { TextDecoder } = require("util");
    const gbk = new TextDecoder("gbk").decode(raw).replace(/^\uFEFF/, "");
    // Inno 的 SaveStringToFile 只能写 ANSI，所以安装器写出来的是 GBK。
    // 这里能解出来就把 legacyEncoding 带上去，让调用方顺手规范成 UTF-8，
    // 免得别的工具（dev 启动脚本、记事本）按 UTF-8 读出乱码。
    if (!gbk.includes("\uFFFD")) return { text: gbk, legacyEncoding: true };
  } catch {
    /* 无 GBK 解码能力时，把乱码串交回调用方拒掉 */
  }
  return { text: utf8, legacyEncoding: false };
}
function resolveDataRoot() {
  if (dataRootDir) return dataRootDir;
  let needRewrite = false;
  let rewriteReason = "";
  try {
    const rootFile = path.resolve(PACKAGED_ROOT, "..", "..", "data-root.txt");
    if (fs.existsSync(rootFile)) {
      const decoded = readDataRootFile(rootFile);
      const root = decoded.text.split(/\r?\n/).map((line) => line.trim()).find(Boolean);
      // 含替换符 = 编码解坏了（GBK 文件遇上无 GBK 能力的运行时）。宁可用安装目录，
      // 也不能把「D:\DAGUA\uFFFD\uFFFD 台-…」这种乱码路径当数据根（0.2.1 实测会建出孪生目录）。
      if (!root) {
        needRewrite = true;
        rewriteReason = "内容为空";
      } else if (root.includes("\uFFFD")) {
        needRewrite = true;
        rewriteReason = "编码解坏";
      } else if (!fs.existsSync(root)) {
        // 文件里写着一个已经不存在的目录（老安装指向开发库 E:\Daguahub，用户把它删了）。
        // 绝不能拿它当数据根：下面 ensureDataSkeleton 会把这个空壳目录重新建出来，
        // 用户就会看到「删了又长回来、快捷方式还指向它」。
        needRewrite = true;
        rewriteReason = "指向的目录已不存在";
      } else {
        dataRootDir = root;
        // 老安装器写的是 ANSI/GBK：值是对的，顺手规范成 UTF-8（不改目录，只改编码），
        // 避免 dev 启动脚本之类按 UTF-8 读出去变乱码。
        if (decoded.legacyEncoding && PACKAGED) {
          try {
            fs.writeFileSync(rootFile, root + "\r\n", "utf8");
            log("tray", `data-root.txt 是 ANSI/GBK，已规范成 UTF-8：${root}`);
          } catch (error) {
            log("tray", `data-root.txt 规范成 UTF-8 失败：${error && error.message}`);
          }
        }
      }
    } else if (PACKAGED) { needRewrite = true; rewriteReason = "文件缺失"; }
    if (needRewrite && PACKAGED) {
      // 自愈：把安装目录（回落值）用 UTF-8 重写回 data-root.txt，老 GBK / 过期安装首启即修复，
      // 后续启动直接读到干净路径，不再走兼容分支。
      const fallback = path.resolve(PACKAGED_ROOT, "..", "..");
      try {
        fs.writeFileSync(rootFile, fallback + "\r\n", "utf8");
        dataRootDir = fallback;
        log("tray", `data-root.txt ${rewriteReason}，已按安装目录自愈重写（UTF-8）：${fallback}`);
      } catch (error) {
        log("tray", `data-root.txt ${rewriteReason}，自愈重写失败：${error && error.message}`);
      }
    }
  } catch (error) {
    log("tray", `读 data-root.txt 失败：${error && error.message}`);
  }
  if (!dataRootDir) dataRootDir = PACKAGED ? path.resolve(PACKAGED_ROOT, "..", "..") : path.resolve(APP_ROOT, "..");
  return dataRootDir;
}

// ComfyUI 的模型目录分类：空目录也要建，用户照 MODELS.md 往里丢文件就能被工作流找到。
// 清单来自共享布局表（服务端首启动也照同一份建）。
const MODEL_SUBDIRS = pathLayout.COMFY_MODEL_SUBDIRS;

// 安装版的数据目录路径。0.2.1 及以前沿用仓库里的名字，放在 <根>\daguahub\data，
// 用户打开安装目录会看到一个叫 daguahub 的壳子，容易以为是「另一个 daguahub 文件夹」。
// 现在统一成 <根>\data：models / library / data 三兄弟并列，看着干净。
function dataDirUnder(root) {
  return pathLayout.layoutUnderRoot(root).data;
}

// 老安装就地搬一次：<根>\daguahub\data → <根>\data（同盘 rename，瞬间完成），空了就删壳。
// 只在安装版做——仓库模式（E:\Daguahub\daguahub\data）是开发库本身，绝不能动。
function migrateLegacyDataDir(root) {
  if (!PACKAGED || !root || !fs.existsSync(root)) return;
  const legacy = path.join(root, "daguahub", "data");
  const current = dataDirUnder(root);
  const shell = path.join(root, "daguahub");
  try {
    if (fs.existsSync(legacy) && !fs.existsSync(current)) {
      fs.renameSync(legacy, current);
      log("tray", `数据目录已从 daguahub\\data 搬到 data：${current}`);
    }
  } catch (error) {
    log("tray", `数据目录迁移失败（继续用旧位置）：${error && error.message}`);
  }
  try {
    if (fs.existsSync(shell) && fs.readdirSync(shell).length === 0) {
      fs.rmdirSync(shell);
      log("tray", `已删除空壳目录：${shell}`);
    }
  } catch (error) {
    log("tray", `删除空壳目录失败：${error && error.message}`);
  }
}

// 首启动把「资源放哪.txt」里承诺的目录全部建出来；任何一步失败只记日志，不挡住启动。
function ensureDataSkeleton() {
  const root = resolveDataRoot();
  migrateLegacyDataDir(root);
  const dirs = pathLayout.dataSkeleton(root);
  for (const dir of dirs) {
    try {
      fs.mkdirSync(dir, { recursive: true });
    } catch (error) {
      log("tray", `建目录失败 ${dir}：${error && error.message}`);
    }
  }
  log("tray", `数据目录就绪 ${root}`);
}

// 安装目录里的 5 个数据快捷方式（01-模型库 等）要跟着 data-root.txt 走：
// 安装器建过一份，但用户后来改数据根 / 目录被删过后，lnk 会指向旧路径点了报错。
// 启动时用 marker 文件对一下当前数据根：对不上或 lnk 缺失才重建（平时零开销）。
function refreshDataShortcuts() {
  if (!PACKAGED || process.platform !== "win32") return;
  try {
    const lnkDir = path.dirname(path.resolve(PACKAGED_ROOT, "..", "..", "data-root.txt"));
    const root = resolveDataRoot();
    const marker = path.join(lnkDir, ".shortcut-root");
    let current = "";
    try {
      current = fs.existsSync(marker) ? fs.readFileSync(marker, "utf8").trim() : "";
    } catch { current = ""; }
    const layout = pathLayout.layoutUnderRoot(root);
    const targets = [
      ["01-模型库.lnk", "模型权重都在这里", layout.models],
      ["02-成片.lnk", "ComfyUI 生成的成片", layout.generated],
      ["03-资产库.lnk", "上传与收藏的资产", layout.assets],
      ["04-素材中心.lnk", "素材中心下载的素材", layout.catalog],
      ["05-数据根目录.lnk", "整个数据目录（含画布数据库）", layout.root],
    ];
    const missing = targets.some(([name]) => !fs.existsSync(path.join(lnkDir, name)));
    if (!missing && current === root) return;
    const q = (s) => "'" + String(s).replace(/'/g, "''") + "'";
    const ps = [
      "$w = New-Object -ComObject WScript.Shell",
      ...targets.map(
        ([name, desc, target]) =>
          `$s = $w.CreateShortcut(${q(path.join(lnkDir, name))}); $s.Description = ${q(desc)}; $s.TargetPath = ${q(target)}; $s.Save()`,
      ),
    ].join("; ");
    spawnSync("powershell", ["-NoProfile", "-NonInteractive", "-Command", ps], { windowsHide: true, timeout: 20000 });
    fs.writeFileSync(marker, root, "utf8");
    log("tray", `数据快捷方式已对齐 ${root}`);
  } catch (error) {
    log("tray", `数据快捷方式刷新失败：${error && error.message}`);
  }
}

// 托盘菜单里所有「打开某个目录」都走它：先建再开，目录被删过也不会点了没反应。
function openDir(dir, label) {
  if (!dir) return;
  try {
    fs.mkdirSync(dir, { recursive: true });
  } catch (error) {
    log("tray", `建目录失败 ${dir}：${error && error.message}`);
  }
  shell.openPath(dir).catch((error) => log("tray", `打开${label}失败：${error && error.message}`));
}

// 启动时探测到的模型目录，托盘菜单要用（resolveModelsDir 是纯函数，算完留一份）。
let resolvedModelsDir = "";

// 导出目录：仓库模式在仓库根的 exports/，便携包在 exe 同级的 exports/。
// 两个层级不一样，是因为仓库模式 APP_ROOT 已经是 daguahub/，便携包还多套一层 resources/app。
function exportsDir() {
  if (process.env.DAGUAHUB_EXPORTS) return process.env.DAGUAHUB_EXPORTS;
  return PACKAGED
    ? path.resolve(APP_ROOT, "..", "..", "exports")
    : path.resolve(APP_ROOT, "..", "exports");
}

ensureDataSkeleton();
refreshDataShortcuts();

function startHub(port) {
  if (!fs.existsSync(SERVER_ENTRY)) {
    throw new Error(`服务端还没构建：${SERVER_ENTRY}\n先跑 pnpm --filter @daguahub/server build`);
  }
  // 便携包里没有外部 node。优先用包里自带的 node.exe（server 用到 node:sqlite，
  // 需要 Node 22+；Electron 33 内置的 Node 只有 20.18，跑不起来）。
  // 找不到自带的才退回 Electron 自己的 node 模式（ELECTRON_RUN_AS_NODE=1）。
  const bundledNode = path.join(path.resolve(APP_ROOT, ".."), "node", "node.exe");
  const node = PACKAGED
    ? (fs.existsSync(bundledNode) ? bundledNode : process.execPath)
    : resolveNodeBinary();
  if (!node) {
    throw new Error("找不到 node 可执行文件，装一个 Node 22+ 或设置 DAGUAHUB_NODE 指向 node.exe");
  }
  const env = { ...process.env, DAGUAHUB_PORT: String(port) };
  // 给这次启动盖个身份戳：健康接口回显它，我们据此区分「自家 Hub」和「端口上别人的服务」。
  // 没有这一步，撞上别的程序返回 200 就会被当成自己的 Hub（GitHub issue #1）。
  const bootId = crypto.randomUUID();
  expectedBootId = bootId;
  env.DAGUAHUB_BOOT_ID = bootId;
  // 安装版把「数据根目录」写在安装目录的 data-root.txt 里：模型、成片、资产库、画布数据库
  // 都挂到同一个根下面，用户一眼能看出资产在哪儿，卸载也不动这些数据。
  // 必须走 resolveDataRoot()（含 GBK 解码与坏值回落）——直接 utf8 读会把 GBK 安装文件
  // 解成乱码路径，env 全被跳过（0.2.1 D 盘实测：音频模型因此落回 Aixora 自带目录）。
  if (PACKAGED) {
    try {
      const root = resolveDataRoot();
      if (root && !root.includes("\uFFFD") && fs.existsSync(root)) {
        const layout = pathLayout.layoutUnderRoot(root);
        env.DAGUAHUB_LIBRARY ||= layout.library;
        env.DAGUAHUB_DATA ||= layout.data;
        env.DAGUAHUB_MODELS ||= layout.models;
        env.DAGUAHUB_EXPORTS ||= layout.exports;
        // 顶栏「ComfyUI 离线」点一下要能自己把便携包拉起来：告诉服务端它装在哪。
        env.DAGUAHUB_COMFY_DIR ||= path.join(root, "ComfyUI_windows_portable");
        // 音频后端（Aixora Studio）同理：配音/音乐/ASR 都在它那边跑，面板里一键启动。
        env.DAGUAHUB_AUDIO_DIR ||= path.join(root, "Aixora-Studio");
        // 音频模型统一进 models/audio：Aixora 自带 models/ 挂到搜索根，已装的不用重下。
        env.DAGUAHUB_AUDIO_MODELS ||= layout.audioModels;
        log("hub", `数据根目录 ${root}`);
      }
    } catch (error) {
      log("hub", `解析数据根目录失败：${error && error.message}`);
    }
    // 没写 data-root.txt（新装的、或者用户直接解压即用）就退回便携根：
    // 数据据此落在 <root>/data、<root>/library、<root>/models，不再依赖任何系统目录。
    if (!env.DAGUAHUB_DATA) {
      const portable = pathLayout.layoutUnderRoot(PORTABLE_ROOT);
      env.DAGUAHUB_DATA ||= portable.data;
      env.DAGUAHUB_LIBRARY ||= portable.library;
      env.DAGUAHUB_MODELS ||= portable.models;
      env.DAGUAHUB_EXPORTS ||= portable.exports;
      env.DAGUAHUB_AUDIO_MODELS ||= portable.audioModels;
      env.DAGUAHUB_COMFY_DIR ||= path.join(PORTABLE_ROOT, "ComfyUI_windows_portable");
      env.DAGUAHUB_AUDIO_DIR ||= path.join(PORTABLE_ROOT, "Aixora-Studio");
      log("hub", `未找到 data-root.txt，数据根取便携根 ${PORTABLE_ROOT}`);
    }
  }
  if (PACKAGED && node === process.execPath) env.ELECTRON_RUN_AS_NODE = "1";
  // 双击应用就等于双击那个 bat：安装版默认把 ComfyUI 一起拉起来，
  // 顶栏的「离线」只是它还没起来的中间态，可以在顶栏/设置里关掉。
  if (PACKAGED) env.DAGUAHUB_COMFY_AUTOSTART ||= "1";
  if (PACKAGED && !env.DAGUAHUB_MODELS) {
    const models = resolveModelsDir(path.resolve(PACKAGED_ROOT, "..", ".."));
    if (models) {
      env.DAGUAHUB_MODELS = models;
      resolvedModelsDir = models;
      log("hub", `模型目录 ${models}`);
    } else {
      log("hub", "没找到模型目录，资源中心会全部显示缺件（可在 models-path.txt 里写路径）");
    }
  }
  // 资源包（工作流 JSON）随应用走：repoRoot 在便携包里推到 resources/app，
  // 再拼 ../resources 会多一层，所以直接把真实位置告诉 server。
  if (PACKAGED && !env.DAGUAHUB_RESOURCES) {
    env.DAGUAHUB_RESOURCES = path.join(PACKAGED_ROOT, "resources");
  }
  // 托盘菜单的「打开模型目录」要用：便携包上面已经填过，仓库模式在这里补探一遍。
  if (!resolvedModelsDir) {
    resolvedModelsDir = env.DAGUAHUB_MODELS || resolveModelsDir(APP_ROOT) || "";
  }
  log("hub", `导出目录 ${exportsDir()}`);
  log("hub", `拉起 Hub：${node} ${SERVER_ENTRY}（port=${port}）`);
  const child = spawn(node, [SERVER_ENTRY], {
    cwd: SERVER_DIR,
    env,
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout.on("data", (chunk) => {
    const text = String(chunk).trim();
    if (text) log("hub:out", text.length > 2000 ? `${text.slice(0, 2000)}…` : text);
  });
  child.stderr.on("data", (chunk) => {
    const text = String(chunk).trim();
    if (text) log("hub:err", text.length > 2000 ? `${text.slice(0, 2000)}…` : text);
  });
  child.on("exit", (code, signal) => {
    log("hub", `Hub 退出 code=${code} signal=${signal}`);
    hubChild = null;
    if (!quitting && hubOwned) {
      hubOwned = false;
      if (mainWindow && !mainWindow.isDestroyed()) {
        dialog.showMessageBox(mainWindow, {
          type: "error",
          title: APP_TITLE,
          message: "本地服务已退出",
          detail: `Hub 进程结束（code=${code ?? "null"}）。日志：${logFile()}`,
          buttons: ["知道了"],
        });
      }
    }
  });
  hubChild = child;
  hubOwned = true;
  return child;
}

function stopHub() {
  if (!hubChild || !hubChild.pid) return;
  const pid = hubChild.pid;
  log("hub", `停止 Hub pid=${pid}`);
  try {
    if (process.platform === "win32") {
      spawnSync("taskkill", ["/pid", String(pid), "/t", "/f"], { windowsHide: true });
    } else {
      hubChild.kill("SIGTERM");
    }
  } catch (error) {
    log("hub", `停止 Hub 失败：${error?.message || error}`);
  }
  hubChild = null;
  hubOwned = false;
}

async function ensureHub(preferredPort) {
  // 1) 首选端口上如果已经跑着「我们自己的」Hub（比如上次异常退出没来得及收），直接复用。
  //    expectedBootId 置空：复用别人起的实例时没法比对 bootId，只能以 /api/health 形状为准。
  const preferredBase = `http://127.0.0.1:${preferredPort}`;
  expectedBootId = "";
  const existing = await probeHealth(preferredBase);
  if (existing.kind === "ok" && existing.health) {
    log("hub", `已有 Hub 在 ${preferredBase}（version=${existing.health.version}），直接复用`);
    hubOwned = false;
    hubUrl = preferredBase;
    resolvedPort = preferredPort;
    return { base: preferredBase, owned: false, health: existing.health, port: preferredPort };
  }

  // 2) 首选端口被占就往后找空闲端口，而不是硬撞上去空等 90 秒（issue #1 的体验问题）。
  const port = await pickPort(preferredPort);
  if (!port) throw new Error(portConflictMessage(preferredPort));

  const base = `http://127.0.0.1:${port}`;
  startHub(port); // 内部生成 expectedBootId 并注入子进程
  const deadline = Date.now() + HEALTH_TIMEOUT_MS;
  let attempts = 0;
  let foreign = 0;
  while (Date.now() < deadline) {
    attempts += 1;
    const probe = await probeHealth(base, 2000);
    if (probe.kind === "ok" && probe.health) {
      hubUrl = base;
      resolvedPort = port;
      return { base, owned: true, health: probe.health, port };
    }
    if (!hubChild) {
      throw new Error(`Hub 进程启动后立即退出（端口 ${port}），详情看日志里的 hub:err：${logFile()}`);
    }
    // 端口上明确是别人的服务：再等也不会变好，连续几次就立刻报冲突，别拖满 90 秒。
    if (probe.kind === "foreign" && ++foreign >= PROBE_FATAL_ATTEMPTS) {
      throw new Error(portConflictMessage(port));
    }
    await sleep(HEALTH_INTERVAL_MS);
  }
  log("hub", `就绪探测失败：${attempts} 次 / ${Math.round(HEALTH_TIMEOUT_MS / 1000)} 秒，最后一次 ${lastProbeError || "无响应"}`);
  throw new Error(
    `Hub 在 ${Math.round(HEALTH_TIMEOUT_MS / 1000)} 秒内没有就绪（最后一次：${lastProbeError || "无响应"}）`,
  );
}

/**
 * 把实际端口写进 <数据根>/data/hub-port.json。
 * 服务端、CLI、外部脚本都能从这里读到「这次到底跑在哪个端口」，不用再猜 8765。
 */
function writeHubPortFile(port, base) {
  try {
    const root = PACKAGED ? (resolveDataRoot() || PORTABLE_ROOT) : PORTABLE_ROOT;
    const dir = path.join(root, "data");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(
      path.join(dir, "hub-port.json"),
      JSON.stringify(
        {
          port,
          url: base,
          bootId: expectedBootId || null,
          pid: hubChild ? hubChild.pid : null,
          updatedAt: new Date().toISOString(),
        },
        null,
        2,
      ),
      "utf8",
    );
  } catch (error) {
    log("hub", `写 hub-port.json 失败：${(error && error.message) || error}`);
  }
}

// ---------------------------------------------------------------- 窗口

const SPLASH_HTML = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="color-scheme" content="dark">
<style>
  :root { color-scheme: dark; }
  html,body { height:100%; margin:0; }
  body { display:flex; align-items:center; justify-content:center; background:#141414; color:#dedede;
         font:14px/1.6 "Segoe UI","Microsoft YaHei",system-ui,sans-serif; }
  .box { text-align:center; }
  .brand { font-size:20px; letter-spacing:.12em; color:#4f8cff; font-weight:600; }
  .tip { margin-top:10px; color:#8a8a8a; font-size:12px; }
  .bar { margin:18px auto 0; width:220px; height:3px; border-radius:2px; background:#2c2c2c; overflow:hidden; }
  .bar i { display:block; width:40%; height:100%; background:#4f8cff; animation:run 1.1s ease-in-out infinite; }
  @keyframes run { 0%{transform:translateX(-100%);} 100%{transform:translateX(250%);} }
</style></head><body><div class="box">
  <div class="brand">DAGUA</div>
  <div class="tip">正在启动本地服务…</div>
  <div class="bar"><i></i></div>
</div></body></html>`;

function showSplash() {
  splashWindow = new BrowserWindow({
    width: 420,
    height: 220,
    frame: false,
    resizable: false,
    center: true,
    show: true,
    backgroundColor: "#141414",
    webPreferences: { contextIsolation: true, nodeIntegration: false },
  });
  splashWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(SPLASH_HTML)}`);
  splashWindow.on("closed", () => {
    splashWindow = null;
  });
}

function closeSplash() {
  if (splashWindow && !splashWindow.isDestroyed()) splashWindow.close();
}

// 记忆的窗口位置可能来自另一套显示器配置（拔了副屏、改了分辨率、远程桌面）。
// 判断"还看得见"而不是"坐标在范围内"：只要有 160×40 的标题栏区域落在某个显示器
// 的工作区内，用户就能把它拖回来；否则丢掉 x/y，让系统按默认位置放。
function isOnAnyDisplay(bounds) {
  if (!Number.isFinite(bounds.x) || !Number.isFinite(bounds.y)) return false;
  let displays = [];
  try {
    // screen 只能在 app ready 之后用；这里按需取模块而不是在文件顶部解构。
    const { screen } = require("electron");
    displays = screen.getAllDisplays();
  } catch {
    return true; // screen 不可用时不要因此丢位置
  }
  if (displays.length === 0) return true;
  return displays.some((display) => {
    const area = display.workArea;
    const visibleWidth = Math.min(bounds.x + bounds.width, area.x + area.width) - Math.max(bounds.x, area.x);
    const visibleHeight = Math.min(bounds.y + bounds.height, area.y + area.height) - Math.max(bounds.y, area.y);
    return visibleWidth >= 160 && visibleHeight >= 40;
  });
}

function restoreWindowState() {
  const saved = readJson("window-state.json", null);
  const fallback = { width: 1440, height: 960 };
  if (!saved || typeof saved !== "object") return { ...fallback, maximized: true };
  const width = Number(saved.width) || fallback.width;
  const height = Number(saved.height) || fallback.height;
  const candidate = {
    x: Number.isFinite(saved.x) ? saved.x : undefined,
    y: Number.isFinite(saved.y) ? saved.y : undefined,
    width: Math.max(900, width),
    height: Math.max(640, height),
  };
  const onScreen = isOnAnyDisplay(candidate);
  if (!onScreen) log("window", `记忆的位置 ${candidate.x},${candidate.y} 不在任何显示器内，改用默认位置`);
  return {
    x: onScreen ? candidate.x : undefined,
    y: onScreen ? candidate.y : undefined,
    width: candidate.width,
    height: candidate.height,
    maximized: Boolean(saved.maximized),
  };
}

function saveWindowState() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) return;
  const maximized = mainWindow.isMaximized();
  const bounds = maximized ? mainWindow.getNormalBounds() : mainWindow.getBounds();
  writeJson("window-state.json", { ...bounds, maximized });
}

function createMainWindow(url) {
  const state = restoreWindowState();
  mainWindow = new BrowserWindow({
    width: state.width,
    height: state.height,
    x: state.x,
    y: state.y,
    minWidth: 900,
    minHeight: 640,
    show: false,
    title: APP_TITLE,
    backgroundColor: "#191919",
    autoHideMenuBar: true,
    icon: TRAY_ICON || undefined,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false,
    },
  });

  if (state.maximized) mainWindow.maximize();

  mainWindow.once("ready-to-show", () => {
    if (!mainWindow) return;
    mainWindow.show();
    closeSplash();
    if (wantDevtools) mainWindow.webContents.openDevTools({ mode: "detach" });
  });

  // 外链一律交给系统浏览器，绝不在壳里打开
  mainWindow.webContents.setWindowOpenHandler(({ url: target }) => {
    if (/^https?:/i.test(target)) shell.openExternal(target);
    return { action: "deny" };
  });
  mainWindow.webContents.on("will-navigate", (event, target) => {
    const current = mainWindow?.webContents.getURL() || "";
    const sameOrigin = (() => {
      try {
        return new URL(target).origin === new URL(current).origin;
      } catch {
        return false;
      }
    })();
    if (!sameOrigin) {
      event.preventDefault();
      if (/^https?:/i.test(target)) shell.openExternal(target);
    }
  });

  // 拖动/缩放时防抖落盘：只在关闭时保存的话，杀进程或断电会丢掉这一次的调整。
  let saveTimer = 0;
  const scheduleSave = () => {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveWindowState, 400);
  };
  mainWindow.on("resize", scheduleSave);
  mainWindow.on("move", scheduleSave);
  mainWindow.on("maximize", () => saveWindowState());
  mainWindow.on("unmaximize", () => saveWindowState());

  mainWindow.on("close", () => {
    clearTimeout(saveTimer);
    saveWindowState();
  });
  mainWindow.on("closed", () => {
    clearTimeout(saveTimer);
    mainWindow = null;
  });

  mainWindow.loadURL(url);
  log("window", `载入 ${url}`);
}

// ---------------------------------------------------------------- 托盘

function ensureTray() {
  if (tray) return;
  let image = nativeImage.createEmpty();
  try {
    if (TRAY_ICON) image = nativeImage.createFromPath(TRAY_ICON);
  } catch (error) {
    log("tray", `图标加载失败：${error?.message || error}`);
  }
  try {
    tray = new Tray(image);
  } catch (error) {
    log("tray", `托盘创建失败：${error?.message || error}`);
    return;
  }
  tray.setToolTip(APP_TITLE);
  // 托盘里所有「打开某个目录」都从共享布局取，不再自己拼 library/models 子路径。
  const layout = pathLayout.layoutUnderRoot(resolveDataRoot());
  const menu = Menu.buildFromTemplate([
    {
      label: "显示主窗口",
      click: () => {
        if (!mainWindow) return;
        if (mainWindow.isMinimized()) mainWindow.restore();
        mainWindow.show();
        mainWindow.focus();
      },
    },
    {
      label: "刷新界面",
      click: () => mainWindow?.webContents.reload(),
    },
    { type: "separator" },
    {
      label: "在浏览器打开",
      enabled: Boolean(hubUrl),
      click: () => {
        if (hubUrl) shell.openExternal(hubUrl);
      },
    },
    {
      label: "释放显存",
      enabled: Boolean(hubUrl),
      click: () => {
        if (!hubUrl) return;
        releaseVram().catch((error) => log("vram", `释放失败：${error?.message || error}`));
      },
    },
    { type: "separator" },
    {
      label: "打开成片目录",
      click: () => openDir(layout.generated, "成片目录"),
    },
    {
      label: "打开资产库",
      click: () => openDir(layout.assets, "资产库"),
    },
    {
      label: "打开素材中心",
      click: () => openDir(layout.catalog, "素材中心"),
    },
    {
      label: "打开模型目录",
      click: () => openDir(resolvedModelsDir || layout.models, "模型目录"),
    },
    { type: "separator" },
    {
      label: "打开日志目录",
      click: () => openDir(logDir(), "日志目录"),
    },
    {
      label: "打开数据目录",
      click: () => openDir(layout.data, "数据目录"),
    },
    {
      label: "打开数据根目录（全部资产都在这）",
      click: () => openDir(layout.root, "数据根目录"),
    },
    { type: "separator" },
    {
      label: "退出",
      click: () => {
        quitting = true;
        app.quit();
      },
    },
  ]);
  tray.setContextMenu(menu);
  tray.on("double-click", () => {
    if (!mainWindow) return;
    mainWindow.show();
    mainWindow.focus();
  });
}

// ---------------------------------------------------------------- 显存

async function releaseVram() {
  if (!hubUrl) return { ok: false, message: "Hub 还没就绪" };
  const res = await requestJson(`${hubUrl}/api/comfy/free`, { method: "POST", body: {}, timeoutMs: 20000 });
  log("vram", `释放显存 → ${res.status}`);
  return res.body || { ok: false, message: `HTTP ${res.status}` };
}

// ---------------------------------------------------------------- 生命周期

bootLog("before-setName");
try {
  app.setName("DaguahubDesktop");
  bootLog("after-setName");
  // userData 目录必须是显式算出来的：这台机器上 setName 之后调用 app.getPath("userData")
  // 会让进程立刻以 0xFFFF7003 退出（Electron 会顺手 mkdir，目录建不出来就整进程没了，
  // boot 日志连下一行都写不出来）。所以这里只用纯路径拼装 + 逐个尝试，谁能建出来用谁。
  //
  // 注意：目录「已存在」不等于「可写」。这台机器上 %APPDATA%\DaguahubDesktop 曾被建成
  // 不可写状态，mkdirSync({recursive:true}) 对已存在目录直接返回成功，于是被当成可用，
  // 结果日志、Network、Code Cache 全部 EPERM。所以必须真的写一个探针文件。
  const writable = candidate => {
    fs.mkdirSync(candidate, { recursive: true });
    const probe = path.join(candidate, ".write-probe");
    fs.writeFileSync(probe, "ok");
    fs.unlinkSync(probe);
  };
  const userDataCandidates = [
    process.env.DAGUAHUB_DESKTOP_USERDATA,
    // 便携根优先：Electron 的缓存、Network、Code Cache、日志都写这里，
    // 不落在 %APPDATA%，卸载/搬家只动一个目录。
    path.join(PORTABLE_ROOT, "data", "desktop"),
    process.env.APPDATA ? path.join(process.env.APPDATA, "DaguahubDesktop") : "",
    process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, "DaguahubDesktop") : "",
    path.join(path.resolve(APP_ROOT, ".."), ".tmpdata-desktop", "userdata"),
  ].filter(Boolean);
  let chosenUserData = "";
  for (const candidate of userDataCandidates) {
    try {
      writable(candidate);
      chosenUserData = candidate;
      break;
    } catch (error) {
      bootLog(`userData 候选不可用 ${candidate}：${error?.message || error}`);
    }
  }
  if (chosenUserData) {
    app.setPath("userData", chosenUserData);
    bootLog(`userData=${chosenUserData}`);
    // 便携化第二、三刀：临时文件与会话数据也搬进根目录。
    // 系统临时目录（%TEMP%）是「在系统盘乱拉屎」的主要来源之一（Chromium 的 shader cache、
    // 下载中的大文件都会往那里写）。
    for (const [name, dir] of [
      ["temp", path.join(PORTABLE_ROOT, "temp")],
      ["sessionData", path.join(chosenUserData, "session")],
    ]) {
      try {
        fs.mkdirSync(dir, { recursive: true });
        app.setPath(name, dir);
        bootLog(`${name}=${dir}`);
      } catch (error) {
        bootLog(`${name} 重定向失败，保留默认：${error?.message || error}`);
      }
    }
  } else {
    bootLog("userData 候选全部不可用，退回 Electron 默认");
  }
} catch (error) {
  bootLog(`setName 失败：${error?.message || error}`);
}

// 单实例仲裁：**不用** app.requestSingleInstanceLock()——这台机器上调用它会让进程
// 立刻以 0xFFFF7003 退出（boot 日志停在拿锁那一行之前）。改成 127.0.0.1:8764 的独占
// 监听：谁先占住端口谁是第一个实例；后来的实例敲一下门，让第一个实例把窗口顶到前面，
// 然后自己安静退出。监听失败也不阻断启动，单实例只是便利不是安全边界。
const INSTANCE_PORT = Number(process.env.DAGUAHUB_DESKTOP_INSTANCE_PORT || 8764) || 8764;
let instanceServer = null;

function focusMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function claimInstance() {
  return new Promise((resolve) => {
    const server = net.createServer((socket) => {
      socket.setEncoding("utf8");
      socket.on("error", () => {});
      socket.on("data", (chunk) => {
        const message = String(chunk).trim();
        if (message.startsWith("quit")) {
          bootLog("instance: 收到退出请求，走正常退出");
          quitting = true;
          app.quit();
          return;
        }
        focusMainWindow();
      });
    });
    server.once("error", (error) => {
      if (error && error.code === "EADDRINUSE") {
        // 已有实例：敲门。--quit 时请它正常退出（会连带停掉它拉起的 Hub），
        // 默认只让它把窗口顶到前面，然后自己安静退出。
        const wantsQuit = process.argv.includes("--quit");
        bootLog(`instance busy on ${INSTANCE_PORT}: ${wantsQuit ? "请求已有实例退出" : "已有实例，敲门后退出"}`);
        const client = net.connect({ port: INSTANCE_PORT, host: "127.0.0.1" }, () => {
          client.write(wantsQuit ? "quit" : "focus");
          client.end();
        });
        client.on("error", () => {});
        resolve(false);
        return;
      }
      bootLog(`instance listen 失败（继续启动）：${error?.message || error}`);
      resolve(true);
    });
    server.listen(INSTANCE_PORT, "127.0.0.1", () => {
      instanceServer = server;
      bootLog(`instance claimed on ${INSTANCE_PORT}`);
      resolve(true);
    });
  });
}

function closeInstanceServer() {
  if (!instanceServer) return;
  try {
    instanceServer.close();
  } catch {
    /* 忽略 */
  }
  instanceServer = null;
}

async function main() {
  const first = process.env.DAGUAHUB_DESKTOP_NO_LOCK === "1" ? true : await claimInstance();
  if (!first) {
    bootLog("quit: 已有实例在跑");
    app.quit();
    return;
  }

  app.setAppUserModelId(APP_ID);
  app.commandLine.appendSwitch("disable-features", "CalculateNativeWinOcclusion");
  // 这台机器的 GPU 进程会被外部因素打断，Chromium 默认会弹出「检测到图形设备发生变化，
  // 是否重启渲染进程」的模态框，把主窗口挡在后面。提高崩溃阈值让它在后台自恢复，
  // 同时把崩溃写进日志，别让用户对着一个模态框发呆。
  app.commandLine.appendSwitch("disable-gpu-process-crash-limit");

  app.on("child-process-gone", (_event, details) => {
    log("gpu", `${details.type} 进程退出：reason=${details.reason} exitCode=${details.exitCode}`);
    if (details.type === "GPU" && details.reason !== "clean-exit" && mainWindow && !mainWindow.isDestroyed()) {
      setTimeout(() => {
        if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.reloadIgnoringCache();
      }, 1200);
    }
  });
  app.on("render-process-gone", (_event, _contents, details) => {
    log("render", `渲染进程退出：reason=${details.reason} exitCode=${details.exitCode}`);
  });

  app.whenReady().then(async () => {
    bootLog("app ready");
    initLog();
    log("app", `启动 v${app.getVersion()} electron=${process.versions.electron} node=${process.versions.node}`);
    Menu.setApplicationMenu(null);

    // 权限只留剪贴板写入与全屏：页面的 Permissions-Policy 已经声明不用摄像头/麦克风/定位，
    // 这里再兜一层，防止以后某段前端代码静默拿到设备权限。
    const ALLOWED_PERMISSIONS = new Set(["clipboard-sanitized-write", "fullscreen", "media-key-system"]);
    session.defaultSession.setPermissionRequestHandler((_contents, permission, callback) => {
      const allowed = ALLOWED_PERMISSIONS.has(permission);
      if (!allowed) log("perm", `拒绝权限请求 ${permission}`);
      callback(allowed);
    });
    session.defaultSession.setPermissionCheckHandler((_contents, permission) => ALLOWED_PERMISSIONS.has(permission));

    ipcMain.handle("desktop:info", () => ({      platform: process.platform,
      appVersion: app.getVersion(),
      electron: process.versions.electron,
      node: process.versions.node,
      hubUrl,
      hubOwned,
      dev: isDev,
      logFile: logFile(),
      userData: app.getPath("userData"),
      appRoot: APP_ROOT,
    }));
    ipcMain.handle("desktop:openLogs", () => shell.openPath(logDir()));
    ipcMain.handle("desktop:openData", () => {
    const dir = dataDirUnder(resolveDataRoot());
    openDir(dir, "数据目录");
    return dir;
  });
  ipcMain.handle("desktop:openDataRoot", () => {
    const dir = resolveDataRoot();
    openDir(dir, "数据根目录");
    return dir;
  });
    ipcMain.handle("desktop:openExports", () => {
      const dir = exportsDir();
      try {
        fs.mkdirSync(dir, { recursive: true });
      } catch (error) {
        log("ipc", `建导出目录失败：${error?.message || error}`);
      }
      return shell.openPath(dir);
    });
    ipcMain.handle("desktop:openModels", () => (resolvedModelsDir ? shell.openPath(resolvedModelsDir) : ""));
    ipcMain.handle("desktop:releaseVram", () => releaseVram());

    try {
      if (isDev) {
        hubUrl = DEV_URL;
        log("app", `开发模式：直接载入 ${DEV_URL}`);
        createMainWindow(DEV_URL);
      } else {
        showSplash();
        const result = await ensureHub(DEFAULT_PORT);
        hubUrl = result.base;
        // 端口可能不是 8765（被占用时会往后找）：把真实端口回写给子进程之外的代码和外部脚本。
        process.env.DAGUAHUB_PORT = String(result.port);
        process.env.DAGUAHUB_URL = result.base;
        writeHubPortFile(result.port, result.base);
        log("app", `Hub 就绪 ${hubUrl}（owned=${result.owned}，port=${result.port}）`);
        createMainWindow(hubUrl);
      }
      ensureTray();
      bootLog("boot done");
    } catch (error) {
      closeSplash();
      const message = error?.message || String(error);
      log("app", `启动失败：${message}`);
      bootLog(`boot failed: ${message}`);
      dialog.showMessageBoxSync({
        type: "error",
        title: `${APP_TITLE} 启动失败`,
        message: "本地服务没起来",
        detail: `${message}\n\n如果是端口被占用：关掉占用该端口的程序，或设环境变量 DAGUAHUB_PORT 换个端口后重新打开。\n日志：${logFile()}`,
        buttons: ["退出"],
      });
      quitting = true;
      app.quit();
    }
  });

  app.on("window-all-closed", () => {
    // 托盘常驻：关窗口不退出（Windows 习惯），真正退出走托盘菜单
    if (process.platform !== "darwin" && !tray) app.quit();
  });

  app.on("activate", () => {
    if (!mainWindow && hubUrl) createMainWindow(hubUrl);
  });

  app.on("before-quit", () => {
    quitting = true;
    saveWindowState();
    stopHub();
    closeInstanceServer();
  });

  app.on("will-quit", () => {
    bootLog("will-quit");
    if (logStream) {
      try {
        logStream.end();
      } catch {
        /* 忽略 */
      }
      logStream = null;
    }
  });

  process.on("uncaughtException", (error) => {
    // 这里只能用只写文件的版本：处理器自己再抛一次就把主进程锁死了。
    logFileOnly("crash", `${error?.stack || error}`);
  });
  process.on("unhandledRejection", (reason) => {
    logFileOnly("crash", `unhandledRejection: ${reason?.stack || reason}`);
  });
}

main().catch((error) => {
  bootLog(`main 崩了：${error?.stack || error}`);
  logFileOnly("crash", `main: ${error?.stack || error}`);
  app.quit();
});
