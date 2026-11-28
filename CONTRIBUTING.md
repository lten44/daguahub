# 参与开发

## 先跑起来

工作区根在 `daguahub/`（`pnpm-workspace.yaml` 在那层），所以命令都要先进这一层：

```bash
cd daguahub
pnpm install
pnpm -r build                      # 共享包 → server → web
```

开发模式：`pnpm dev` 并行拉起 Hub 与 Web（默认 5173）；生产安装版固定 8765。
打便携目录：`node daguahub/scripts/pack-desktop.mjs`（在仓库根跑）。

## 提交前自查

```bash
cd daguahub
pnpm -r typecheck                  # 两端 0 错
npx vitest run                     # 全绿
node daguahub/scripts/ui-audit.mjs # 界面自检（在仓库根跑）
```

## 代码约定

- **路径只认一处**：目录解析走 `daguahub/apps/server/src/paths.ts` 与 `daguahub/apps/shared/path-layout.cjs`，不要在业务代码里拼 `"library"` / `"models"` 这类字面量。
- **跨端类型只认一处**：服务端与前端共用的结构放 `daguahub/packages/core/src/contracts.ts`，两端用 `export type { X }` 保持原导出面。
- **URL 是契约**：改路由要同步 `daguahub/apps/web/src/api`，不要只改一边。
- **文件编码**：`App.tsx` / `api/index.ts` / `styles/*.css` / `SettingsDialog.tsx` 是 CRLF，其余是 LF；改文件用编辑器或脚本的「读→改→写」，不要用会改编码的重定向。
- **别动用户数据**：`library/`、`data/`、`models/` 是本机运行数据，任何脚本都不要写进去。

## 提 PR

1. 一个 PR 只做一件事，说明「改了什么 / 为什么 / 怎么验的」。
2. 安装/启动类问题请附 `%APPDATA%\DaguahubDesktop\main.log`（或安装目录下 `main.log`）的对应片段。
3. 界面改动附截图，说明改前改后。

## 报 Bug

用 Issue 模板，里面会问：版本号、Windows 版本、安装目录、日志片段。缺日志的问题通常没法定位。
