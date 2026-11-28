#!/usr/bin/env node
// 生成公开发布副本：只取 git 跟踪的文件，剔掉内部过程文档与私有 MCP 附加模块。
// 用法：node daguahub/scripts/prepare-public.mjs [--out <dir>] [--force]
//
// 为什么不用「复制整个工作目录」：models/、library/、data/、node_modules/ 都在根目录下，
// 一旦手滑就是几十 GB 与用户画布一起进仓库。git ls-files 只认已跟踪文件，天然干净。
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";

const REPO_ROOT = path.resolve(import.meta.dirname, "../..");

// 不进公开仓库的路径（前缀匹配）
const EXCLUDE_PREFIXES = [
  // 内部过程记录：含本机绝对路径、试错过程、第三方产品逆向记录
  "daguahub/docs/开发纪要/",
  "daguahub/docs/评审/",
  "daguahub/docs/调研/",
  "docs/开发纪要/",
  "daguahub/docs/工程复盘-2026-11-20.md",
  "daguahub/docs/语料落地台账.md",
  "docs/开发纪要.md",
  // 内部发布清单（含本机 token 路径与轮换建议）
  "PUBLISHING.md",
  // 开发协作文档：AGENTS.md 里有本机记忆索引（个人会话标题），不进公开仓库
  "AGENTS.md",
  // 根目录遗留的空文件
  "index.ts",
  // GPT/MCP 私有附加模块：公开版不含，主程序检测不到文件时正常启动
  "daguahub/apps/server/src/mcp.ts",
  "daguahub/apps/server/src/mcp-http.ts",
  "daguahub/apps/server/src/mcp-stdio.ts",
  "daguahub/apps/server/src/mcp.test.ts",
  "daguahub/apps/server/test-mcp.mjs",
  "daguahub/apps/server/test-mcp-public.mjs",
  "daguahub/apps/server/test-mcp-storyboard.mjs",
  "daguahub/apps/server/test-mcp-write.mjs",
  "daguahub/apps/server/test-canvas-mcp.mjs",
  "daguahub/docs/chatgpt/",
  "daguahub/docs/knowledge/",
];

const LICENSE = `MIT License

Copyright (c) 2026 Dagua

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
`;

const CONTRIBUTING = `# 参与开发

## 先跑起来

工作区根在 \`daguahub/\`（\`pnpm-workspace.yaml\` 在那层），所以命令都要先进这一层：

\`\`\`bash
cd daguahub
pnpm install
pnpm -r build                      # 共享包 → server → web
\`\`\`

开发模式：\`pnpm dev\` 并行拉起 Hub 与 Web（默认 5173）；生产安装版固定 8765。
打便携目录：\`node daguahub/scripts/pack-desktop.mjs\`（在仓库根跑）。

## 提交前自查

\`\`\`bash
cd daguahub
pnpm -r typecheck                  # 两端 0 错
npx vitest run                     # 全绿
node daguahub/scripts/ui-audit.mjs # 界面自检（在仓库根跑）
\`\`\`

## 代码约定

- **路径只认一处**：目录解析走 \`daguahub/apps/server/src/paths.ts\` 与 \`daguahub/apps/shared/path-layout.cjs\`，不要在业务代码里拼 \`"library"\` / \`"models"\` 这类字面量。
- **跨端类型只认一处**：服务端与前端共用的结构放 \`daguahub/packages/core/src/contracts.ts\`，两端用 \`export type { X }\` 保持原导出面。
- **URL 是契约**：改路由要同步 \`daguahub/apps/web/src/api\`，不要只改一边。
- **文件编码**：\`App.tsx\` / \`api/index.ts\` / \`styles/*.css\` / \`SettingsDialog.tsx\` 是 CRLF，其余是 LF；改文件用编辑器或脚本的「读→改→写」，不要用会改编码的重定向。
- **别动用户数据**：\`library/\`、\`data/\`、\`models/\` 是本机运行数据，任何脚本都不要写进去。

## 提 PR

1. 一个 PR 只做一件事，说明「改了什么 / 为什么 / 怎么验的」。
2. 安装/启动类问题请附 \`%APPDATA%\\DaguahubDesktop\\main.log\`（或安装目录下 \`main.log\`）的对应片段。
3. 界面改动附截图，说明改前改后。

## 报 Bug

用 Issue 模板，里面会问：版本号、Windows 版本、安装目录、日志片段。缺日志的问题通常没法定位。
`;

