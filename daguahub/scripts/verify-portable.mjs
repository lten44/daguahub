// 便携包自检：静态核对目录结构与运行时版本，再给一份「系统盘有没有被写」的对照快照。
//
// 用法：
//   node scripts/verify-portable.mjs                 # 默认检查 <仓库根>/dist-portable/DAGUA工作台-portable
//   node scripts/verify-portable.mjs --pack <目录>
//   node scripts/verify-portable.mjs --snapshot      # 只打印 %APPDATA% / %LOCALAPPDATA% / HKCU 条目数
//
// 判定：静态项全 PASS 才算可用；快照在启动前后各跑一次，条目数不应增加。
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const args = process.argv.slice(2);
const flag = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};

function countEntries(dir) {
  try {
    return readdirSync(dir).length;
  } catch {
    return -1;
  }
}

function countRootKeys() {
  try {
    const out = execFileSync("reg", ["query", "HKCU\\Software"], { encoding: "utf8" });
    return out.split(/\r?\n/).filter((line) => line.trim().startsWith("HKEY_CURRENT_USER")).length;
  } catch {
    return -1;
  }
}

if (args.includes("--snapshot")) {
  const appData = process.env.APPDATA ?? "";
  const localAppData = process.env.LOCALAPPDATA ?? "";
  console.log(JSON.stringify({
    appData: { dir: appData, entries: countEntries(appData) },
    localAppData: { dir: localAppData, entries: countEntries(localAppData) },
    hkcuSoftwareKeys: countRootKeys(),
  }, null, 2));
  process.exit(0);
}

const defaultPack = fileURLToPath(new URL("../../dist-portable/DAGUA工作台-portable", import.meta.url));
const pack = path.resolve(flag("--pack") ?? defaultPack);

const results = [];
function expect(label, ok, detail) {
  results.push({ label, ok: Boolean(ok), detail });
}

expect("便携目录存在", existsSync(pack), pack);
expect("启动 DAGUA.cmd", existsSync(path.join(pack, "启动 DAGUA.cmd")), "启动 DAGUA.cmd");
expect("停止 DAGUA.cmd", existsSync(path.join(pack, "停止 DAGUA.cmd")), "停止 DAGUA.cmd");
expect("使用说明.txt", existsSync(path.join(pack, "使用说明.txt")), "使用说明.txt");

const nodeExe = path.join(pack, "node", "node.exe");
if (existsSync(nodeExe)) {
  const versionText = execFileSync(nodeExe, ["--version"], { encoding: "utf8" }).trim();
  const major = Number.parseInt(versionText.replace(/^v/, "").split(".")[0], 10);
  expect("自带 node.exe", true, versionText);
  expect("node 版本 ≥ 22", major >= 22, versionText);
} else {
  expect("自带 node.exe", false, nodeExe);
  expect("node 版本 ≥ 22", false, "缺少 node.exe");
}

const serverEntry = path.join(pack, "app", "apps", "server", "dist", "index.js");
expect("服务端入口", existsSync(serverEntry), serverEntry);
expect("服务端依赖", existsSync(path.join(pack, "app", "apps", "server", "node_modules")), "app/apps/server/node_modules");
expect("前端首页", existsSync(path.join(pack, "app", "apps", "web", "dist", "index.html")), "app/apps/web/dist/index.html");
expect("技能提示词", existsSync(path.join(pack, "app", "packages", "prompts")), "app/packages/prompts");
expect("目录布局表", existsSync(path.join(pack, "app", "apps", "shared", "path-layout.cjs")), "app/apps/shared/path-layout.cjs");

for (const dir of ["data", "library", "models", "exports", "temp", "logs", "fonts", "bin"]) {
  expect(`目录 ${dir}/`, existsSync(path.join(pack, dir)), path.join(pack, dir));
}

if (existsSync(serverEntry)) {
  try {
    execFileSync(nodeExe, ["--check", serverEntry], { stdio: "pipe" });
    expect("服务端语法检查", true, "node --check 通过");
  } catch (error) {
    expect("服务端语法检查", false, String(error).slice(0, 160));
  }
}

const startCmd = path.join(pack, "启动 DAGUA.cmd");
if (existsSync(startCmd)) {
  const text = readFileSync(startCmd, "utf8");
  expect("启动脚本设置 DAGUAHUB_ROOT", /DAGUAHUB_ROOT=/.test(text), "含 DAGUAHUB_ROOT");
  expect("启动脚本前台运行 node", /node\\node\.exe.*index\.js/.test(text), "前台 node app\\apps\\server\\dist\\index.js");
}

const failed = results.filter((item) => !item.ok);
for (const item of results) {
  console.log(`${item.ok ? "PASS" : "FAIL"}  ${item.label}${item.detail ? `  (${item.detail})` : ""}`);
}
console.log(`\n${results.length - failed.length}/${results.length} 项通过`);
if (failed.length > 0) {
  console.log("存在失败项，便携包不可直接分发。");
  process.exit(1);
}
