# 发到 GitHub 的步骤

公开副本已经生成并验证过（`E:\Daguahub-public`，420 文件 / 22.5 MB，`pnpm install && pnpm -r build` 通过、服务能起、health 200）。下面是把这份副本变成线上仓库的完整动作，**加远程与 push 需要你点头**，脚本不会自己做。

## 1. 生成（随时可重跑）

```powershell
cd E:\Daguahub
node daguahub/scripts/prepare-public.mjs --out E:\Daguahub-public --force
```

它只取 `git ls-files` 跟踪的文件，所以 `models/`、`library/`、`data/`、`node_modules/` 天然进不去。剔除的东西：

| 剔除 | 为什么 |
| --- | --- |
| `daguahub/docs/开发纪要/`（213 篇）、`docs/开发纪要/`（94 篇） | 内部试错过程，含本机绝对路径与第三方产品逆向记录 |
| `daguahub/docs/评审/`、`daguahub/docs/调研/`、`工程复盘-2026-11-20.md`、`语料落地台账.md` | 同上 |
| `AGENTS.md` | 含本机记忆索引（个人会话标题） |
| `PUBLISHING.md` | 内部发布清单，含本机 token 路径 |
| `mcp.ts` / `mcp-http.ts` / `mcp-stdio.ts` / `mcp.test.ts` / `test-mcp*.mjs` | GPT/MCP 是私有附加模块；主程序检测不到文件时正常启动（已实测） |

同时会改写两处让公开版能独立构建：`apps/server/tsup.config.ts` 的 entry 去掉 mcp 两个入口、`apps/server/package.json` 去掉 `@modelcontextprotocol/sdk` 依赖；并补上 `LICENSE`（MIT）、`CONTRIBUTING.md`、`.gitattributes`（禁止 Git 自动换行，保住 CRLF/LF 契约）、`.github/` 的 Issue 与 PR 模板。

## 2. 验证公开副本（每次重跑都要做）

```powershell
cd E:\Daguahub-public\daguahub
pnpm install
pnpm -r build
node ..\..\Daguahub\.uicheck\_pub_smoke.mjs   # 或手动起 dist/index.js 打 /api/health
```

2026-11-27 实测：install 2.7 s（复用 store，0 下载）、`pnpm -r build` 全绿、服务起来 health 200、`/api/models` `/api/library` `/api/canvases` `/api/cloud/providers` 全 200、日志无 MCP 加载记录。

## 3. 建仓库并推

在 GitHub 网页新建仓库（**不要**勾选自动生成 README / .gitignore / LICENSE），名字建议 `daguahub`，公开。

```powershell
cd E:\Daguahub-public
git remote add origin https://github.com/lten44/daguahub.git
git branch -M main
git push -u origin main
```

仓库里的提交作者已设为 `Dagua <lten44@users.noreply.github.com>`（GitHub noreply 邮箱，公开安全，且会关联到账号）。

## 4. 打 tag 与 Release

```powershell
cd E:\Daguahub-public
git tag -a v0.3.0 -m "DAGUA工作台 0.3.0"
git push origin v0.3.0
```

然后 GitHub → Releases → Draft a new release：

- Tag：`v0.3.0`，标题：`DAGUA工作台 0.3.0`
- 说明：直接粘 `daguahub/docs/发布/2026-11-27-0.3.0-Release.md` 的正文
- 附件：上传 `E:\Daguahub\installer\output\DAGUA工作台-0.3.0-setup.exe`（128.73 MB，Release 单文件上限 2 GB，没问题）

**不要**把安装包提交进 git（`installer/output/` 已在 `.gitignore`）。仓库只放源码，安装包只做 Release 资产。

## 5. 仓库设置

| 项 | 值 |
| --- | --- |
| Description | 本地优先的 AI 无限画布：React Flow + Fastify Hub + 本地 ComfyUI，也能接云端图片/视频 API |
| Topics | `ai` `infinite-canvas` `react-flow` `comfyui` `electron` `fastify` `local-first` `text-to-image` `text-to-video` |
| Issues | 开启（模板已随仓库带上） |
| Discussions | 可选，装了之后可以收安装求助 |

## 6. 发布后

- 把 Release 链接贴进 README 顶部（现在是本地路径写法）。
- 有人报「装不上」时，第一件事要 `%APPDATA%\DaguahubDesktop\main.log`——现在日志会写明探测失败原因。
- 后续版本：改完源码 → `prepare-public.mjs --force` → 验证 → 提交 → tag → Release 换包。**不要**把主仓库（`E:\Daguahub`，含全部开发历史与本机路径）直接加远程推上去。