const BUG_REPORT = `name: 安装或运行问题
description: 装不上、起不来、卸不干净、功能异常
labels: ["bug"]
body:
  - type: markdown
    attributes:
      value: |
        请尽量填全，尤其是日志片段 —— 大部分「装不上」都能从日志第一行看出来。
  - type: input
    id: version
    attributes:
      label: 版本
      description: 设置 → 关于 里的版本号，或安装包文件名
      placeholder: 0.3.0
    validations:
      required: true
  - type: input
    id: windows
    attributes:
      label: Windows 版本
      placeholder: Windows 11 23H2 / Windows 10 22H2
    validations:
      required: true
  - type: input
    id: install-dir
    attributes:
      label: 安装目录与数据目录
      description: 向导里选的安装路径；如果单独指过数据目录也写上
      placeholder: D:\\\\Programs\\\\DAGUA 工作台
  - type: dropdown
    id: symptom
    attributes:
      label: 症状
      options:
        - 安装程序报错或卡住
        - 装完双击没反应
        - 窗口打开但一直转圈 / 提示 Hub 没就绪
        - 卸载后目录还在
        - 某个功能报错
        - 其他
    validations:
      required: true
  - type: textarea
    id: steps
    attributes:
      label: 复现步骤
      placeholder: |
        1. 双击安装包
        2. 选择目录 D:\\\\...
        3. 装完双击桌面图标
        4. 出现 XXX
    validations:
      required: true
  - type: textarea
    id: logs
    attributes:
      label: 日志
      description: 主进程日志在 %APPDATA%\\\\DaguahubDesktop\\\\main.log（或安装目录下 main.log）
      render: text
  - type: textarea
    id: extra
    attributes:
      label: 其他
      description: 截图、显卡型号、是否装了 ComfyUI 等
`;

const ISSUE_CONFIG = `blank_issues_enabled: true
contact_links:
  - name: 安装与模型下载说明
    url: https://github.com/lten44/daguahub#readme
    about: 先看 README 的「装与启动」「模型从哪来」两节
`;

const PR_TEMPLATE = `## 改了什么

## 为什么

## 怎么验的

- [ ] \`pnpm -r typecheck\` 通过
- [ ] \`npx vitest run\` 通过
- [ ] 界面改动附截图
`;

function parseArgs(argv) {
  const opts = { out: path.resolve(REPO_ROOT, "../Daguahub-public"), force: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--out") opts.out = path.resolve(argv[++i]);
    else if (argv[i] === "--force") opts.force = true;
  }
  return opts;
}

function trackedFiles() {
  return execFileSync("git", ["ls-files", "-z"], { cwd: REPO_ROOT, encoding: "utf8" })
    .split("\0")
    .filter(Boolean);
}

