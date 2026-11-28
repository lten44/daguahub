# GitHub 同类项目调研（2026-11-01）

> 目的：在继续自研之前，确认有没有可以**直接复用/借鉴**的无限画布 + AI 生成 + ComfyUI + Agent 项目，避免重复造轮子。
> 数据来源：GitHub API（stars 为调研时点）+ 各仓库 README/package.json/LICENSE。
> 结论先行：**有，而且不止一个。最值得认真评估的是 Toonflow（MIT，20k stars）和 basketikun/infinite-canvas（MIT，9.5k stars）。**

---

## 1. 一张表

| 项目 | Stars | License | 技术栈 | 无限画布 | ComfyUI | MCP/Agent | 适合借鉴什么 |
|---|---:|---|---|---|---|---|---|
| [HBAI-Ltd/Toonflow-app](https://github.com/HBAI-Ltd/Toonflow-app) | 20,083 | **MIT** | Vue 3 + Vue Flow + Bun + Express | ✅ 剧本/分镜/资产/视频 | ✅ 自定义供应商接 ComfyUI | ✅ MCP + 插件 + Agent | **产品级底座**：短剧/漫剧全流程、节点/工具/插件架构、MCP |
| [basketikun/infinite-canvas](https://github.com/basketikun/infinite-canvas) | 9,489 | **MIT** | React 19 + Vite + Zustand + AntD | ✅ 画布/节点/素材/提示词库 | ❌ 主要 OpenAI 兼容 API | ✅ Canvas Agent + MCP + Codex 插件 | **React 画布底座**：画布操作、Agent 审批、插件 SDK、MCP 工具 |
| [tigerowo/infinite-canvas](https://github.com/tigerowo/infinite-canvas) | 1,466 | AGPL-3.0 | Next.js 16 + React + TS + Go | ✅ 画布/导演台/全景 | ❌ 云 API 为主 | ✅ Agent | 3D 导演台/全景交互（代码慎用，AGPL） |
| [jtydhr88/ComfyTV](https://github.com/jtydhr88/ComfyTV) | 1,157 | MIT（README 写 GPL-3.0，需核实） | ComfyUI 自定义节点 + Vue | ✅ 190 个 stage | ✅ 原生 ComfyUI | ✅ 45 工具 MCP + Bot + Skills | **ComfyUI 画布+MCP 最佳参考**：逐节点运行、快照、工具目录 |
| [Tenney95/AI-Canvas-tauri](https://github.com/Tenney95/AI-Canvas-tauri) | 302 | source-available（10k stars 转 MIT） | Tauri 2 + React 19 + React Flow 12 | ✅ 分镜/资产/视频剪辑 | ✅ 多 ComfyUI 服务器 | ✅ MCP stdio/HTTP | **架构最像 Daguahub**：Tauri/React Flow/ComfyUI/MCP；当前不可复用代码 |
| [artokun/comfyui-mcp](https://github.com/artokun/comfyui-mcp) | 881 | **MIT** | TypeScript | — | ✅ 控制面 | ✅ 38 工具 + 42 skills | **可直接用的 ComfyUI MCP 层**：图编辑、模型管理、生成 |
| [ATH-MaaS/Pixelle-MCP](https://github.com/ATH-MaaS/Pixelle-MCP) | 1,133 | **MIT** | Python + Chainlit | — | ✅ 工作流转 MCP 工具 | ✅ MCP | Workflow-as-Tool 设计 |
| [NickPittas/DirectorsConsole](https://github.com/NickPittas/DirectorsConsole) | 364 | **MIT** | Python + Web | ✅ 分镜画布 | ✅ 多 ComfyUI 节点 | ❌ | 多服务器队列/WS/分镜参数 |
| [crisng95/flowboard](https://github.com/crisng95/flowboard) | 492 | 无 LICENSE | Python | ✅ | ❌ Google Flow | — | 不建议复用代码 |
| [fancyboi999/Loomic](https://github.com/fancyboi999/Loomic) | 302 | MIT | TypeScript | ✅ | ❌ | Agent | AI 设计画布交互 |
| [leaferjs/leafer-ui](https://github.com/leaferjs/leafer-ui) | 4,472 | MIT | TypeScript | ✅ 引擎 | — | — | 无限画布引擎（我们已用 React Flow） |
| [DeadWaveWave/opencove](https://github.com/DeadWaveWave/opencove) | 1,647 | MIT | TypeScript | ✅ Agent 画布 | ❌ | ✅ | Agent/任务/知识画布交互 |

---

## 2. 重点项目的真实差异

### 2.1 Toonflow（最像“完整产品”）

**它已经有的：**

- 无限画布（Vue Flow）+ 文本/图片/视频/音频节点 + 分镜 + 角色/场景资产库。
- 短剧/漫剧生产流程：小说 → 剧本 → 分镜 → 图片 → 视频。
- 插件体系：`packages/nodes`、`packages/tools`、`packages/teams`、`packages/ext`，节点/工具/团队都可扩展。
- MCP：独立 `@toonflow/mcp` 包，Streamable HTTP + stdio，Bearer token，画布工具、节点工具、应用管理、技能资源；工具设计非常成熟。
- 本地部署（桌面/Android/Docker/服务器）、自选模型、**自定义供应商可接 ComfyUI 工作流**。
- MIT，20k stars，社区大。

**它没有直接给我们的：**

- 不是原生 ComfyUI 节点画布；ComfyUI 要走“自定义供应商适配”，需要自己写适配层。
- 没有 Qwen-Image 2.1 / MiniMax H3 的现成本地工作流包。
- 技术栈是 **Vue 3 + Bun**，不是我们现在的 React；fork 的学习/维护成本要算。
- MCP 也是本机 HTTP，ChatGPT 仍需隧道/插件；没有现成 ChatGPT 桌面连接。

**适合：** 如果你要的是“短剧/漫剧全流程 + 画布 + Agent + 插件市场”，它是最省事的底座；可以直接 fork，补 Qwen/H3 工作流和 ChatGPT 连接。

### 2.2 basketikun/infinite-canvas（最像“我们的 React 画布”）

**它已经有的：**

- React 19 + Vite + Zustand + AntD/shadcn，和我们的技术栈几乎一致。
- 无限画布：多选、复制粘贴、撤销重做、导入导出、项目持久化、WebDAV。
- 节点：文本/图片/视频/生成配置；生成参数、参考图、批量结果。
- **Canvas Agent**：本地 `@basketikun/canvas-agent` 连接 Codex/Claude Code；MCP 工具 `canvas_get_state`、`canvas_apply_ops`、`canvas_create_image_prompt_flow` 等；写操作由网页二次确认。
- 插件系统：节点类型/渲染/inspector/序列化/迁移/工具栏；TypeScript SDK。
- 提示词库：7 个内置来源 + 自定义源。
- Codex app 插件：自动注册 MCP、打开画布。
- MIT，9.5k stars。

**它没有的：**

- 没有原生 ComfyUI；主要是 OpenAI 兼容 API，密钥在浏览器。
- 没有短剧/分镜/角色资产库（比 Toonflow 轻）。
- 没有 ChatGPT 桌面连接（Canvas Agent 是本机 token/Codex 侧栏）。

**适合：** 如果你要保留 React、做一个“画布 + Agent + 插件”的工作台，它是最合适的 fork 底座；我们只需补 ComfyUI/Qwen/H3 provider 和 ChatGPT MCP。

> 注意：Flowlens Canvas 的包名是 `com.infinicanvas.app`，UI/功能与 basketikun 高度相似，**很可能同源/参考**。如果属实，MIT 上游给了合法借鉴空间；但仍不要反向工程闭源安装包。

### 2.3 ComfyTV（最像“ComfyUI 原生画布 + MCP”）

- 作为 ComfyUI 自定义节点运行，190 个 stage，覆盖 image/video/audio/music/panorama/2D/3D。
- **逐节点运行 + 上游快照**：重跑一个节点不会拖整条链。
- 45 个 MCP 工具：读画布、建/跑/等 stage、看真实像素、编辑原生 ComfyUI graph、管理 workflow binding。
- Bot + Agent Skills（含 H3 电影导演 skill）。
- 问题：它长在 ComfyUI 里，不是独立 Web App；LICENSE 是 MIT，但 README 末尾写 GPL-3.0，**许可证口径冲突**，复用前必须核实。
- 适合：借它的**逐节点运行/快照、工具目录、Skills**设计；不建议直接把它当 Daguahub 底座。

### 2.4 Tenney95/AI-Canvas-tauri（架构最像，但许可证不行）

- Tauri 2 + React 19 + React Flow 12，本地优先；ComfyUI 多服务器、MCP stdio/HTTP、插件、视频剪辑、3D 导演台。
- 当前是 **source-available**，不是 MIT；作者承诺 10k stars 后转 MIT。现在只有 302 stars，**不能复用代码**。
- 适合：读架构、看功能清单；不要复制实现。

### 2.5 artokun/comfyui-mcp（可直接用的零件）

- MIT，TypeScript，38 个 MCP 工具/42 个 skills，专门驱动本地 ComfyUI：读安装、改图、跑 workflow、管理模型/节点、释放显存。
- 我们的 Hub 不必自己重写所有 ComfyUI 工具；可以把 `comfyui-mcp` 作为“机器层”，Daguahub 作为“画布层 + 产品层”。
- 注意：它是控制面，不是画布；和我们的 MCP 可以并存/组合。

### 2.6 其他

- **Pixelle-MCP（MIT）**：把 ComfyUI workflow 自动转成 MCP 工具，零代码；适合借鉴 workflow-as-tool。
- **DirectorsConsole（MIT）**：多 ComfyUI 服务器并行、分镜、REST/WS；适合借鉴 job/queue/WS。
- **tigerowo/infinite-canvas（AGPL）**：3D 导演台/全景很强，但 AGPL；代码慎用。
- **Flowboard（无 LICENSE）**：不能复用。
- **leafer-ui（MIT）**：画布引擎；我们已用 React Flow，不必换。

---

## 3. 结论：不要再从零造“通用画布/分镜/资产/插件”

我们当前原型已经证明了：

- 本地 ComfyUI Qwen 2.1 T2I 能跑（512 热态 ~3 秒）。
- 画布 + 节点 + 连线 + 持久化 + 显存清理能跑。
- 自定义 MCP 能跑（16 工具，公网隧道可用）。

但这些只是“产品壳”的很小一部分。Toonflow/basketikun 已经花了大量时间做：

- 无限画布交互/撤销重做/多选/导入导出
- 节点/插件/SDK/序列化/迁移
- 素材库/提示词库/项目持久化
- Agent 侧栏/审批/多会话
- 分镜/角色/场景资产
- MCP 工具目录/资源/Skills

**继续自研这些 = 重复造轮子。**

---

## 4. 建议路线

### 先做 1 天评估（不要直接重写）

1. 跑 **Toonflow**（Bun/Docker/桌面任一方式），接本地 ComfyUI 的自定义供应商，跑一张 Qwen 图；看它的 MCP `getAppState` 是否能读到画布。
2. 跑 **basketikun/infinite-canvas**（Vite），用 OpenAI 兼容端点试画布/Canvas Agent/MCP；评估它的画布/插件/审批手感。
3. 对比四个维度：
   - 接 Qwen/H3 的时间
   - 接 ChatGPT 的难度
   - 技术栈维护成本（Vue/Bun vs React/Vite）
   - 许可证/社区/更新频率

### 评估后的选择

**A. 如果 Toonflow 的 ComfyUI 适配可行（推荐优先）**

- Fork Toonflow（MIT）。
- 把我们的 Qwen T2I/I2I、H3 工作流、提示词规则、DeepSeek 视觉接进去。
- 用它的 MCP/插件/资产/分镜；把 ChatGPT 隧道接到它的 MCP。
- 我们现有原型保留为“Qwen/H3 ComfyUI 适配器 + ChatGPT MCP 参考”，不继续扩 UI。

**B. 如果 Toonflow 的 Vue/Bun/ComfyUI 适配太重**

- Fork basketikun/infinite-canvas（MIT，React）。
- 加 ComfyUI provider（把我们的 `ComfyClient`/Qwen 模板/H3 模板移植过去）。
- 用它的 Canvas Agent/MCP/插件/画布；ChatGPT 接它的 MCP 或我们的 Hub MCP。
- 缺的分镜/资产库后补。

**C. 只有一种情况继续当前自研**

- 你明确只要“Qwen/H3 + 画布 + MCP”，不要分镜/资产/插件/多 Agent。
- 即使如此，也应：
  - 用 `artokun/comfyui-mcp` 替代自写 ComfyUI 工具层；
  - 用 basketikun 的 `canvas_apply_ops`/审批模式；
  - 用 Toonflow 的 MCP target/workspace/skill 资源设计；
  - 不再自写通用画布/分镜/资产。

---

## 5. 授权与合规

- **MIT**：Toonflow、basketikun、artokun/comfyui-mcp、Pixelle-MCP、DirectorsConsole、Loomic、leafer-ui、opencove。可复用/修改/商用，保留版权与许可文本。
- **AGPL-3.0**：tigerowo/infinite-canvas、Comfy-Org/comfy-mcp、super-agent-party。复制代码会触发 AGPL；除非你愿意 AGPL 开源。
- **source-available**：Tenney95/AI-Canvas-tauri；当前不可复用，等 10k stars 转 MIT。
- **无 LICENSE**：flowboard；默认保留所有权利，不要复制。
- **ComfyTV**：LICENSE 文件 MIT，README 写 GPL-3.0；**口径冲突，复用前必须让作者确认**，否则按 GPL 处理。
- **Flowlens**：闭源安装包；不要反编译/复制资源。

---

## 6. 和 Daguahub 的差异化

现有项目里，没有一个是完整组合：

- 本地 ComfyUI（Qwen 2.1 / MiniMax H3）
- 中文提示词规则（Qwen T2I/I2I + H3 音画 + 飞书知识库）
- DeepSeek 文本/视觉 + AI 扩写
- 任意 Agent 的 MCP（DSH/Claude/Codex/ChatGPT 桌面）
- 个人本地数据/显存管理

所以 Daguahub 的价值不在“再做一个画布”，而在**本地模型工作流 + 中文创作方法 + 跨 Agent 的 Hub**。这点应该保留。

---

## 7. 下一步（可执行）

1. **今天**：跑 Toonflow 和 basketikun 的本地 demo（不写代码），记录：
   - 能否接本地 ComfyUI Qwen
   - MCP 能否被 ChatGPT 桌面识别
   - 画布/节点/审批手感
2. **明天**：二选一 fork；把我们的 Qwen/H3 工作流和提示词规则移植过去。
3. **保留**：当前 `apps/server` 的 Qwen/H3 适配、MCP 16 工具、ChatGPT 隧道方案，作为移植源/fallback。
4. **不要**：继续在自研 UI 里加分镜/资产/插件/多 Agent，直到评估结束。

> 一句话：**画布/分镜/资产/插件这些“通用轮子”，用 Toonflow 或 basketikun；我们的精力放在本地 ComfyUI Qwen/H3 + 中文提示词 + ChatGPT/任意 Agent 的连接层。**
