# Daguahub

作者：Dagua

本地优先的无限画布 + ComfyUI 生成工作台。Qwen 文生图 / 图生图、KREA2 MJ 风格文生图、MOSS-Image 文生图、MiniMax H3 文生视频 / 首帧视频、画布持久化、任务取消与恢复、显存自动清理都已接入。

## 现在能做什么

- 无限画布：双击空白处添加节点，节点右侧 `+` 新建并连接下游，左右端口可拖拽连线。
- 多选与分组：左键框选、Ctrl/Shift 加选；2 个以上节点按 `G` 组成组，`Shift+G` 解组；中键拖动平移，默认箭头。
- 新 UI：极简顶栏 + 节点标题外置 + 选中节点底部 Prompt Composer + 底部悬浮 Dock，菜单和动效参考桌面 AI 画布。
- 换肤：顶栏调色板打开外观面板，支持深色/浅色 + 石墨、暖砂、雾蓝、森林、奶油、星夜 6 套卡片皮肤；选择写入 localStorage，切换深/浅色时有圆形揭示动效。
- 直接引用：Composer 的「画布参考」可把画布里任意图片/视频/音频/文本节点连到当前生成节点，自动切换模型模式并插入 `<Picture 1>` / `<Video 1>` / `<Audio 1>`。
- H3 接视频：视频节点连入视频/音频后自动切到「全能参考」，也可以在模式菜单手动切换。
- 节点上下文菜单支持「复制提示词」「复用提示词和参数」，快速派生同参数节点。
- MOSS-Image 接口：已接入 4 步 / 8 步 / 15 步 / 50 步、bf16 / int8 / FP8 实际权重，以及 MOSS 编辑；模型通过 `tools/link-moss-models.ps1` 硬链接进 ComfyUI。
- 画布交互：节点新增/删除/移动/连线/引用统一；拖入多文件自动网格排列；提示词输入 `@` 选择画布素材并建立引用；节点悬停可复制/删除；连线悬停出现剪刀、双击连线插入节点、拖拽显示语义提示；右键「创建副本」「在此处添加下游」，支持锁定/隐藏；多选对齐；顶栏多画布切换与独立资产库窗口。
- 单端口运行：生产模式由 `8765` 同时服务 API 和构建后的前端，`5173` 只在开发热更新时启用；`8188` 作为内部 ComfyUI 服务。
- 提示词抽屉：选预设后插入当前选中的文本或生成节点；资产抽屉支持搜索、预览、定位。
- Qwen 2.1 文生图：模型下拉（Pro / Fast）、比例/清晰度/步数/种子/张数、运行、进度、1–4 张结果、灯箱、下载。
- KREA2 文生图：INT8（12GB 友好）/ BF16（画质档）两种权重，原生 krea2 文本编码器、Qwen Image VAE、5 个 MJ 风格 LoRA 与 12 层 conditioning rebalance，10 步 / cfg1。真实 API 出图 768×1024 约 28 秒。
- Qwen 2.1 图生图：图片编辑节点，上传/连线 1–3 张参考图，自然语言修改，保留原构图。
- MiniMax H3 视频：文生视频 / 首帧视频，1–15 秒、24fps、480P/768P、原生音频、节点内播放。
- MiniMax H3 全能参考：最多 9 张图 + 3 段视频 + 3 段音频混合参考，用 `<Picture 1>`、`<Video 1>`、`<Audio 1>` 指定素材。
- MiniMax H3 对白驱动：把 Breeze TTS 2/上传的台词音频锁进 H3 AV latent，采样用锁音后的 latent、成片 mux 原音频，专门解决口型与台词对不上；需要一条人物参考图 + 一条音频。
- 短剧首尾帧硬接：同一 motion 连续组内，自动抽上一镜最后一帧作为当前 `i2v` 的首帧、当前分镜图作为尾帧，切点不再重置站位和机位；动作句默认只保留一个可见动作。
- 短剧人物面对面 Blocking：对话镜头统一指定谁在画面左、谁在画面右、共同眼高与对视关系，柜台/道具不挡脸；分镜图、普通视频与首尾帧硬接共用同一规则。
- 短剧 Blender 白模参考二版：Blender 固定面馆场景与白模走位作为 H3 `ref_videos`，对白镜走 AudioDrive、动作镜走白模参考生成；19 镜 54.9s 离线样片。
- 生成任务：后台队列、取消、刷新后自动恢复；状态与结果写回节点。
- 连线语义：文本连生成节点 = 提示词；图片/结果连生成节点 = 参考图，颜色和标签区分。
- 画布操作：拖拽文件上传、复制/粘贴/再制（含组和内部连线）、整理布局、导出/导入 JSON。
- 画布持久化：节点、连线、提示词、参数、生成结果地址写入 SQLite；刷新/重启不丢。
- 显存管理：生成结束后空闲 2 分钟软清理、5 分钟硬清理（卸载模型）；顶栏显示 VRAM，右上角可手动释放。
- 本地 ComfyUI 状态：顶栏显示在线/离线，VRAM 每 10 秒刷新。

## Dagua无限画布（自研）

作者：Dagua。设计说明：[docs/design/dagua-canvas.md](docs/design/dagua-canvas.md)、[画布交互](docs/design/canvas-interactions.md)、[MOSS 接口](docs/design/moss.md)、[桌面化建议](docs/design/desktop-packaging.md)。

**入口：运行仓库根目录的 `open-canvas.cmd`，或双击桌面快捷方式。**
生产模式会启动 Hub + ComfyUI，只暴露一个用户入口 `8765`，并打开：

```text
http://127.0.0.1:8765
```

需要 Vite 热更新时使用 `open-canvas-dev.ps1`，它会额外启动 `5173`。