function excluded(rel) {
  return EXCLUDE_PREFIXES.some((prefix) => (prefix.endsWith("/") ? rel.startsWith(prefix) : rel === prefix));
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (existsSync(opts.out)) {
    if (!opts.force) {
      console.error(`目标已存在：${opts.out}\n加 --force 覆盖（会整目录删除）`);
      process.exit(1);
    }
    // node 的 rmSync 在 Windows 上删大目录偶发崩溃，交给系统命令
    spawnSync("cmd", ["/c", "rmdir", "/s", "/q", opts.out.replace(/\//g, "\\")], { encoding: "utf8" });
  }
  mkdirSync(opts.out, { recursive: true });

  const all = trackedFiles();
  const kept = [];
  const skipped = [];
  for (const rel of all) {
    if (excluded(rel)) {
      skipped.push(rel);
      continue;
    }
    const from = path.join(REPO_ROOT, rel);
    const to = path.join(opts.out, rel);
    if (!existsSync(from)) continue;
    mkdirSync(path.dirname(to), { recursive: true });
    copyFileSync(from, to);
    kept.push(rel);
  }

  // 公开版没有 MCP 附加模块，构建入口与依赖同步收掉
  const tsupPath = path.join(opts.out, "daguahub/apps/server/tsup.config.ts");
  if (existsSync(tsupPath)) {
    const before = readFileSync(tsupPath, "utf8");
    const after = before.replace('entry: ["src/index.ts", "src/mcp-http.ts", "src/mcp-stdio.ts"]', 'entry: ["src/index.ts"]');
    if (after === before) throw new Error("tsup.config.ts 的 entry 锚点没匹配上，公开版会构建失败");
    writeFileSync(tsupPath, after, "utf8");
  }
  const pkgPath = path.join(opts.out, "daguahub/apps/server/package.json");
  if (existsSync(pkgPath)) {
    const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
    delete pkg.dependencies["@modelcontextprotocol/sdk"];
    writeFileSync(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`, "utf8");
  }

  writeFileSync(path.join(opts.out, "LICENSE"), LICENSE, "utf8");
  writeFileSync(path.join(opts.out, "CONTRIBUTING.md"), CONTRIBUTING, "utf8");
  // 本仓库 EOL 混用且有契约，禁止 Git 自动转换，否则 checkout 出来的字节会和仓库不一致
  writeFileSync(
    path.join(opts.out, ".gitattributes"),
    [
      "# 本项目 EOL 混用且有约定（界面入口文件 CRLF，其余 LF）。",
      "# 让 Git 不做自动换行转换，checkout 出来的字节与仓库完全一致。",
      "* -text",
      "",
      "*.png binary",
      "*.jpg binary",
      "*.jpeg binary",
      "*.webp binary",
      "*.gif binary",
      "*.mp4 binary",
      "*.ico binary",
      "*.woff binary",
      "*.woff2 binary",
      "",
    ].join("\n"),
    "utf8",
  );
  mkdirSync(path.join(opts.out, ".github/ISSUE_TEMPLATE"), { recursive: true });
  writeFileSync(path.join(opts.out, ".github/ISSUE_TEMPLATE/bug_report.yml"), BUG_REPORT, "utf8");
  writeFileSync(path.join(opts.out, ".github/ISSUE_TEMPLATE/config.yml"), ISSUE_CONFIG, "utf8");
  writeFileSync(path.join(opts.out, ".github/pull_request_template.md"), PR_TEMPLATE, "utf8");

  const walk = (dir) =>
    readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
  const files = walk(opts.out);
  const bytes = files.reduce((sum, f) => sum + statSync(f).size, 0);

  console.log(`公开副本：${opts.out}`);
  console.log(`  文件 ${files.length} 个 / ${(bytes / 1024 / 1024).toFixed(1)} MB`);
  console.log(`  复制 ${kept.length} 个跟踪文件，剔除 ${skipped.length} 个内部文件`);
  if (skipped.length) {
    const byDir = new Map();
    for (const rel of skipped) {
      const key = rel.includes("/") ? rel.split("/").slice(0, 2).join("/") : rel;
      byDir.set(key, (byDir.get(key) || 0) + 1);
    }
    for (const [key, count] of [...byDir].sort((a, b) => b[1] - a[1])) console.log(`    剔除 ${key} × ${count}`);
  }
  console.log("\n下一步：");
  console.log(`  cd "${opts.out}/daguahub" && pnpm install && pnpm -r build   # 确认公开副本能独立构建`);
  console.log(`  cd "${opts.out}" && git init && git add -A && git commit -m "init"`);
}

main();
