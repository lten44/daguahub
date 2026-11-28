#!/usr/bin/env node
// 一键验收安装版（默认 8765）：health / model-hub / audio backend / library / 数据目录快捷方式。
// 用法：node daguahub/scripts/verify-installed.mjs [port]
//       node daguahub/scripts/verify-installed.mjs --pack [打包目录]   ← 不开服务，只验这份包本身完整
// 任一断言失败 → 退出码 1。打包升级后必须跑一次（工程铁律 E）。
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";

// 与服务端 / Electron 共用同一份目录布局（唯一事实来源）。
const pathLayout = createRequire(import.meta.url)("../apps/shared/path-layout.cjs");

const failures = [];
const ok = (name, cond, detail = "") => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${name}${detail ? ` · ${detail}` : ""}`);
  if (!cond) failures.push(name);
};

// ---------------------------------------------------------------- --pack：验包本身
// 打包目录必须自带：exe、服务端产物、内置 node（server 用 node:sqlite 要 Node 22+）、
// 前端产物、共享布局表。缺任何一个，装到别人电脑上都是「装上了但起不来」。
if (process.argv.includes("--pack")) {
  const dirArg = process.argv[process.argv.indexOf("--pack") + 1];
  const dir = dirArg && !dirArg.startsWith("--")
    ? dirArg
    : fileURLToPath(new URL("../../dist-desktop/DAGUA工作台", import.meta.url));
  console.log(`打包目录：${dir}\n`);
  ok("打包目录存在", existsSync(dir));
  if (existsSync(dir)) {
    const appDir = join(dir, "resources", "app");
    ok("主程序 exe", existsSync(join(dir, "DAGUA工作台.exe")));
    ok("内置 node.exe", existsSync(join(dir, "resources", "node", "node.exe")), "server 依赖 node:sqlite，必须自带 Node 22+");
    ok("服务端产物 dist/index.js", existsSync(join(appDir, "apps", "server", "dist", "index.js")));
    ok("前端产物 index.html", existsSync(join(appDir, "apps", "web", "dist", "index.html")));
    ok("共享布局表 path-layout.cjs", existsSync(join(appDir, "apps", "shared", "path-layout.cjs")), "main.cjs 与 verify 都靠它，漏拷会直接启动失败");
    const pkgPath = join(appDir, "package.json");
    if (existsSync(pkgPath)) {
      const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
      ok("package.json 版本", Boolean(pkg.version), `version=${pkg.version ?? "?"} main=${pkg.main ?? "?"}`);
    } else {
      ok("package.json", false, "缺 resources/app/package.json");
    }
    // health 修复（getSystemStats 可传超时 + /api/health 用 1.2s）必须已经打进产物，
    // 否则小伙伴的机器还是会「90 秒没有就绪」。
    const serverBundle = join(appDir, "apps", "server", "dist", "index.js");
    if (existsSync(serverBundle)) {
      const code = readFileSync(serverBundle, "utf8");
      ok("产物含 health 秒回修复", code.includes("getSystemStats(1200)") || code.includes("getSystemStats(1e3)") || /getSystemStats\(\s*1200\s*\)/.test(code));
      const built = statSync(serverBundle).mtime;
      ok("服务端产物不过期（24h 内）", Date.now() - built.getTime() < 24 * 3600 * 1000, built.toISOString());
    }
  }
  console.log(failures.length ? `\n${failures.length} 项失败：${failures.join("、")}` : "\n全部通过");
  process.exit(failures.length ? 1 : 0);
}

const port = Number(process.argv[2] ?? 8765);
const base = `http://127.0.0.1:${port}`;

async function jf(pathname) {
  const res = await fetch(base + pathname);
  const body = await res.json().catch(() => ({}));
  return { status: res.status, body };
}

// 1. health：除了 ok，还要**快**。ComfyUI 没装的机器上 health 卡到 120 秒
// 就是「装上了但起不来」的根因，这里把耗时做成断言，防止以后又退回去。
const healthStart = Date.now();
const health = await jf("/api/health");
const healthMs = Date.now() - healthStart;
ok("health ok", health.status === 200 && health.body?.ok === true);
ok("health 秒回（<3000ms）", healthMs < 3000, `${healthMs}ms`);

// 2. model-hub：audio 段 132 条、aixora runtime 有目录
const hub = await jf("/api/model-hub");
ok("model-hub ok", hub.status === 200 && Array.isArray(hub.body?.models));
const audio = hub.body?.audio ?? [];
ok("audio catalog merged (>=120)", audio.length >= 120, `${audio.length} entries`);
ok("aixora dir resolved", typeof hub.body?.runtime?.aixora?.dir === "string" && hub.body.runtime.aixora.dir.length > 0, hub.body?.runtime?.aixora?.dir ?? "");

// 3. audio backend：installed 与 serverModel 字段
const audioBackend = await jf("/api/audio/backend");
ok("audio backend responds", audioBackend.status === 200);
ok("audio backend has serverModel field", "serverModel" in (audioBackend.body ?? {}));
ok("audio backend installed", audioBackend.body?.installed === true);

// 4. library：outputRoot 指向数据根 library
const library = await jf("/api/library");
ok("library responds", library.status === 200 && typeof library.body?.total === "number", `total=${library.body?.total}`);

// 5. 安装目录快捷方式（只在本机跑得通；找不到安装目录就跳过）
const installDirs = ["E:\\DAGUA 工作台", process.env.DAGUA_INSTALL_DIR].filter(Boolean);
for (const dir of installDirs) {
  if (!existsSync(dir)) continue;
  const links = ["01-模型库.lnk", "02-成片.lnk", "03-资产库.lnk", "04-素材中心.lnk", "05-数据根目录.lnk"];
  const missing = links.filter(l => !existsSync(join(dir, l)));
  ok("install-dir data shortcuts", missing.length === 0, missing.length ? `缺 ${missing.join("、")}` : `${dir} 5 个快捷方式全在`);
  const root = existsSync(join(dir, "data-root.txt"))
    ? execFileSync("node", ["-e", `console.log(require('fs').readFileSync(${JSON.stringify(join(dir, "data-root.txt"))}, 'utf8').trim())`], { encoding: "utf8" }).trim()
    : "";
  ok("data-root.txt readable", root.length > 1, root);
  if (root) {
    // 目录名从共享布局表取：验收脚本不该自带第二套拼法。
    const layout = pathLayout.layoutUnderRoot(root);
    ok("models dir exists", existsSync(layout.models));
    ok("library dir exists", existsSync(layout.library));
    // 数据目录必须叫 data：0.2.1 及以前叫 daguahub\data，安装目录里会多一个 daguahub 壳子。
    ok("data dir exists", existsSync(layout.data));
    ok("no legacy daguahub shell", !existsSync(join(root, "daguahub")));
  }
}

console.log(failures.length ? `\n${failures.length} 项失败：${failures.join("、")}` : "\n全部通过");
process.exit(failures.length ? 1 : 0);
