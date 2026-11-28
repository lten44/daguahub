# DAGUA 工作台

> 本地优先的 AI 创作工作台：一条从剧本到成片的动线 + 一块无限画布 + 自己的显卡。
> 作者：Dagua · <https://github.com/lten44> · 许可证 MIT · 当前版本 0.3.0

DAGUA 工作台把「写剧本 → 分集 → 分镜 → 资产定妆 → 配音 → 出片」收进一个桌面程序里：本地跑 ComfyUI 出图出片，资产、任务、画布、剪辑工程都落在你自己的盘上，不登录、不上传、不订阅。

主界面只有一个**制作台**，七个环节一页到底；想要自由发散就去**无限画布**，那儿的每一张图、每一段视频都能拖回制作台当素材。

```text
制作台   ① 剧本  ② 分集  ③ 分镜板  ④ 分镜制作  ⑤ 资产定妆  ⑥ 配音  ⑦ 出片
画布     React Flow 无限画布 · 生成节点 · 分组 · 撤销/重做 · 多画布 · 资产库
后端     Fastify + SQLite（node:sqlite）· 任务队列 · 断点续传 · 全链路溯源
出片     ffmpeg：拼接 · 转场 xfade · 变速 · 倒放 · 字幕烧录 · 音频交叉淡化
```

## 能力

- **制作台动线**：剧本、分集、分镜板、分镜制作、资产定妆、配音、剪辑交付，七段共用一个页面，切段不丢上下文。
- **资产定妆**：人物/场景/道具按槽位出图（正面全身、四分之三侧、上帝视角…），槽位提示词按固定顺序拼装；一键补齐缺口，进度看得见。
- **无限画布**：生成节点、参考图连线、分组、多选对齐、自动整理、复制/粘贴/复制参数、右键菜单全套键盘可达。
- **本地生成**：Qwen 2.1 文生图/图生图、MOSS 文生图与编辑、MiniMax H3 文生视频/首帧/全能参考、Pika FL2V/Ref2V、YuE2 文生音乐与参考翻唱，视频可关音频只留画面。
- **云端兜底**：不装显卡也能出图——设置里填 OpenAI 兼容 / 火山方舟 / 硅基流动 的 Key，云端任务和本地任务走同一条链路（同样进度、取消、产物落 `library/generated`）。Key 只落本机 `data/cloud-providers.json`，接口只回「有没有填」。
- **剪辑台**：时间线吸附拍点（真实 BPM 分析）、片段转场、变速与倒放、字幕/文字轨烧录（自动折行）、成片导出 mp4。
- **模型中心**：登记多个模型目录（只读扫描，不动你的文件）、按显卡给装机档位、断点续传 + SHA-256 校验、ComfyUI 目录对齐。
- **环境体检**：`GET /api/system/doctor` 一次查七项（根目录可写、ffmpeg、字体、ComfyUI、引擎插件、磁盘、模型），缺什么直接告诉你补什么。
- **便携与干净**：便携根零系统目录（数据、临时文件、日志都在程序目录下），卸载时问一句要不要保留数据。

## 环境要求

- Windows 10/11（服务端与测试在 Node 22+ 上跑，macOS/Linux 的命令行部分同样可用）
- Node.js **22 或更高**（服务端用 `node:sqlite`）+ pnpm 9+
- 本地 ComfyUI（推荐 `ComfyUI_windows_portable`）
- NVIDIA 显卡：出图 6GB 起，视频建议 12GB 以上；没显卡就用云端模型

## 快速开始

### 用安装包（推荐给使用者）

从 [Releases](https://github.com/lten44/daguahub/releases) 下 `DAGUA工作台-0.3.0-setup.exe`，装到任意盘。数据默认就在安装目录里（`library\`、`models\`、`data\`），也可以在向导里单独指一个大容量数据目录（写进 `data-root.txt`，升级沿用旧值）。装完双击桌面快捷方式，Hub 在 8765。

### 从源码跑（开发者）

```powershell
git clone https://github.com/lten44/daguahub.git
cd daguahub\daguahub
pnpm install
pnpm -r build
```

把 ComfyUI 放好，并确认这两条路径存在：

```text
<仓库根>\ComfyUI_windows_portable\ComfyUI\main.py
<仓库根>\models\ComfyUI\
```

启动 Hub 与前端（开发模式，热更新在 5173）：

```powershell
pnpm dev
```

只跑服务端（生产模式，静态前端由 Hub 直接托管，访问 <http://127.0.0.1:8765>）：

```powershell
pnpm --filter @daguahub/server start
```

自己手动启动 ComfyUI 时，输出目录要指向 `library/generated`（自带的 `run_nvidia_gpu.bat` 已带 `--output-directory "..\library\generated"`）。忘了加也不丢：任务完成时工作台会把产物归档进 `library/generated`，再删掉 ComfyUI 里那份。

## 模型从哪来

模型权重有 300GB 级，不进 Git。三种方式任选：

1. **网盘模型包**：解压后按 [MODELS.md](MODELS.md) 的目录层级放进 `models/ComfyUI/`。
2. **HuggingFace**：MODELS.md 里每个文件都带仓库链接。
3. **魔塔 ModelScope**：国内直连镜像，同样列在 MODELS.md。

不想手动搬也行：模型中心可以登记你已有的模型目录（只读扫描、按文件名和体积对齐目录），命中就直接复用，不重复下载。

## 目录结构

```text
daguahub/            主程序（apps/web、apps/server、apps/desktop、apps/shared、packages/*）
resources/           模型资源清单与工作流包
scripts/             开发与运维脚本（open-canvas、start-*、stop-*、打包、验收）
installer/           Inno Setup 脚本（安装包产物不进 Git）
docs/                架构、规划、发布与工程复盘
library/             你的资产：generated 成片 / assets 资产库 / catalog 素材中心 / trash 回收站
models/              模型权重（不进 Git）
data/                状态与数据库（不进 Git）
```

## 开源副本里没有什么

这个仓库是**开源副本**，和服务作者本机的开发仓相比少了这些：

- **私有 MCP 扩展**（`apps/server/src/mcp*.ts` 及其测试）：作者自己用的自动化接口，不对外。
- **开发纪要、评审、调研**（`docs/开发纪要/` 等）：内部过程记录。
- **模型权重、ComfyUI 运行时、`node_modules`、构建产物、数据库、用户素材**：体积大或属于本地数据。

服务端在缺少 MCP 文件时会正常启动，不影响任何功能。

## 文档

- [MODELS.md](MODELS.md)：每个模型文件的大小与下载地址
- [ACKNOWLEDGEMENTS.md](ACKNOWLEDGEMENTS.md)：开源依赖署名与许可证
- [CONTRIBUTING.md](CONTRIBUTING.md)：提 issue 与改代码的约定
- `docs/`：架构说明、规划与工程复盘

## 开源致谢

DAGUA 工作台建立在 ComfyUI、infinite-canvas、MiniMax H3、Qwen-Image、MOSS、YuE、React Flow、Fastify 等开源项目之上，完整署名见 [ACKNOWLEDGEMENTS.md](ACKNOWLEDGEMENTS.md)。ComfyUI 本身是 GPL-3.0，本仓库不包含它的源码。

## 许可证

MIT，见 [LICENSE](LICENSE)。