手动启动：

```powershell
cd daguahub
pnpm install
pnpm --filter @daguahub/web dev
```

- 视觉：黑色底、细边框、全宽画布，只保留必要工具栏
- 数据：继续读写 Hub `/api/canvas`
- `daguahub-canvas` 只保留为参考，不作为成品入口，不再继续开发

## MCP 私有扩展

GPT / ChatGPT MCP 集成不包含在开源版本中，已从公开源码树分离。开源版本只保留本地画布与 Hub。

## 同类项目调研

在继续加功能前，先看了 GitHub 上的同类项目，结论写在
[docs/research/similar-projects.md](docs/research/similar-projects.md)：

- **Toonflow（MIT，20k stars，Vue/Bun）**：短剧/漫剧全流程 + 无限画布 + 资产 + 插件 + MCP + ComfyUI 自定义供应商，产品级底座。
- **basketikun/infinite-canvas（MIT，9.5k stars，React 19）**：React 画布 + 节点/插件 + Canvas Agent/MCP + Codex 插件，最接近当前技术栈。
- **ComfyTV（MIT/GPL 口径冲突）**：ComfyUI 原生画布 + 45 工具 MCP + 逐节点运行，最佳参考。
- **Tenney95/AI-Canvas-tauri**：Tauri + React Flow + ComfyUI + MCP，架构最像，但当前 source-available，不能复用代码。

**结论：Toonflow / basketikun 只作为参考，不作为成品底座。** Dagua 自己实现组件、样式和数据展示；MCP/ComfyUI 后端继续复用。

## 启动

生产模式（推荐，桌面快捷方式默认）：

```text
http://127.0.0.1:8765
```

`8765` 同时提供 API 和构建后的前端；`8188` 是内部 ComfyUI 服务。开发时使用：

```text
http://127.0.0.1:5173
```

手动启动（需要 Node.js 20+ 与 pnpm）：

```powershell
cd daguahub
pnpm install
pnpm dev
```

生产构建启动：

```powershell
pnpm -r build
node apps/server/dist/index.js
```

## 目录

```
daguahub/
  apps/server/                  Fastify Hub + SQLite + 显存调度
  apps/web/                     React + @xyflow/react 画布
  packages/core/                共享类型
  packages/comfy/               ComfyUI 客户端
  packages/models/              模型注册表
  packages/workflows/           Qwen T2I / I2I、KREA2 T2I、H3 T2V / I2V / 对白驱动工作流构建
  workflows/qwen-image-2.1/     原始工作流、提示词规则、冒烟脚本与输出
  data/daguahub.db              画布持久化（gitignore）
```

## 已完成的 P0 验证

- 删除 SeedVR2 节点 + 3.63 GB 模型；释放空间已确认。
- Qwen-Image 2.1 模型已移动到：

```
ComfyUI\models\diffusion_models\qwen_image_2.1_int8_convrot.safetensors
ComfyUI\models\diffusion_models\qwen_image_2.1_bf16.safetensors
ComfyUI\models\text_encoders\Qwen\qwen3vl_8b_fp8_scaled.safetensors
ComfyUI\models\text_encoders\Qwen\qwen3vl_8b_int8_convrot.safetensors
ComfyUI\models\vae\qwen_image_2.1_vae_bf16.safetensors
ComfyUI\models\checkpoints\sam3.1_multiplex_fp16.safetensors
ComfyUI\models\loras\Qwen\qwen_image_2.1_turbo_lora_avg_rank_178_bf16.safetensors
ComfyUI\models\loras\Qwen\bfs_head_v1.1_qwen_2.1.safetensors
ComfyUI\models\loras\Qwen\Anime2Real__Alpha.safetensors
```

- 冒烟结果：
  - T2I 512×512 / 20 步：首次约 30 秒（含加载），热态约 3 秒；输出 `workflows/qwen-image-2.1/smoke/smoke_t2i.png`。
  - I2I 512×512 / 20 步：约 20 秒；纸船由白变红，背景/光位保持；输出 `smoke/smoke_i2i.png`。
  - 画布端 1024×576 / 20 步：热态约 7–12 秒；结果已持久化。
- 显存扩展：`ComfyUI\custom_nodes\ComfyUI-Daguahub-Memory`
  - `GET /daguahub/memory/status`
  - `POST /daguahub/memory/soft`
  - `POST /daguahub/memory/free`
  - 实测硬清理：free 1.02 GB → 11.47 GB。
  - 自动清理已用 5s/10s 短周期验证；默认恢复 120s/300s。

## 已完成

1. 画布底座：React Flow、分组、多选、撤销/重做、复制/粘贴、整理、导入导出。
2. Qwen 2.1 文生图 / 图生图：参考图、批量结果、AI 扩写。
3. MiniMax H3 文生视频 / 首帧视频 / 全能参考 / 对白驱动 / 短剧首尾帧硬接：原生音频、时长/分辨率、图/视频/音频参考、对白口型锁定、切点帧连续、后台任务、取消、恢复。
4. 语义连线：文本作为提示词，图片/视频/音频作为参考素材。
5. 画布通过 Hub 的 `/api/canvas` 持久化。

## 可选后续

1. 分镜/批量串联、自动排队多个镜头。
2. 插件系统与资产库检索。
3. OAuth/稳定隧道、Tauri 安装包、CI。

## 当前限制

- 只有一个项目，画布持久化表固定为 `main`。
- H3 显存占用高，长视频会排到其它任务前面；12G 显卡建议先用 480P/5 秒。
- Quick Tunnel URL 是临时的；cloudflared 重启会换 URL（token 固定）。
- 如果 ChatGPT 只允许 OAuth，需要再做最小 OAuth；先试 None/无鉴权。
