# 2026-11-28 FreeVideo 融合方案

> 性质：架构规划（本轮不写实现代码）。评审通过后按第五节分阶段落地。
> 版本：**v7.1**（2026-11-28）——v7 基础上新增 **3.11 模型库共享：多路径 + 复用本地已有模型**（模型存放位置用户可选、扫描已有目录、验证后原地复用不重复下载），3.10 下载项与 9.2/9.3 同步；待验证补 31–33。
> 参照对象：FlashML-org/FreeVideo v0.6.7（代码 Apache-2.0；VDN-H3 权重受 MiniMax H3 社区许可约束）。
> 现状基线：`E:\Daguahub`，分支 `dm-rebuild`，HEAD `e602ad8`，`audit-surface` 路由总数 **135**，vitest **47 文件 / 280 用例**，`ui-audit` 合计 **4**，`audit-paths` 旧路径写法 **0 处**。

---

## 结论先行

用户打开工作台，看到的是**一套统一的三层壳**：顶栏中间是**项目切换器（一部剧 = 一个项目）**，左边一条窄导航（72px，不是功能菜单，而是**「原著→人物→剧本→分级→分镜→资产定妆→生成→剪辑」8 步生产步骤条**，当前步高亮、已完成打勾），中间是会随步骤切换的工作区，右边是默认收起的上下文抽屉（320px，选中对象时才滑出，内含**溯源时间轴**）。**没有桌宠**，主题只有「明暗 + 主色 + 密度」三样，所有视图共用同一套 Design Token。随时可开的常驻工具是：**自由画布 / 任务队列 / 模型中心 / 设置**。中间夹着**资产中枢**（人物/场景/道具/参考/音频的卡与槽位）——它是「导演台」与「生成面板」之间缺的那一层。进剪辑台后：中间是预览舞台和播放条，下面是多轨时间线（视频 V1 / 音频 A1·A2 / 文本 T1 / 字幕 S1），左侧是可折叠的素材与角色库，右侧是属性检查器与溯源，时间线正上方是一条「写一句描述 → 生成这一段」的生成条。它的素材直接来自工作台自己的生成产物与 `library/assets`，生成动作走现有 `JobSnapshot` 任务链路，导出的成片落 `library/generated` 并立刻在资产库可见，且**每个素材都能从成片一路溯源回原始提示词与种子**。

**先做资产，再做剪辑。** 整套方案的第一块地是「**资产中枢**」——人物 / 场景 / 道具的统一卡与多角度槽位，因为「同一个角色跨 10 个镜头不能是 10 张脸、同一场戏不能十个景」这件事只能从资产层解决；它排在阶段 1，后面所有视图都引用它。

一句话：**FreeVideo 的剪辑视图与生成面板，长在 DAGUA 已有的「导演大师」技能流水线上；整个前端同时收成一套三层壳（左导航 / 中工作区 / 右上下文抽屉）、去掉桌宠、皮肤收敛为「明暗 + 主色 + 密度」；后端只增 `/api/editor/*` 与 `/api/assets/casts/*` 新前缀，权重与推理仍归本机 ComfyUI/H3，不随包分发。**

**内核怎么内置（v5 新增，见第七章）：走「进程分离 + 契约桥」而不是整仓 fork**——`vendor/freevideo/<tag>` 只读内置、`apps/engine-host` 独立守护进程、`/api/engine/*` 反代，UI 用我们自己的 React 重写；这样既拿到它的编码与剪辑算法，上游升级只换 tag，权重始终运行时下载、不进安装包。**因为整仓源码融合省下的只是首版写 UI 的时间，代价是长期跟进 336 个无框架 JS 与 GPL/权重随包的双重限制。**

![DAGUA × FreeVideo 整体融合链路](2026-11-28-FreeVideo融合-链路图.png)

> 上图：一条链（小说 → 导演台 → 资产中枢 → 生成面板 → 剪辑台 → 成片）+ 一套三层壳；绿=已有、蓝=新建、灰=输入/产物。

再补一句更完整的样子（按漫剧一线反馈整理）：用户从**小说/原著**开始，在「**导演台**」里一路走完 `选题立项 → 创作大纲 → 人物画像（含性格/声音特点/表现力）→ 剧本 → 分级表（分集）→ 分镜表（按本机能力定尺寸与时长）→ 人物卡（四视图）→ 分镜提示词`（这条链的后端 **已经存在于** `extensions/skills.ts` 的 26 个 `STAGES` + `studioPipeline.ts`，缺的只是统一前端）；然后在「**生成面板**」里用自然语言描述、点画幅/时长/质量五档，拿到 FreeVideo 图 1 那种「39% · 正在生成第 1/2 步 · 已用时 3:32 · 预计还需约 6 分钟」的进度卡；最后进「**剪辑台**」把镜头拼成片，导出落 `library/generated`。模型/硬件则收在「**模型中心**」——就是 FreeVideo 图 2 那种「左侧模型卡片 + 右侧本机显存/温度/磁盘」的样子，而 `/api/model-hub` 与 `/api/hardware` + `VramStatus` 已经把数据备齐了。

---

## 〇、口径说明

| 项 | 口径 |
|---|---|
| 行数 | 以实测为准：`App.tsx` 2051、`api/index.ts` 947、`contracts.ts` 430、`server/src/index.ts` 2127；任务书里的 2140/2181 是旧值 |
| 路由数 | 只认 `node .uicheck/audit-surface.mjs` 的「路由总数 135」；它只统计 `apps/server` 里 `app|fastify|server.<verb>("路径")` 形式 |
| FreeVideo 源码 | 已全量落地到 `E:\Daguahub\.tmp-freevideo\web`（266 个 js/html），下文所有 FreeVideo 行为均来自该份源码，不凭印象 |
| 日期 | 系统时间 2026-11-28 |
| 版本 | v4：按 m00419「**资产管理（含场景）是重中之重**」——资产中枢从阶段 5 提到**阶段 1**、3.8 从落点扩成完整规格（数据模型 v2、槽位×生成策略、版本与锁槽、引用解析、一键补齐、8 条路由、硬验收指标）；阶段重排后路由 135 → **162**。v3 增补：整体融合（第四节三层壳/四组导航/旧视图收拢/桌宠下线/皮肤收敛）+ 3.8 资产中枢 + 阶段扩为 7 个。URL、数据根、`tools/` 三条硬约束始终不变 |

---

## 一、FreeVideo 界面与交互清单

### 1.1 五个顶层视图（`view_navigation.js`）

| 视图 key | 名称 | 是什么 | 与工作台的对应 |
|---|---|---|---|
| `studio` | 创作面板 | 节点参数 + 生成条的单片创作面板（`panel_shell` 三栏） | 已有「短剧创作台」与生成节点，不搬 |
| `image` | 图像视图 | 本机生图的画布式工作区 | 已有自由画布 + 灯箱，丢弃 |
| `nodes` | 节点视图 | 就是 ComfyUI 自己的节点图 | 对应自由画布（React Flow），不复用其实现 |
| `editor` | 剪辑视图 | 全屏多轨剪辑台（本方案主角） | **新建「剪辑台」** |
| `autopilot` | AI 全自动 | 连接卡 + 对话 + 任务灯，一条龙到剪辑 | 并入现有「Agent 助手」 |

五种视图共享一个 header：`brand + navigation + headerActions`（手机访问 / 教程 / 反馈 / 设置）。默认 `currentView='nodes'`。

**继承判断**：五视图的「顶层切分」是信息架构，要继承；header 的具体按钮是实现细节，丢弃。

### 1.2 剪辑视图的屏区划分（`editor.js:340-470`）

外层 `dialog.fv-studio.fv-editor`，纵向四段 + 两侧栏：

| # | 区域 | DOM 锚点 | 尺寸与折叠 | 职责 |
|---|---|---|---|---|
| 1 | 顶栏 | `header.fv-header.fv-ed-top` | 高 48，常驻 | 返回、项目名（点击改名菜单）、保存态（`saveState`：已保存/保存中/冲突/仅内存）、导出（`exportBox`：整片或选中区间） |
| 2 | 项目行 | `div.fv-ed-project-row` | 高 36，常驻 | 项目元信息胶囊：分辨率、时长、帧率、轨道数 |
| 3 | 左栏·素材库 | `aside.fv-ed-library` | 320px；≤1280 折叠为 44px `rail`，点开是覆盖舞台的抽屉 | 两个 tab「作品 / 已导入」+ 搜索 + 导入；卡片列表（缩略图、时长、来源标记） |
| 4 | 中栏·舞台 | `section.fv-ed-preview` | `flex:1`，16:9 letterbox 居中 | `video` 元素 + 文本/字幕 overlay + 安全框 + 空态引导 |
| 5 | 播放条 | `div.fv-ed-transport` | 高 40，常驻 | 播放/暂停、逐帧前后、时间码（`当前帧 / 总帧`）、音量、全屏 |
| 6 | 生成条 | `div.fv-ed-genbar` | 高 ~76（有 tray 时更高） | 「描述这一段」textarea + 生成/取消/继续 + 采样菜单（二采、质量档）+ 浮动 tray |
| 7 | 时间线 | `div.fv-ed-tracks` | `flex:1`，最小 180 | 标尺 + 轨道头列（120）+ 轨道行（40 / 触屏 48）+ playhead + 吸附线 + 选区 |
| 8 | 缩放条 | `div.fv-ed-zoom` | 高 32 | 缩放滑杆 1–160 + 「适配」 |
| 9 | 右栏·检查器 | `aside.fv-ed-adjust-host` | 320px；折叠为 rail | 选中 clip 的属性（变换、速度、音量、文本样式），控件为 slider/number/segmented/toggle |
| 10 | 横幅 | `notices` | 顶部覆盖 | 错误、磁盘满、任务失败、导入失败 |

折叠规则（`panel_shell.js`）：左右两栏都能折成 `rail`；`<1280px` 两侧默认 rail，点开为覆盖舞台的抽屉，**同时只开一个**；竖屏（portrait ≥720）时设置抽屉盖在右侧 works 之上，works 在下方展开。body 上挂 `data-left/right/narrow/tall/drawer/below` 六个状态位。

### 1.3 每个面板的职责与依赖状态

| 面板 | 职责 | 依赖状态（`editor_state` / `editor_model`） |
|---|---|---|
| 素材库 | 把 source 插到轨道；导入新素材 | `store.sources`、`state.playhead`、`state.selection` |
| 舞台 | 按 playhead 合成预览 | `state.playhead`、`doc.tracks`、`doc.width/height` |
| 播放条 | 驱动 playhead | `state.playhead`、`playing` |
| 生成条 | 对选区发起生成、取消、续写 | `state.selection`（kind/parts/rangeDraft）、`passMode`、`effort`、`actions.*` |
| 时间线 | 编排：移动、裁剪、切分、框选 | `doc.tracks`、`state.playhead/selection/zoom`、`history` |
| 检查器 | 改 clip 参数 | `state.selection → clip` |
| 顶栏项目行 | 生命周期：改名、保存、导出、冲突处理 | `store.saveState`、`store.revision` |

### 1.4 交互动作 → 触发 → 改哪个状态 → 调哪个后端

| 动作 | 触发 | 状态变化 | 后端调用 |
|---|---|---|---|
| 单击 clip | 选中单条 | `selection={kind:'clip',ids}` | 无 |
| Shift 单击 | 加选/减选 | `selection.ids ±` | 无 |
| 拖 clip 本体 | 换 `start`，跨轨换 `trackId`，吸附 8px 与节拍线 | `doc.tracks`（命令式，进历史） | 无（600ms 后防抖保存） |
| 拖 clip 左右边缘 | trim：改 `in`/`length`，不改 `start` 时联动后续 | `doc.tracks` | 无 |
| 空白处拖拽 | 框选区间 → `range`（`parts` 每段 24 的倍数） | `selection={kind:'range',parts}` | 无 |
| 播放头处切分（按钮/`S`） | 在 playhead 切当前 clip | `doc.tracks` | 无 |
| 空格 | 播放/暂停 | `playing` | 无 |
| ← / → | 单帧步进（Shift = 10 帧） | `state.playhead` | 无 |
| Ctrl+Z / Ctrl+Shift+Z | 撤销/重做 | 历史栈（有界 200 步，带 label） | 无 |
| Delete | 删选中 | `doc.tracks` | 无 |
| 右键 clip / 轨道头 | 上下文菜单（复制、粘贴、分离音视频、静音、锁定、删除） | 按项 | 无 |
| 从素材库拖到轨道 | `MIME application/x-freevideo-source`，视频进 V1 尾、音频落 playhead | `doc.tracks` | 无 |
| 生成条点「生成」 | 对选区/playhead 生成一段 | 插入 `pending:'running'` 的占位 clip | `POST /api/generate`（现有）→ 轮询 `JobSnapshot` |
| 生成条「取消」 | 取消运行中的 job | 占位 clip 标 `stopped` | 现有取消链路 |
| 文本轨双击 | 编辑文本/字幕 | `clip.text` / `rangeDraft.text` | 无 |
| 输入 `@角色` | 弹出角色库，选人 → 参考图 | `clip.ref` | 无（引用随生成请求带上） |
| Ctrl+滚轮 | 缩放时间线 | `state.zoom` 1–160 | 无 |
| 点保存态/冲突 | 处理 409 | `store.revision` | `GET/PUT /api/editor/projects/:id` |
| 点导出 | 渲染成片 | 新 job | `POST /api/editor/render`（新） |

要点：**除生成、导出、保存、波形/节拍、音轨分离这几类，其余全部是纯前端状态变化**。这一点决定了后面的分层——时间线是「本地文档编辑器」，不是「每步打后端」。

### 1.5 时间线 / 轨道模型

| 概念 | FreeVideo 定义（源码事实） | 结论 |
|---|---|---|
| 时间单位 | **帧**（`editor_model.js` `FPS = 24` 写死） | 继承「帧为单位」，但 fps 做成 `doc.fps` 字段（默认 24） |
| 轨道 kind | `video`(v1) / `audio`(a1,a2) / `text`(t1) / `subtitle`(s1) | 原样继承四种 |
| 轨道顺序 | `TRACK_ORDER` 固定：V1 在上，A1、A2、T1、S1 依次 | 继承 |
| 轨道上限 | `RULES.maxTracks = 7`，`maxClips = 500` | 继承（服务端也校验） |
| clip 信封 | 统一对象，含 `source{kind:work|import|generated,id}`、`in`、`frames`、`length`、`start`、`speed(0.25–4)`、`reverse`、`speed_phase`、`speed_audio('follow'|'mute')`、`volume`、`text/text_kind/text_style`、`note`、`ref`、`link`、`pending(draft|queued|running|failed|stopped)`、`versions[]`、`take`、`made_text`、`splice{frames,audio_samples}`、`job` | 继承主干，砍掉 `versions/take/made_text/splice` 这类做「多版本与无缝拼接缓存」的实现字段 |
| 音视频配对 | `link` 字段双向指认，`pair()` / `linkedIds()` 成组操作（分离/合并、同步裁剪） | 继承（画外音的「分离音频」靠它） |
| 选区 | `kind = clip | gap | range`；`range = {start,frames,tracks[],parts[]}`，`parts` 每段 ≥48 帧且 24 的倍数、总和 = frames | 继承，`parts` 是「一个选区切成几个生成段」的载体 |
| 区间字幕 | `rangeDraft.text`：框一段就写整段字幕 | 继承 |
| 历史 | 有界 200 步、undo/redo 带 label、生成中的那一步 `holdGeneration` 挂起不可撤 | 继承到 `useEditorDoc` |
| 吸附 | `SNAP_DISTANCE = 8`（像素），另有 beat-lines 节拍吸附 | 继承，节拍线来自 `/api/editor/beats` |
| 缩放 | 滑杆 1–160 + fit；`frameToPixels(frame,zoom,fps)` | 继承 |
| 步进 | `RULES.step = 17`（帧） | **待验证：这个 step 是生成时长量子还是拖拽步进** —— 需读 `editor_genbar.js` 的 estimate 分支确认；本方案先按「生成时长按 1 帧对齐、拖拽 1 帧」实现 |

### 1.6 原生 JS 实现细节（丢弃）vs 信息架构（继承）

| 类别 | 具体项 | 处置 |
|---|---|---|
| 丢弃 | 手写 DOM 构造（`el()/h()/append`）、`dialog.showModal()` 全屏壳 | React 组件 + 路由视图 |
| 丢弃 | ComfyUI 宿主耦合：读写 `node.widgets` 拿 width/height/steps、`stopPropagation` 拦画布缩放、`ghost node` 处理 | 工作台无此宿主，参数走自家 `GenerationData` |
| 丢弃 | `localStorage outbox + navigator.locks` 客户端队列、单条 >2MB 跳过 | 改服务端 revision 乐观锁（第 3.1 节） |
| 丢弃 | `document.fonts.ready` 量宽、canvas 2D `measureText`、`getComputedStyle(::after)` 量伪元素 | 用 CSS 约束宽度 |
| 丢弃 | `ResizeObserver` 手写头部压缩、pointer capture 手写拖拽、自建 i18n `t()`、动态 `import()` 分包 | 用现有 `usePopoverMenu`/`live.ts` 与常规 React 事件 |
| 丢弃 | `editor_poster` 首帧截取、`editor_opening` 开场三选 | 简化：直接读项目，失败回空项目 |
| 继承 | 五视图顶层切分、三栏（左右可折叠成 rail，抽屉单开） | ✔ |
| 继承 | 帧为单位 + 四类轨 + `TRACK_ORDER` + 7 轨/500 clip 上限 | ✔ |
| 继承 | clip 信封主干（`source/in/length/start/speed/volume/link/pending`） | ✔ |
| 继承 | `clip | gap | range` 三种选区 + `parts` 分段 | ✔ |
| 继承 | 生成条（选区 → 描述 → 生成一个 clip，含二采/质量档） | ✔ |
| 继承 | 右侧检查器控件族（slider/number/segmented/toggle） | ✔ |
| 继承 | 素材库 → 轨道拖放（MIME 换成本地常量） | ✔ |
| 继承 | `@角色` 提及 → 参考图（≤3 人） | ✔ |
| 继承 | 能力曲面（尺寸 × 时长可行域 + 预估耗时） | ✔（合并进机器能力视图） |
| 继承 | 任务灯 / 任务卡片（生成中进度、失败重试） | ✔（合并进 Agent 与剪辑台共用的 TaskCard） |

---

### 1.7 生成面板与进度卡（用户提供图 1，FreeVideo「创作面板」实测）

这一屏是漫剧团队明确点名「做得很直观」的部分，逐块拆：

| 区块 | 内容（图 1 实测） | 状态 | 后端 |
|---|---|---|---|
| 描述框 | 标题「描述」+ 右上三个小图标（素材/历史/模板）；多行 textarea，内含镜头号与自然语言（`镜头 7 (0:00)：Reverse angle close-up, @薛莎 sighs, ...`），下方「声音：Distant wind rustling…」 | 文本框内容 | 无 |
| 引用行 | chip：`素材 5`、`@ 角色`、`✦ 增强`；下方「原文 / 改写」分段 + 重掷按钮 | 引用列表、改写模式 | 无 |
| 画幅与尺寸 | 一行胶囊 `16:9 · 0.5M`，点开选比例与像素档（0.5/0.75/0.98/1.5/2 MP） | width/height/aspect/pixels | 无 |
| 时长 | `− 13 秒 +` 步进器 | duration（秒） | 无 |
| 质量 | 五档分段：`极速 / 轻量 / 标准 / 精细 / 极致`；右侧「约 9 分钟 · 含首次准备」；档位下有解释小字（「更快，画面细节可能闪烁」） | effort/passMode | 无（估算走 `/api/editor/capabilities`） |
| 二采 | 「二采」开关（两遍采样，先粗后精） | two_pass | 无 |
| 提交 | 主按钮「加入队列 约 9 分钟」+ 右侧下拉（更多提交方式） | 提交 | `POST /api/generate` |
| 进度卡 | 中央大号 `39%` + 「正在生成 · 第 1/2 步」+ 进度条 + 「已用时 3:32　预计还需约 6 分钟」；底部「下载报告」 | job.progress/note/startedAt | 复用 `JobSnapshot` 轮询 |
| 作品库 | 右侧 tab「作品 / 信息 / 队列 1」+ 搜索 + `全部 / 收藏` + 缩略图网格（星标=收藏） | 列表状态 | `/api/library` + `/api/assets` |

**继承判断**：这一屏整体是「信息架构」——**要继承**（尤其进度卡的三个数：百分比、第几步、已用/预估）。它的 `document` 级挂载、`t()` 文案表、缩略图懒加载是实现细节，丢弃。

> 注：图 1 的「已用时 / 预计还需」是按已渲染步数线性外推得到的，不是精确 ETA；我们照抄这个口径，文案统一写「约」，避免被用户当承诺。

### 1.8 模型中心（用户提供图 2，FreeVideo「设置 → 模型」实测）

| 区域 | 内容（图 2 实测） | 工作台对应 |
|---|---|---|
| 左设置导航 | 分组：模型与下载（模型/下载/LoRA）、使用（生成/外观/助手）、存储、维护（页面检查/高级/版本与更新/新手指引）；底部版本号 `FreeVideo 0.6.14` + `Esc` 关闭 | 现有 `SettingsDialog.tsx` 的左导航结构 |
| 中·模型列表 | 「图像模型」卡片：`H3 Image`（图像视图默认模型，图中文字清晰）、`Qwen-Image 2.1`（另一种画风，最大约 4 MP）、`MOSS-Image`（根据文字提示出图，最大约 4 MP）；「附加模型」：`替换人物模型`（打开时自动下载）、`全部质量档位`（约 2.1 GiB，提前准备，切档不用再等下载）；「高级：安装位置与模型文件夹 `D:\FreeVideoSuite\FreeVideo\FreeVideo-engine`」；右上「检查安装」 | `/api/model-hub` 的 `HUB_MODELS` 卡片 + `hubDownloadItems`（下载器共用同一进度面板） |
| 右·本机卡 | `NVIDIA GeForce RTX 3060` / 显存 `7.1 GiB / 12.0 GiB` + 进度条 / 温度 `43 °C` / 磁盘可用 `88.7 GiB` / `FreeVideo 占用` / 临时文件 `740.3 MiB` | `/api/hardware`（`HardwareInfo`）+ `/api/comfy/vram`（`VramStatus`）+ 磁盘统计 |

**关键事实**：图 2 的「安装位置 = `...\FreeVideo-engine`」说明 **FreeVideo 是把推理引擎（ComfyUI 一类）封在自己目录里一起装**。工作台的对应物是 `models/ComfyUI` + `packages/comfy` 客户端 + `packages/models` 清单——**结构等价，只是不在同一个安装目录**。所以模型中心这块「新建工作量为零，只做 UI 对齐」。

**继承判断**：卡片 + 本机侧栏 + 「检查安装」按钮是信息架构，继承；它的本地 engine 目录布局、自动下载到自家目录是实现细节，丢弃（我们走 `modelHub` 的下载器与 `models/ComfyUI`）。

## 二、映射表

### 2.1 总表

| FreeVideo 元素 | 工作台现状 | 处置 | 理由 | 风险 |
|---|---|---|---|---|
| 五视图导航（studio/image/nodes/editor/autopilot） | `WorkspaceNav` 四层分组 + `WorkspaceEntry` 联合类型 | 改造 | 已有导航体系，只加 `editor` 一项 | 无（联合类型扩展是编译期约束） |
| 剪辑视图外壳（editor.js 四段 + 两侧栏） | 无 | 新建 `EditorWorkspace.tsx` | 工作台没有任何时间线视图 | 新样式需过 `ui-audit` token 规范 |
| `editor_library` 素材库 | `/api/library`、`/api/assets`、`CatalogPicker` | 改造 | 数据源现成，只缺卡片列表与拖放 | 大文件（>8GiB）拒绝逻辑要保留 |
| `editor_player`/预览舞台 | 有 `video` 播放（MediaNode/灯箱） | 新建 | 舞台是多 clip 合成预览，不是单文件播放 | 浏览器解码兼容（webm/mov） |
| `editor_transport` 播放条 | 无 | 新建 | 同上 | 逐帧 seek 精度 |
| `editor_genbar` 生成条 | `GenerationNode` 参数面板 + `submitGeneration` | 改造 | 生成入口已在 `api/index.ts` | 选区语义（range.parts）要新建 |
| `editor_tracks` 时间线 | 无（`CutPanel` 是整条按镜序拼） | 新建（核心工作量） | 全案最有价值的一块 | 500 clip 性能、撤销栈内存 |
| `editor_adjust` 检查器 | `ui/slider.ts`、`fieldValidity` | 新建（复用控件） | 控件族已有 | 无 |
| `editor_text` / `editor_text_model` 文本与字幕 | `/api/storyboard` 有台词文本，无轨 | 新建 | 文本轨是剪辑刚需 | 字幕烧录依赖 ffmpeg libass（待验证） |
| `editor_speed` 变速/倒放 | 无 | 新建 | 时间线基本能力 | 导出侧 `atempo/setpts` 质量 |
| `editor_stems` 音轨分离 | `/api/voices/separate`（`startSeparate`/`pollSeparate`） | 复用 | 已是同功能 | 待验证：能否直接吃时间线 clip 的音轨 |
| `editor_record` 录音 | 无 | 新建（`MediaRecorder`） | 配音补录刚需 | 权限/设备选择 |
| `editor_voice`/`editor_narration`/`editor_music` | `/api/voices/*`（1491 音色）、`/api/audio-service/*` | 改造 | TTS 与 BGM 后端已有 | 旁白比选区长的安放规则要定 |
| `editor_references` 参考图 | `GenerationData.referenceUrls/Videos/Audios` | 复用 | 字段现成 | 无 |
| `editor_room` 复制粘贴 | 画布剪贴板 `useCanvasClipboard` | 新建（剪辑台独立剪贴板） | 两套剪贴板语义不同，不能混 | 快捷键冲突（画布 vs 剪辑台） |
| `editor_store` 保存队列 | `canvasPersistence` + `saveState` | 改造 | 保存态 UI 模式可借 | 冲突策略要重写为 revision |
| `editor_notes` 片段备注 | 无 | 新建（`clip.note` 存 doc） | 低成本高价值 | 无 |
| `editor_menu`/`toolbar_more`/`a11y` | `ui/menuKeys`、`usePopoverMenu`、`a11y` 惯例 | 新建（复用工具） | 无障碍与键盘导航必须一致 | 无 |
| `editor_poster`/`editor_opening` | 无 | 丢弃/简化 | 收益低 | 无 |
| `cast_library` 角色/场景/道具库 | `/api/characters`（id/name/note/音色/ref_path）+ `library/assets` + `assetReferences` | 改造 | 有轻量角色表，缺四视图与槽位 | 四视图生成成本 |
| `cast_generate` + `cast_face_crop` 四视图生成 | 图生图（qwen21-edit）现成 | 新建（前端流程 + 复用生成） | 等价能力已具备 | 人脸一致性需要人工抽检 |
| `cast_mention` @提及 | 无 | 新建 | 生成提示词要能引用角色 | 最多 3 人上限要写死 |
| `autopilot` 驾驶舱（对话+任务灯+一键进剪辑） | `/api/agent/*` + `AgentPanel.tsx`(891 行) | 改造（并入，不新建） | 已有对话+提案+任务面板 | 功能重叠导致第四套? 见 2.3 |
| `agent_connect` 连接卡 | 本机即本人（Electron 拉起 Hub） | 丢弃连接卡 | 无「连接远端 agent」场景 | 无 |
| `capability_view` 能力曲面 | `/api/hardware` + `/api/comfy/vram`(`VramStatus`) | 改造合并 | 数据齐，缺曲面与预估 | 预估算不准要标「约」 |
| `audio_original` 原声 | clip `volume` + `speed_audio` | 复用语义 | 无需模块 | 无 |
| `browser_extension` | 无 | 丢弃 | 与桌面端无关 | 无 |
| 生成面板（描述/画幅/时长/质量五档/二采/加入队列，图 1） | `GenerationNode` 参数面板 + `submitGeneration`（`GenerationData` 已有 `prompt/width/height/steps/aspect/resolution/duration/fps/n/maxDuration`） | 改造 | 字段几乎一一对应，只缺「质量五档」与「二采」两个语义层 | 质量档要映射到 `steps`/`cfg`，需按模型定表 |
| 进度卡（39% · 第 1/2 步 · 已用/预估） | `JobSnapshot.progress/note/startedAt` + `TaskPanel`/`TaskQueue` | 改造（抽共用 `JobProgressCard`） | 数据齐，缺统一样式与「第几步」文案 | ETA 是外推值，必须标「约」 |
| 模型中心（卡片 + 本机侧栏，图 2） | `/api/model-hub`（`HUB_MODELS` + 按显存 recommended + `hubDownloadItems` 共用下载进度）+ `/api/hardware` + `VramStatus` | 改造（纯前端对齐） | 后端已完备，`SettingsDialog` 已有左导航 | `SettingsDialog.tsx` 是 CRLF，注意 EOL |
| 「导演大师」26 阶段流水线 | `extensions/skills.ts` 的 `STAGES`（26 项）+ `studioPipeline.ts`（逐集串跑，`DEFAULT_CHAIN=[outline,scriptWrite,boardSplit]`）+ `studioProjects/studioEpisodes/studioBoard` | 改造（统一成「导演台」视图） | 能力全在，但散在 4 个旧视图里，缺一条可视化主线 | 旧视图「不要再往里加」，所以新建视图而非改旧视图 |

### 2.2 最关键决定：编辑器工作区是「画布节点类型」还是「并列第二个主视图」？

**我建议：并列的第二个主视图（`editor` 导航项 + 画布上「剪辑工程」节点作为入口引用），因为**——
1. 时间线 + 多轨 + 播放头 + 逐帧拖拽是「全屏编排器」的形态，塞进画布卡片会同时出现「卡片内滚动条 + React Flow 画布平移缩放」两套手势，必然互相打架（FreeVideo 自己也是全屏 `dialog`，不是卡片，这是它信息架构的一部分）。
2. 画布职责是「素材与生成的图（上游）」，剪辑台职责是「编排与成片（下游）」，两者用 `projectId` + 产物 URL 连接，边界清晰；合并会让画布节点 data 承担 GB 级文档，直接撞上 `PUT /api/canvas` 的 8MB 上限。
3. 成本可控：`WorkspaceEntry` 加一个字符串 + `activePanel` 加一个分支即可，不需要新导航层。

方案细节：画布上新增节点种类 `editorProject`，`data = { title, kind:'editorProject', projectId, durationFrames }`（≤120 字节）。双击 → 打开剪辑台并聚焦该项目；剪辑台「插入到画布」把导出产物变成 `video` 节点。**不选「画布节点内嵌」因为**卡片内嵌要么牺牲时间线高度，要么牺牲画布可读性，两头不讨好。

### 2.3 autopilot 会不会变成第三套 Agent？

| 现存 | 位置 | 结论 |
|---|---|---|
| `/api/agent/*`（sessions / messages / chat / proposals / apply / discard） | `extensions/agent.ts`，8 条路由 | 唯一 Agent 后端 |
| `AgentPanel.tsx`（891 行）+ `agentPanel.css` | `apps/web/src/studio/` | 唯一 Agent 前端 |
| `drama/` 导演域 | 分镜规划与镜头生成 | 是「按剧本批处理」，不是对话 Agent |
| FreeVideo `autopilot` | 对话 + 任务灯 + `edit` 回调进剪辑 | **并入 AgentPanel**：只补两块 UI（顶部任务灯条、对话里的产物卡片带「进剪辑台」按钮），不新增第 4 条链路 |

**我建议：autopilot 只贡献「任务灯 + 产物卡片 + 一键进剪辑」三个 UI 件，不贡献任何后端，因为** 再建一套 Agent 会带来三份会话存储、三份提案确认逻辑，维护成本指数上升；而「对话生成 → 进剪辑」这条价值链只需要 `AgentPanel` 的 `edit` 回调改一行，跳到 `activePanel='editor'`。

### 2.4 editor_stems / editor_record / editor_speed 与既有 ffmpeg 的关系

| FreeVideo | 工作台已有 | 处置 |
|---|---|---|
| `editor_stems`（dialogue/music/ambience 三 stem） | `/api/voices/separate`：`api.startSeparate` → `{jobId}`，`api.pollSeparate` 轮询 | 复用后端，前端只做「轨上右键 → 分离音轨 → 生成 3 条 A 轨」的交互 |
| `editor_record` 麦克风录音 | 无；`studioCut.ts` 有 `uploadStudioAudio`（上传成品音频） | 新建前端 `MediaRecorder`，录完走既有上传接口落 `library/assets` |
| `editor_speed` 变速/倒放 | `drama/directorMedia.ts` 有 ffprobe 度量与 ffmpeg 合并；`storyboardVideo.ts` 有镜头级合成 | 前端预览用 `playbackRate` + `preservesPitch`；**导出**用 ffmpeg `setpts`（视频）/`atempo`（音频），复用 `directorMedia` 的 ffmpeg 调用方式，不重写 |
| 时间线整片合成 | `extensions/studioCut.ts`（按镜序拼，无时间线） | 抽出 `ffmpegBin/runFfmpeg/pickOutput` 到 `apps/server/src/ffmpeg.ts` 共用，`studioCut` 与新 `editor/render.ts` 都调它（小重构，不改行为） |

### 2.5 capability_view 与 `/api/hardware` + `vramGuard` 怎么合并

`capability_view.js` 的本质：把「宽 × 高 × 时长」画成一张可行域曲面，标出 0.5/0.75/0.98/1.5/2 MP 五档预设，并给「约 N 秒/分钟」的耗时估计。

- 数据来源合并：尺寸/时长上限 ← 模型能力（`/api/models`、`packages/models`）；显存是否够 ← `VramStatus`（`/api/comfy/vram` 的 `vramFreeMb/queue/busy`）；机器档位 ← `HardwareInfo`（`/api/hardware`）。
- 落点：新增 `GET /api/editor/capabilities?modelId=&width=&height=`，一次返回 `{fps, maxSecondsPerClip, pixelPresets, vram: VramStatus, estimateSeconds}`；前端在剪辑台生成条右侧和设置页「机器检测」共用同一张曲面。
- **我建议：能力视图只做一张、两处复用（生成条内的「可生成范围」popover + 设置页机器检测 tab），因为** 两处分开写会得到两个互相矛盾的耗时估计，用户会不信这个数。

---

### 2.6 全链路对照：漫剧实际生产流程 × 现有阶段 × FreeVideo 元素

这是漫剧一线反馈的落点——**市面上多数工具不符合短剧实际生产流程**，所以这条链必须一步步对上，不能只做「生成 + 剪辑」。

| # | 生产步骤（用户口径） | DAGUA 现有落点（已存在） | FreeVideo 对应元素 | 处置 |
|---|---|---|---|---|
| 1 | 小说 / 原著导入 | `drama/novelScript.ts` → `POST /api/storyboard/novel` | 无（它没有原著环节） | 复用；导演台补「粘贴/导入小说」入口 |
| 2 | 提取人物**性格画像、声音特点、人物表现力** | `STAGES.characterProfile 人物画像` + `characterGap 补齐缺失角色`；声音走 `/api/voices/*`（1491 音色） | 无 | 复用；**缺口**：把画像里的「声音特点」映射到音色推荐（新建字段 → 音色筛选，标待验证） |
| 3 | 剧本 | `STAGES.scriptWrite 写剧本` / `scriptRevise 改剧本`（skills 含 `manju-script` 漫剧剧本） | 无 | 复用 |
| 4 | 分级表（分集） | `studioEpisodes` 分集表 + `studioPipeline` 逐集串跑（前一阶段产出喂下一阶段，落 `studio_episode_outputs`） | 无 | 复用；导演台把「每集 × 每阶段」做成矩阵视图 |
| 5 | 分镜表（**按模型能力**定尺寸/时长） | `STAGES.boardSplit 拆分镜` + `boardAdd/boardRevise` + `directorPlanning.sync-shots` | `capability_view`（尺寸 × 时长可行域曲面） | 复用 + **新**：把能力曲面接进分镜表的「建议单镜时长」（`/api/editor/capabilities`） |
| 6 | 人物卡 / **场景卡** / **道具卡**（多视图） | `/api/characters` 只有 `id/name/note/音色/ref_path`（单图）；`STAGES.sceneProfile/propProfile/standingProfile` 能产出场景/道具/站位的**文字描述与提示词**，但没有图 | `cast_library`（角色 6 槽 / 场景 3 槽 / 道具 1 槽）+ `cast_generate` 四视图 + `cast_face_crop` | **新建「资产中枢」**：人物 5 槽（正/四分之三侧/侧/背/脸）、**场景 5 槽（4 角度 + 上帝视角）**、**道具 2 槽（主体 + 细节）**；四视图复用 `qwen21-edit` 图生图（阶段 5） |
| 7 | 建模、音频制作 | 无本地 3D 建模；音频有 TTS/分离/上传 | `editor_voice/narration/music/stems`、`editor_record` | 音频复用并归入资产中枢的「音频」类；**明确排除**建模（不在本方案范围） |
| 8 | 分镜提示词（自然语言） | `STAGES.shotVideo 单镜视频提示词` / `episodeVideo 整集` / `framePrompt 分镜图提示词` | 生成面板「描述」框 + `@角色` 引用 | 复用；导演台「一句话进生成条」——把该镜的提示词直接灌进 `GenBar` |
| 9 | 生成 | `POST /api/generate` + `JobSnapshot` | 图 1 进度卡（`39% / 第 1/2 步 / 已用 3:32 / 预计 6 分钟`） | 复用任务链 + 新进度卡组件（阶段 3） |
| 10 | 剪辑 / 成片 | `CutPanel`（整条按镜序拼，无时间线） | 剪辑视图（多轨时间线） | 复用渲染底座，新建剪辑台（阶段 1-2、5） |

**结论**：`1→5` 与 `8` 的**能力全部已有**（`STAGES` 26 阶段 + `studioPipeline` + `novelScript`）；**`6` 是真正的缺口**——不是「四视图」一个点，而是**整层资产管理缺失**（人物/场景/道具都没有多视图与槽位，场景更连「4 个角度 + 上帝视角」都没有），这是本版新增「资产中枢」的原因；`9/10` 是 FreeVideo 强项，也是我们要新建的界面。

### 2.7 导演台已经有了，缺的是「资产中枢」这一层

先纠正一个事实：**导演台不是要新建**。`apps/web/src/DirectorWorkspace.tsx`（559 行）已存在，三个 tab：`项目与角色` / `分镜制作` / `视频与成片`，内置脚本→分镜、参考图、逐镜头、独立配音配乐（对白/音效/环境声/配乐四类 cue）、「一键出片」按阶段跑通。它和后端 `drama/` 六条 `/api/director/*` 就是漫剧团队说的「导演大师」。

真正的断层：导演台产出的是**文字与提示词**（人物画像、场景/道具/站位描述、分镜、镜头提示词），`/api/characters` 只存一张 `ref_path` 单图，`/api/assets` 只有 `upload / paths / open-library` 三条路径类接口——**没有任何「资产条目 + 多视图槽位」的模型**。于是从「导演台」到「生成面板」之间，缺一层**资产中枢**：把人物、场景、道具、参考图、音频收成可检索、可锁定、可被引用的资产卡。

**我建议：新增「资产中枢」（`assetHub`）——既是独立视图（导航「资产」组），也可作为面板嵌入生成面板与剪辑台；不改 `DirectorWorkspace` 一行代码，因为**——
1. 用户明确「旧视图不要再往里加」，而 `DirectorWorkspace` 是旧视图；新建视图是唯一不违反约束的做法；
2. 资产要被**三处**用（导演台的「项目与角色」、生成面板的 `素材 / @角色`、剪辑台的素材库），做成**独立视图 + 可嵌入面板**才能一处维护三处一致；
3. 项目记忆里的既有决定是「脚本、参考、声音和制作**共用项目数据**」，所以资产中枢不建新库，直接落 `library/assets` + `library/catalog` + 现有 `assetReferences` 引用索引，避免第四份数据。

### 2.9 为什么资产层必须在「导演台」和「生成面板」之间

| 若没有这一层（现状） | 有了资产中枢 |
|---|---|
| 每个视图各自维护「角色列表」：导演台一套 `config.cast`、画布一套节点、剪辑台一套素材 | 一份 `AssetCard`，三处按 id 引用 |
| 场景只有文字描述，生成时凭提示词重画，**同一场景十镜十个样** | 场景有 4 角度 + 上帝视角的锚定图，生成走参考图，跨镜一致 |
| 道具没有独立卡片，只能塞进场景描述里 | 道具 2 槽（主体/细节）可被 `@道具` 引用 |
| 删了素材不知道谁在用，生成任务批量挂掉 | 走 `assetReferences` 反查引用，删除前提示「被 N 个镜头引用」 |
| 人物只有一张参考图，四分之三侧/背面靠模型脑补 | 5 槽锁定，正面瑕疵可单独重绘（对齐 `cast_face_crop` 的局部修） |

**一句话**：资产中枢是「一致性的锚」，没有它，26 阶段产出的文字再好，落到画面也会各镜各脸。

### 2.8 生成面板 / 模型中心的归属判断

| 项 | 建议 | 因为 |
|---|---|---|
| 生成面板（图 1 那套参数 + 进度） | 抽成**全工作台共用**的 `GeneratePanel`（画布生成节点、导演台、剪辑台 GenBar 三处都渲染它） | 三处如果各写一份，参数默认值与质量档映射一定分叉，用户会看到「同一个模型三个默认值」 |
| 进度卡（`39% / 第 1/2 步 / 已用/预估`） | 抽成 `JobProgressCard`，`TaskPanel`/`TaskQueue`/`GenBar`/`AgentPanel` 共用 | 一个 job 在四个地方显示，样式与文案必须同源 |
| 模型中心（图 2） | 只改 `SettingsDialog` 的「模型」页 UI，后端零改动 | `/api/model-hub` 已返回卡片 + 显存推荐 + 下载项，重复造会得到第二套下载器 |

## 三、架构落点

### 3.1 新增路由：`/api/editor/*`

新建 `apps/server/src/editor/index.ts`，导出 `registerEditor(app, db, opts)`，在 `apps/server/src/index.ts` 与 `registerCanvas(app, db)`（1342 行）相邻处调用。**不改任何既有 URL。**

| # | 方法 | 路径 | 入参 | 出参 | 说明 |
|---|---|---|---|---|---|
| 1 | GET | `/api/editor/projects` | — | `EditorProjectSummary[]` | 列表（id/name/revision/updatedAt/duration） |
| 2 | POST | `/api/editor/projects` | `{ name?: string; doc?: EditorDoc }` | `EditorProjectSummary` | 建项目，默认空文档（V1+A1） |
| 3 | GET | `/api/editor/projects/:id` | — | `EditorProjectRecord` | 含 `doc` |
| 4 | PUT | `/api/editor/projects/:id` | `{ revision: number; doc: EditorDoc }` | `EditorSaveResult` 或 409 | 乐观锁：`revision` 不匹配 → 409 `{code:"REVISION_CONFLICT", revision, doc}`；`docJson > 4_000_000` → 413 |
| 5 | DELETE | `/api/editor/projects/:id` | — | `{ ok: true }` | 软删入 `data/` 同库表（`deleted_at`） |
| 6 | POST | `/api/editor/projects/:id/duplicate` | `{ name?: string }` | `EditorProjectSummary` | 副本（对齐 FreeVideo 的「另存副本」） |
| 7 | GET | `/api/editor/capabilities` | `?modelId=&width=&height=` | `EditorCapabilities` | 合并 `HardwareInfo` + `VramStatus` + 模型上限 |
| 8 | POST | `/api/editor/beats` | `{ path: string; from?: number; to?: number }` | `EditorBeats` | ffmpeg 抽 PCM → 能量峰值 → 估 BPM（纯本地，无外部依赖） |
| 9 | GET | `/api/editor/waveform` | `?path=&from=&to=&buckets=` | `{ peaks: number[] }` | 波形包络（drawio 式毫秒级不必，300 桶够画） |
| 10 | POST | `/api/editor/render` | `{ projectId: string; doc?: EditorDoc }` | `{ job: JobSnapshot }` | 合成整片，job id `editor-<hex>`，产物落 `library/generated` |
| 11 | GET | `/api/editor/render/:id` | — | `{ job: JobSnapshot }` | 渲染进度（也可直接复用 `GET /api/jobs` 过滤） |

路由数预期：**135 → 146**（+11），`audit-surface` 会明确记录这个变化。

### 3.2 类型写进 `packages/core/src/contracts.ts`（唯一来源）

```ts
export type EditorTrackKind = "video" | "audio" | "text" | "subtitle";

export interface EditorClipSource {
  kind: "generated" | "import" | "library";
  id: string;
  url?: string;          // 相对 library 的路径或 /api/library/file?...&path=
}

export interface EditorTextStyle {
  size: number;          // 相对 1080 高
  color?: string;
  align?: "left" | "center" | "right";
  position?: "top" | "middle" | "bottom";
  margin?: number;       // 0–0.3
  bold?: boolean;
}

export interface EditorClip {
  id: string;            // c1, c2 ...
  trackId: string;
  start: number;         // 帧
  length: number;        // 帧
  in: number;            // 源入点，帧
  speed: number;         // 0.25–4
  reverse?: boolean;
  volume: number;        // 0–2
  source: EditorClipSource;
  text?: string;         // text/subtitle 轨
  textStyle?: EditorTextStyle;
  note?: string;
  link?: string;         // 音视频配对
  status?: "draft" | "queued" | "running" | "failed" | "ready";
  jobId?: string;
  outputUrl?: string;
}

export interface EditorTrack {
  id: string;            // v1 | a1 | a2 | t1 | s1
  kind: EditorTrackKind;
  clips: EditorClip[];
  muted?: boolean;
  locked?: boolean;
}

export interface EditorDoc {
  version: 1;
  fps: number;           // 默认 24
  width: number;         // 默认 1344
  height: number;        // 默认 768
  tracks: EditorTrack[];
  subtitleStyle?: EditorTextStyle;
}

export interface EditorProjectSummary {
  id: string;
  name: string;
  revision: number;
  updatedAt: number;
  durationFrames: number;
}

export interface EditorProjectRecord extends EditorProjectSummary {
  doc: EditorDoc;
}

export interface EditorSaveResult {
  revision: number;
  updatedAt: number;
}

export interface EditorCapabilities {
  fps: number;
  maxTracks: number;       // 7
  maxClips: number;        // 500
  minSeconds: number;      // 2
  maxSecondsPerClip: number;
  pixelPresets: number[];  // [0.5, 0.75, 0.98, 1.5, 2]
  vram: VramStatus;        // 复用既有类型
  estimateSeconds: number;
}

export interface EditorBeats {
  bpm: number | null;      // null = 量不出稳定网格
  offset: number;          // 秒
  beats: number[];         // 秒
}
```

前端 `apps/web/src/api/index.ts` 只加导出函数（`listEditorProjects / createEditorProject / getEditorProject / saveEditorProject / deleteEditorProject / duplicateEditorProject / fetchEditorCapabilities / postEditorBeats / fetchEditorWaveform / renderEditorProject`），不重排既有结构。

### 3.3 状态归属

| 层 | 放什么 | 为什么 |
|---|---|---|
| 服务端 sqlite（**现有库文件**，新表 `editor_projects(id, name, revision, doc_json, duration_frames, updated_at, deleted_at)`） | 文档真身 | **不改数据根位置、不新增数据根**（表进现有 DB 文件），与 `canvas_state` 同库同事务模型，天然有 revision |
| 前端内存（`useEditorDoc`） | 当前 doc + 200 步历史 + 选区/playhead/zoom | 时间线是高频本地编辑，每步打后端不可行 |
| 前端 `useEditorSave` | 600ms 防抖 PUT + 失败重试 + `localStorage` 兜底键 `daguahub-editor-outbox:<id>` | 断网/服务重启时用户输入不丢；成功即清 |
| 画布节点 data（`editorProject`） | 只有 `{title, projectId, durationFrames}` | 节点 data 会进 `nodes_json`，8MB 是**整张画布**预算，绝不放文档 |

**我建议：文档主体存服务端 sqlite、画布节点只存指针，因为** 画布 8MB 上限是全画布的、共享的，一个 30 分钟的剪辑工程轻松几十 MB，一旦塞进节点 data，整张画布直接 413 保存失败。

冲突处理（对齐 FreeVideo 语义）：PUT 返回 409 时，前端**不覆盖**，弹「另存副本 / 放弃本地 / 强制覆盖」三选；默认「另存副本」——因为这是唯一不会静默吞掉别人改动的选项。

### 3.4 与 `JobSnapshot` 的对接

| 剪辑台动作 | 走的现有链路 | clip 状态映射 |
|---|---|---|
| 生成一段（视频/图） | `POST /api/generate`（已有，含 `generationIntents` 幂等，重复 `requestId` → 409 `SUBMISSION_UNCERTAIN`） | 插入 `status:'queued'` 占位 → 拿到 `job` 后 `jobId`，`status` 跟 `JobSnapshot.status`；`succeeded` → `status:'ready'` + `outputUrl = job.outputs[0].url` |
| 云端生成 | `/api/cloud/generate` + `/api/cloud/jobs` | 同上，job id `cloud-<hex>` |
| 配音 / 旁白 | `/api/voices/*` 现有生成 | 产物落 `library/assets`，clip `source.kind='library'` |
| 音轨分离 | `/api/voices/separate` → `pollSeparate` | 生成 3 条 A 轨 clip（dialogue/music/ambience） |
| 渲染成片 | **新增** `POST /api/editor/render`，内部复用 `JobSnapshot` 形状，job id `editor-<hex>` | 完成后 `outputs[0].url = toUrl("editor-<hex>.mp4")` |

**待验证：前端现有任务轮询的统一入口** —— `TaskPanel.tsx`(359) 与 `TaskQueue.tsx` 现在怎么订阅 job 状态（轮询间隔 / SSE / 事件），剪辑台必须复用同一个 hook，不能自建第三条轮询。

### 3.5 文件与产物

| 类型 | 位置 | URL |
|---|---|---|
| 成片 | `library/generated/editor-<jobid>.mp4` | `/api/library/file?source=generate&path=editor-<jobid>.mp4`（`toUrl` 现成） |
| 录音 / 导入素材 | `library/assets/...` | `/api/catalog/file?category=...&path=...` 或既有的 assets 通道 |
| BGM / 音效 | `library/assets/audio/...` | 同上 |
| 波形 / 节拍缓存 | `data/` 下既有缓存目录（**待验证**：`paths.ts` 里可用的 scratch 目录名，如无则用 `data/tmp`） | 内部读，不出 URL |
| 工程文档 | 现有 sqlite 文件内的新表 | 不出文件 |

**不新增数据根、不改数据根位置**；渲染中间件用 `*.partial` 再 rename，避免半成品被当产物。

### 3.6 前端组件树与 `App.tsx`

```
apps/web/src/editor/
  EditorWorkspace.tsx        页面壳：加载项目 / 保存态 / 错误横幅 / 退出画布
  EditorHeader.tsx           项目名、保存状态、导出
  useEditorDoc.ts            doc + 200 步历史 + 命令（moveClip/trim/split/addTrack/...）
  useEditorSave.ts           防抖保存 + outbox + revision 409
  useEditorPlayback.ts       playhead / rAF 播放 / 音量
  PreviewStage.tsx           合成预览（video × N + 文本 overlay + 安全框）
  Transport.tsx              播放条
  GenBar.tsx                 生成条（选区 → 描述 → 生成）
  LibraryPanel.tsx           素材库（复用 CatalogPicker / usePopoverMenu）
  Inspector.tsx              检查器（复用 ui/slider.ts、ui/fieldValidity.ts）
  timeline/
    Timeline.tsx  Ruler.tsx  TrackHead.tsx  TrackLane.tsx
    ClipView.tsx  Playhead.tsx  SelectionOverlay.tsx  SnapGuides.tsx
  TextClipEditor.tsx  SubtitleTrackEditor.tsx
  CastPanel.tsx              角色/场景/道具（第 5 阶段）
  editorDoc.ts               纯函数模型（addTrack/moveClip/trim/split/snapTo/parts/时长计算）
  editorDoc.test.ts          纯函数单测
```

`App.tsx` 的增量：1 个 import + `activePanel === "editor"` 分支 + `editorProject` 节点渲染 + 右键 handler「打开剪辑台」+ 双击节点打开，净增约 35 行（2051 → ~2090）。

**我建议：剪辑台先按上面这棵树独立成目录，第 5 阶段再把 `App.tsx` 的 20 个视图分支抽到 `WorkspaceRouter.tsx`，因为** 一上来就拆 `App.tsx` 会让「新功能」和「大重构」混在一个提交里，出问题无法二分定位；分开做，重构那步单独验收（`App.tsx < 1600 行`、视图切换 e2e 全绿）。

---

### 3.7 导演台与剪辑台的边界（复用既有域，只加「导入桥」）

**导演链路一条后端都不新建**，全走现有：

| 能力 | 既有端点 | 归属 |
|---|---|---|
| 小说 → 脚本 | `POST /api/storyboard/novel` | 导演台 |
| 项目 / 分集 / 阶段产出 | `/api/studio/projects`、`/api/studio/projects/:id`、`/api/studio/projects/:id/outputs[/:stageKey][/lock]`、`/api/studio/projects/:id/episodes/:episodeId/{outputs,pipeline}` | 导演台 |
| 分镜同步 / 参考图规划 | `POST /api/director/sync-shots`、`POST /api/director/reference-plan` | 导演台 |
| 角色表 | `/api/characters`（GET/POST/PATCH/DELETE + `/:id/voices`） | 导演台 / 剪辑台共用 |
| 配音 / 音效 | `/api/director/voices`、`/api/director/sfx`、`/api/voices/*`、`/api/audio-service/*` | 剪辑台 |

剪辑台相对导演台只加**两条只读导入桥**（阶段 4 交付）：

| 方法 | 路径 | 入参 | 出参 | 作用 |
|---|---|---|---|---|
| POST | `/api/editor/projects/:id/import-storyboard` | `{ storyboardProjectId: string }` | `EditorDoc`（V1 已按镜序铺好 clip，`source.kind='generated'` 或 `'library'`） | 把分镜表一键变时间线 |
| POST | `/api/editor/projects/:id/import-cast` | `{ characterIds: string[] }` | `EditorDoc`（每条 clip 的 `ref` 补上角色主图） | 把人物卡主图变成生成参考集 |

再加一条只读元数据端点给导演台画流水线：

| 方法 | 路径 | 出参 |
|---|---|---|
| GET | `/api/editor/stages` | `{ stages: { key, label, defaultSkill, skills[] }[] }`（直接由 `STAGES` 序列化，**不在前端硬编码 26 项**） |

**我建议：`/api/editor/stages` 从 `STAGES` 直接序列化而不是前端复制一份，因为** 阶段清单会随技能库演进（现在已经 26 项、还有 `manju-*` 漫剧变体），复制一份必然长期不同步。

这样一来，「导演台 →（一键）→ 剪辑台」全程只在两条新端点上跨域，其余全部复用；`audit-surface` 的路由增长也就是 +3（两条导入 + 一条 stages）。

### 3.8 资产中枢（重中之重）：完整规格，不只是落点

> 用户口径：**「资产管理，包括场景这些是重中之重」**。所以这一节按「一等公民」写：数据模型、槽位生成策略、一致性、引用解析、批量补齐、验收指标全给，且落地顺序排到**阶段 1**。

#### 3.8.1 为什么它是重中之重

| 现状问题 | 后果 | 资产中枢怎么解 |
|---|---|---|
| 各视图（画布 / 导演台 / 生成面板）各存各的参考图 | 同一个角色在 10 个镜头里出 10 张脸 | 一份 `AssetCard`，所有视图只读它 |
| 场景没有固定角度集 | 一场戏十个镜头十个景，接不上 | 场景固定 5 槽：正/左/右/后 4 角度 + 上帝视角，跨镜复用同一套 |
| 道具塞在提示词里口述 | 描述漂移、无法复用 | 道具建卡 2 槽（主体/细节），提示词只引用 `asset:` |
| 删素材不知道谁在用 | 删完镜头变空白 | 删除前 `buildAssetReferenceIndex` 反查，被引用 409 带清单 |
| 人物只有一张参考图 | 侧后脸全靠模型猜 | 5 槽四视图 + 锁槽，保证多角度一致 |

**我建议把资产中枢排到阶段 1 而不是阶段 5，因为** 后面每个环节（流水线选角、生成面板 `@角色`、剪辑台素材库、导演台逐镜出场角色）都要引用它；它越晚做，越多视图会先长出各自的临时参考图方案，回头再统一就是二次返工。

#### 3.8.2 数据模型（写进 `packages/core/src/contracts.ts`）

```ts
export type AssetKind = "character" | "scene" | "prop" | "reference" | "audio";
export type AssetStatus = "draft" | "approved" | "locked";

/** 槽位键：人物 5 槽；场景 4 角度 + 上帝视角；道具 主体 + 细节；其它单槽 */
export type AssetSlotKey =
  | "front" | "three_quarter" | "side" | "back" | "face"                 // character
  | "angle_front" | "angle_left" | "angle_right" | "angle_back" | "god"  // scene（4 角度 + 上帝视角）
  | "hero" | "detail"                                                    // prop
  | "main";                                                              // reference / audio

export interface AssetSlot {
  key: AssetSlotKey;
  label: string;                 // 「正面」「左前 45°」「上帝视角」「细节」
  url: string | null;
  status: AssetStatus;           // draft=刚生成待审 / approved=采纳 / locked=锁死不再重绘
  jobId?: string;                // 该槽最近一次生成任务（JobSnapshot.id）
  seed?: number;                 // 一致性锚：同卡各槽尽量复用同一 seed
  prompt?: string;               // 该槽的生成提示词（可回看/微调）
  versions?: { url: string; seed?: number; at: number }[]; // 最近 5 版
  updatedAt?: number;
}

export interface AssetCard {
  id: string;
  kind: AssetKind;
  name: string;
  note?: string;                 // 人物：性格画像 / 声音特点 / 表现力
  voiceId?: string;              // character 专用，映射 /api/voices 音色
  slots: AssetSlot[];
  tags?: string[];
  coverSlot?: AssetSlotKey;      // 卡片封面槽，默认 kind 的主槽
  promptTemplateId?: string;     // 与该卡绑定的提示词骨架（packages/prompts）
  source?: "generated" | "upload";
  revision?: number;             // 乐观锁
  updatedAt: number;
}
```

#### 3.8.3 槽位 × 生成策略（一致性怎么保证）

| kind | 槽位 | 生成方式 | 参考图来源 | 一致性锚 |
|---|---|---|---|---|
| character | `front` 正面 | 文生图 或 上传定妆照 | 无 / 上传 | seed + 首图 |
| character | `three_quarter` 左前45° / `side` 侧面 / `back` 背面 | `qwen21-edit` 图生图 | **`front` 槽** | 同 seed + 「同一人物」前缀 |
| character | `face` 面部特写 | 从 `front` 裁切（`cast_face_crop` 式）或图生图放大 | `front` 槽 | 裁切框固定 |
| scene | `angle_front` 主视角 | 文生图 或 上传 | 无 / 上传 | seed + 首图 |
| scene | `angle_left` / `angle_right` / `angle_back` | 图生图（旋转参考） | **`angle_front`** | 同 seed + 「同一场景，机位左/右/后」 |
| scene | `god` 上帝视角 | 图生图 + 俯视约束 | `angle_front` | 「俯视 45° 全景」 |
| prop | `hero` 主体 | 文生图 或 上传 | 无 / 上传 | seed |
| prop | `detail` 细节 | 图生图局部重绘 | `hero` | 局部 mask |
| reference / audio | `main` | 上传或生成 | — | — |

**我建议「其余槽位一律以主槽为参考图生图，而不是各自文生图」，因为** 五个槽各自文生图 = 五张互不相干的图，跨镜一致性从根上就没了；以 `front`/`angle_front` 为母本图生图，才可能出「同一个人/同一个场」。

#### 3.8.4 版本、锁定与「补齐」

- **锁槽**：`status:"locked"` 的槽在批量重绘/补齐时被跳过——已经满意的那张不能被冲掉。
- **版本**：每槽保留最近 5 版（`versions`），`PUT` 可回滚到任一新版。
- **一键补齐**：`POST /api/assets/casts/:id/fill` 只挑 `url==null && status!=="locked"` 的槽，**串行**提交（并发 1，前一个 `JobSnapshot` 完成再发下一个），避免打爆 `vramGuard` 单队列。
- **卡片级 revision**：`PUT` 带 `revision`，冲突 409（与 `canvas_state` 同一套乐观锁）。

#### 3.8.5 引用解析与删除保护

- 引用写法统一 `asset:<cardId>:<slotKey>`（`clip.ref`、`GenerationData.referenceUrls`、分镜表 `characters` 都用它）。
- 解析顺序：**指定槽 → 卡片 `coverSlot` → 任一有图槽**；都没有则返回占位并提示「该卡缺图」，不静默失败。
- 删除前用 `assetReferences.buildAssetReferenceIndex(db)` 反查（需扩展它识别 `asset:` 前缀），被引用 → **409** + `{ references:[{id,name,where}] }`；提供「先解除引用」操作。

#### 3.8.6 路由（8 条，全部新路径，现有 3 条路径类接口不动）

| 方法 | 路径 | 入参 | 出参 | 说明 |
|---|---|---|---|---|
| GET | `/api/assets/casts` | `?kind=&q=&tag=` | `AssetCard[]` | 列表 + 搜索 + 标签筛选（带每卡槽位完成度） |
| POST | `/api/assets/casts` | `{ kind, name, note?, tags? }` | `AssetCard` | 建卡，按 kind 自动铺默认槽（人物 5 / 场景 5 / 道具 2 / 其它 1） |
| GET | `/api/assets/casts/:id` | — | `AssetCard` | 单卡（含 versions） |
| PUT | `/api/assets/casts/:id` | `{ revision, name?, note?, voiceId?, coverSlot?, slots?: Partial<AssetSlot>[] }` | `AssetCard` | 改槽/锁槽/采纳/回滚版本；`revision` 不符 409 |
| POST | `/api/assets/casts/:id/views` | `{ slotKeys: AssetSlotKey[], mode?: "photo"|"ai", seed? }` | `{ job: JobSnapshot }` | 生成指定槽（`qwen21-edit`，以主槽为参考）；`mode:'photo'` 走裁切 |
| POST | `/api/assets/casts/:id/fill` | — | `{ jobs: JobSnapshot[] }`（串行） | 一键补齐所有空缺且未锁的槽 |
| GET | `/api/assets/casts/:id/usage` | — | `{ references: {id,name,where}[] }` | 被谁引用（镜头/分镜/时间线） |
| DELETE | `/api/assets/casts/:id` | — | `{ ok:true }` 或 409 `{ references }` | 被引用则 409 |

**存储**：图片落 `library/assets`（URL 走既有 `/api/catalog/file?category=...&path=...` 或 `/api/library/file?source=...`），卡条目存现有 sqlite 新表 `asset_cards(id, kind, name, note, voice_id, slots_json, tags, cover_slot, prompt_template_id, revision, updated_at)`；**不新建数据根**。上传图用内容 hash 去重（同图不重复落盘）。

#### 3.8.7 与 FreeVideo 的差异（有意为之）

FreeVideo 场景只给 3 个候选（`SCENE_CANDIDATES=['a','b','c']`）、道具 1 槽、人物 `front` 永远排第一；我们按漫剧拍摄需要做成 **场景 5 槽（4 角度 + 上帝视角）、道具 2 槽、人物 5 槽且槽位可锁**。信息架构借它，槽位与一致性规则按生产要。

#### 3.8.8 验收指标（硬指标，不达标不算做完）

| 指标 | 目标 |
|---|---|
| 建卡→一键补齐 5 槽 | 成功出图 ≥4/5 槽，失败槽有明确 note |
| 跨镜人脸一致性（人工 5 分制，3 个镜头同角色） | ≥4 分（用 `front` 作参考的镜头） |
| 删除被引用资产 | 100% 返回 409 并带清单 |
| 资产列表 200 张卡 | 首屏 <300ms（分页 50） |
| 重复图片 | 上传 hash 去重，同图不重复落盘 |

### 3.9 全链路溯源：每个素材从头追到尾（用户点名的 FreeVideo 优点）

**为什么单列一节**：用户明确说「每个视频素材可以从头溯源到尾」是 FreeVideo 最打动他的两个设计之一（另一个是剪辑工程）。这不是一个功能按钮，而是一条贯穿「小说→成片」的数据链——它决定了返工成本（改一句台词，能不能定位所有受影响的镜头）和信任（三个月后还认不认得这条片子是怎么来的）。

FreeVideo 的做法（已核实）：v0.2.3「视频自带工作流」把 **prompt / 种子 / 全部参数写进 mp4 文件本身**，把视频拖回 ComfyUI 画布就能还原整条工作流；后端还有 `chain` / `chain/lineage` 端点；clip 信封里带 `source{kind,id}`、`versions[]`、`take`、`job`。**它把「溯源」做成了文件的属性，而不是数据库的附属品**——这一点必须继承。

我们做三层，缺一层都不算溯源：

| 层 | 存什么 | 怎么存 | 为什么 |
|---|---|---|---|
| **文件层** | 模型 / 种子 / 提示词 / LoRA / 参考图 / 生成参数 | 产物旁写 `<name>.meta.json` 边车 **+** mp4 内嵌 `-metadata comment=<base64 json>`（ffmpeg 一条参数） | **因为**文件一旦被拷出工作台（发给客户、进素材盘），只有文件层还活着；FreeVideo 正是靠这个让视频「自带说明书」 |
| **数据层** | 谁生了谁（父子关系）、阶段、项目 | 新表 `asset_lineage(id, asset_key, parent_keys_json, origin, stage, model_id, prompt, seed, lora_json, params_json, project_id, created_at)`，`origin ∈ generate\|import\|edit\|cast_slot\|render` | **因为**「改一句台词影响哪 12 个镜头」只能靠反向索引，文件里散着查不动 |
| **界面层** | 人看的链路 | 右侧「溯源」抽屉（复用 4.1 的 `Drawer`）：一条竖时间轴 `成片 ← 剪辑工程 ← 镜头 clip ← 生成任务 ← 提示词/参考图 ← 资产卡槽 ← 小说/剧本阶段`，每跳可点开看参数 | **因为**溯源的价值是「一眼看懂」，藏在 JSON 里等于没有 |

- 新增 3 条路由：`GET /api/assets/lineage?key=<assetKey>`（向上+向下）、`POST /api/assets/lineage/link`、`GET /api/editor/projects/:id/lineage`。
- 类型：`LineageNode { key, kind: "project"|"stage"|"cast"|"job"|"clip"|"asset"|"export", label, at, params?, parents?: string[], children?: string[] }`。
- 剪辑工程里选中任一 clip，抽屉顶部就显示「来源：镜头 7 · 模型 h3-t2v · 种子 12345 · 提示词「…」」，点一下可直接「用同参数再生一条」。
- **验收**：任选一条成片，**3 次点击**内到原始提示词；把导出的 mp4 拖回画布，能读回模型/种子/提示词并一键复用（对齐 FreeVideo 的「拖回来还原」）；删素材时列出全部下游引用（与 3.8.5 的 409 共用同一份索引）。

### 3.10 模型中心 2.0：自动检测 → 推荐能跑能用的 → 下载一体化（用户点名要加强）

现状：`/api/model-hub` 已有 `detectHardware()` + `hardwareTier(vramMiB)` + `HUB_MODELS`（含 `sizeGiB/minVramGiB/license/runtime`）+ `hubDownloadItems` 下载器；`/api/hardware` 与 `/api/comfy/vram` 已有硬件与显存实时数据。**缺的是「把这三个拼成一句人话：你这台机器能跑什么、该装什么、一键装」。**

| 能力 | 做法 | 数据来源 |
|---|---|---|
| **自动检测** | 进模型中心先跑一次 `GET /api/model-hub/recommend`，并行拿 GPU/显存/内存/磁盘/引擎版本 | `/api/hardware` + `VramStatus` + 磁盘可用 + `engine /version` |
| **推荐（能跑 / 能用）** | 规则表算三态徽章贴在每张卡上：`✅ 流畅` / `⚠️ 降档可跑` / `⛔ 不支持`，并给一行原因（如「显存 7.1 GB < 最低 8 GB」）。**「能用」不只看能不能跑，还看这个模型适不适合你的环节**（生图/视频/配音/分离各推荐一个默认首选） | `HUB_MODELS` × 本机硬件 |
| **下载一体化** | 队列、断点续传、sha256 校验、镜像源、暂停/删除、磁盘预检（`sizeGiB + 20GB` 余量不足直接禁用）、装完写 `installed_at`；一次性许可弹窗（MiniMax H3 地域 + 商用限制）；**下载前先按 3.11 在本机已有路径里查一遍，命中就直接复用**；下载目标目录可选（默认 `<root>/models`） | 复用 `hubDownloadItems`，不新写下载器 |
| **一键盘点** | 一个按钮：检测 → 勾选缺失 → 批量下载；装完自动刷新徽章 | 上面三条串起来 |

推荐规则（`vramMiB` 分档，写进 `modelHub` 的纯函数 `recommendModels(hardware, catalog)`，可单测）：

| 显存 | H3 视频 | H3 生图（16MP） | 默认建议 |
|---|---|---|---|
| < 8 GB | ⛔ 不支持 | ⛔ | 只推音频/分离类 |
| 8–12 GB | ✅ 标准档（int8） | ⚠️ 降档（≤4MP） | 标准档 + 轻量生图 |
| 12–16 GB | ✅ 精细档（FP8） | ⚠️ | 精细档 |
| ≥ 24 GB | ✅ 极致档 | ✅ 16MP | 极致 + 16MP |

- 新增 3 条路由：`GET /api/model-hub/recommend`、`POST /api/model-hub/downloads`、`GET/DELETE /api/model-hub/downloads/:id`。
- 前端：`SettingsDialog` 模型页按图 2 重排（左 模型卡三徽章 + 中 下载/磁盘预检 + 右 本机卡）；`apps/web/src/modelhub/ModelCenter.tsx`。
- **验收**：新机器打开 30 秒内看到「能跑什么 / 缺什么 / 一键装」；推荐档位与实际跑通一致（手动跑一条验证）；断网后恢复能续传不重下；磁盘不足时按钮禁用并说明还差多少 GB。

### 3.11 模型库共享：多路径 + 复用本地已有模型（不重复下载）

用户的痛点很具体：**同一个模型被好几个软件各下一份，几十 GB 白占**。所以模型中心不能只有「下载」，必须有「找到、验证、直接复用」这条路。

**四个动作**：

| 动作 | 做什么 | 关键点 |
|---|---|---|
| **加路径** | 模型根目录（`ModelRoot`）可有多个：`<root>/models`（我们自己的）+ 用户手动添加的任意目录（如已有 `ComfyUI/models`、别的软件的模型库、NAS 盘） | 每个 root 标 `mode: read \| readwrite`；对别人的目录默认 **read**，我们绝不写、绝不删 |
| **扫描** | 后台异步扫 root：先按扩展名（`.safetensors/.gguf/.ckpt/.pt/.bin`）+ **文件大小**过滤，再对候选读 safetensors 头部元数据（只读前 2 MB）与可选 sha256 | 大目录不卡界面；`mtime+size` 做增量；**先验大小再算哈希**，避免几十 GB 全量哈希 |
| **识别** | 与 `HUB_MODELS` 期望对账，给三态：`✅ 可用`（大小+元数据/哈希匹配）/ `⚠️ 可疑`（同名不同大小或架构不符）/ `❌ 不可用` | 可疑项要用户点确认，不自动采信 |
| **复用** | 不复制文件：把该路径登记进 `model_index`，并让引擎按这个路径加载（优先写 ComfyUI 的 `extra_model_paths.yaml`；不可用时退 `mklink /J` 目录联接，同盘可 hardlink 省空间） | **因为**复制一份就等于没解决用户的问题；必须是「登记路径、原地读取」 |

**优先级链**（查找顺序，命中即用）：项目内 `<root>/models` → 用户自定义 roots（按添加顺序）→ 各 root 的下载目录。下载时先查链：命中就给一句「已在你 `D:\xxx` 找到同款（大小一致），直接复用？」，用户点一下即可；没有才下到用户指定的下载位置（默认 `<root>/models`）。

- 新增 5 条路由：`GET/POST/DELETE /api/model-hub/roots`、`POST /api/model-hub/scan`、`GET /api/model-hub/inventory`、`POST /api/model-hub/adopt`（登记已有路径）、`POST /api/model-hub/verify`。
- 类型：`ModelRoot { id, path, mode: "read"|"readwrite", scanDepth }`、`ModelFile { path, size, sha256?, arch?, status: "ok"|"suspect"|"bad", matchedModelId? }`、`ModelInventory { roots, files }`。
- 表：`model_roots` + `model_index(path, size, sha256?, arch?, status, matched_model_id, last_seen)`；同一文件出现在多个 root 按 hash **只登记一行**（多路径挂同一 id）。
- 安全边界：扫描全程只读；删除只删我们下载目录里的文件，绝不删用户目录；路径失效（移动/拔盘）标「缺失」但不阻塞启动，下次可重扫。
- **验收**：指到一个已有 `ComfyUI/models` 目录 → 30 秒内列出全部可复用模型、**零复制**；点「复用」后能直接跑通一次生成；同一模型在两个目录只出现一条；断开该目录后启动不报错、只显示「缺失」。

## 四、整体融合：壳层、信息架构与皮肤重构

> 本节是 m00303 授权的部分：**整个工作台可以重构**——去掉内嵌的鲸鱼娘桌宠，皮肤外观 UI 也可以重做。但三条硬约束不变：**不改任何已有 HTTP URL、不改数据根、不动 `E:\Daguahub\tools\`**；重构只发生在前端壳层、信息架构与主题层，服务端只增不改。

### 4.0 先定信息架构：按「生产阶段」分，不按「功能模块」分（用户要求：从实际应用层面整体设计）

用户的原话是「如果重构整套 UI 交互逻辑，希望从实际应用层面重新整体化设计」。这句话落成一条硬规则：**导航要照着「拍一部剧」的真实顺序排，而不是照着「我们做了哪些功能」排。**

| 分法 | 长什么样 | 问题 | 判定 |
|---|---|---|---|
| 按功能模块分（现状） | 自由画布 / 导演台 / 工作室 / 资产 / 音频 / 技能… | 用户打开先问「我下一步该点哪个？」——功能都在，但**没人告诉他流程** | ✗ 弃用为一级导航 |
| 按数据对象分 | 人物 / 场景 / 道具 / 素材 / 工程 | 适合「管理」，不适合「做片」——做片是按时间推进的 | ✗ 降为「资产」组内 |
| **按生产阶段分（推荐）** | **一部剧 = 一个项目**，左侧 8 步步骤条，中间是当步工作面，右侧是当步上下文 | 用户永远知道「现在第几步、下一步点哪里、这步产出什么」 | ✅ 一级导航 |

**推荐：项目制 + 阶段步骤条。因为**用户来这个软件的目的不是「用某个功能」，而是「把这部剧做完」；按阶段排，等于把 FreeVideo 那条「小说→成片」的链路直接变成界面的骨架，新用户不需要学习成本，老用户不会找不到东西。

**「一个项目一间屋」的模型**：

- 顶部 `AppBar` 中间是**项目切换器**（下拉：我参与的剧 + 新建项目）；一部剧 = 一个 `project_id`，贯穿剧本、资产、剪辑工程。
- 左侧 `NavRail` 展开后不是功能菜单，是**阶段步骤条**（①…⑧，见 4.2），当前步高亮、已完成打勾、可回跳。
- 中间 `Workspace` 显示当前阶段的产物（表格 / 卡片墙 / 分镜板 / 时间线，随阶段换）。
- 右侧 `Drawer` 是当前阶段的上下文（本步的提示词、参数、该对象的溯源、任务详情）。
- 底部/顶部常驻**工具条**（不分阶段）：自由画布、任务队列、模型中心、设置——它们是「随时要用的工具」，不属于任何一步。

**两种使用模式，都要好用（用户补充：偶尔只生成一两个图/视频/配音）**：

| 模式 | 谁用 | 进来看到什么 | 说明 |
|---|---|---|---|
| **快速模式（默认首页）** | 只想出一张图 / 一段视频 / 一条配音的人 | 三张大卡：**生图 / 生视频 / 配音**，选模型→写描述→出结果；下面一排「最近作品」和「打开自由画布」 | **因为**「偶尔用一下」的人不该被逼着先建项目、走 8 步流程；这条路径全程不超过 2 次点击 |
| **项目模式** | 做整部短剧/漫剧的人 | 项目切换器 + 8 步步骤条（见 4.2） | 长流程才需要项目与阶段 |

- **自由画布与音频工作台是一等公民，不降级**：它们既在首页有独立入口，也在左侧常驻工具条里；画布可以「随手拉几个节点试模型」，音频工作台承担配音/分离/试听。**因为**它们是「单人小活」的主战场，与「做剧」是两条并行的真实需求，不能因为主推流水线就把它们藏起来。
- 快速模式生成的结果同样进「最近作品」并落 `library/generated`，与项目模式共用同一套任务链与溯源；只是不强制归属某个项目（`project_id` 可空）。

### 4.1 三层壳：尺寸与折叠规则

| 区域 | 尺寸 | 折叠 | 说明 |
|---|---|---|---|
| 顶栏 `AppBar` | 48px 全宽 | — | brand + 全局搜索 + **任务灯**（`JobProgressCard` 迷你版，就是图 1 右上角「生成中 39%」那颗胶囊）+ 设置入口；不再放视图切换按钮 |
| 左 Rail `NavRail` | 72px 图标态；展开 220px | 默认图标态，hover 临时展开、可 pin 常驻 | **8 步生产步骤条（见 4.2）**；当前步高亮、已完成打勾、可回跳；常驻工具条另置底 |
| 中 工作区 `Workspace` | `flex:1`，`min-width:720px` | — | 当前视图内容（画布 / 剪辑台 / 资产中枢 / 流水线…） |
| 右 上下文抽屉 `Drawer` | 320px（≥1600px 时 360） | 默认收起；选中节点/资产/片段时自动滑出 | 内容随选中对象切换：属性 / 引用关系 / 任务详情 / 生成参数 |

响应式：`<1280px` 右抽屉改为覆盖式；`<1024px` 左 Rail 收成汉堡。**我建议用 CSS 容器查询（`@container`）而不是 JS 量宽度，因为** FreeVideo 的 `panel_shell.js` 是靠 `ResizeObserver` + `body[data-narrow]` 手写状态机（`narrow/tall/drawer/below` 四个布尔互相组合），React 里用容器查询能少掉一半条件分支和一次 reflow。

### 4.2 主导航 = 8 步生产阶段（收口所有入口）

| 步 | 用户在这一步做什么 | 主视图（新建/复用） | 产出物 | 对应现有能力 |
|---|---|---|---|---|
| ① 原著 · 选题 | 导入小说 / 定选题与大纲 | `pipeline` 第一步（复用 `StudioWorkspace` 文字段 + `STAGES: topic/outline/outlineCheck`） | 大纲文本 | `/api/studio/*/pipeline` |
| ② 人物画像 | 提取性格 / 声音特点 / 表现力，补齐缺失角色 | `pipeline` 第二步（`characterProfile/characterGap`） | 人物档案 | `STAGES` |
| ③ 剧本 | 写 / 改剧本（自然语言提示词） | `pipeline` 第三步（`scriptWrite/scriptRevise`） | 剧本 | `manju-script` 提示词 |
| ④ 分集 · 分级 | 拆集数、排分级表 | `pipeline` 第四步（吸收 `EpisodesWorkspace`） | 分级表 | `studio_episode_outputs` |
| ⑤ 分镜表 | 按本机能力定尺寸/时长，拆镜头 | `pipeline` 第五步 + 可切 `board` 分镜板（吸收 `BoardWorkspace`） | 分镜表 | `boardSplit/boardAdd/boardRevise` |
| ⑥ 资产定妆 | 人物/场景/道具卡多视图定妆，锁版 | **资产中枢** `assetHub`（3.8） | `AssetCard` 槽位 | 新 `/api/assets/casts/*` |
| ⑦ 生成素材 | 选区写描述→生成→进度→落位 | **生成面板**（`GeneratePanel`/`GenBar`）+ 剪辑台 / 画布 | clip / 素材 | `POST /api/generate` |
| ⑧ 剪辑 · 交付 | 多轨编排、字幕、渲染导出 | **剪辑台** `editor`（3.1–3.6） | 成片 mp4 | 新 `/api/editor/*` |

**常驻工具条（不属于任何一步，随时可用）**：

| 工具 | 现状 | 处置 |
|---|---|---|
| 自由画布 `canvas` | `App.tsx` 内 React Flow | **保留为一等视图**（首页卡片 + 常驻工具条双入口）；随手拉节点试模型、单张图/单段视频不需要建项目 |
| 任务队列 | `TaskQueue` / `TaskPanel` | 保留，统一读 `JobSnapshot`；`AppBar` 任务灯点开 |
| 模型中心 | `SettingsDialog` 模型页 | 升级为 3.10 的「模型中心 2.0」独立视图（带检测/推荐/下载） |
| 导演台 `director` | `DirectorWorkspace.tsx` 559 行 | 保留为「第⑦⑧步的深水区/一键出片」入口，不占一级导航 |
| 音频工作台 `voices` | `VoiceWorkspace.tsx` 1646 行 | **保留为一等视图**（首页「配音」卡直达 + 常驻工具条）；承担配音/音轨分离/试听，与「资产 → 音频」互通 |
| 设置 / 关于 / 技能广场 / 扩展 | 各自视图 | 归「系统」，从 `AppBar` 齿轮进 |

**我建议把「角色与音色」并进资产中枢而不是单列一个视图，因为** `/api/characters` 的字段（id/name/note/音色/ref_path）几乎是 `AssetCard{kind:"character"}` 的子集，单列会变成两份人物名单。

**我建议「导演台」不进一级导航、而是作为第⑦⑧步的入口，因为** 它本身就是「分镜制作 + 一键出片」的深水区，与流水线第⑤–⑧步重叠；若并列成一级项，用户会分不清「什么时候用流水线、什么时候用导演台」——这也正是现在「不知道下一步点哪」的根源之一。

### 4.3 旧视图收拢：Studio / Board / Episodes → 流水线分段

| 旧视图 | 行数 | 实际内容 | 去处 | 双活期 |
|---|---|---|---|---|
| `studio/StudioWorkspace.tsx` | 644 | 选题/大纲/剧本的文字阶段面板 | 流水线 `pipeline` 的「文字阶段」分段 | 两个阶段内保留 `?view=studio` 深链 |
| `studio/BoardWorkspace.tsx` | 953 | 分镜板（镜头卡排布） | 流水线「分镜阶段」分段，可一键切到画布 | 同上 `?view=board` |
| `studio/EpisodesWorkspace.tsx` | 370 | 分集（分级表） | 流水线「分级表/分集」分段 | 同上 `?view=episodes` |

**我建议收拢而不是三套并存，因为** 三者读的是同一张 `studio_episode_outputs`（`extensions/studioPipeline.ts`），各自维护会让「小说 → 提示词」断成三截、产物不自动流转；收进一条流水线后每阶段产物直接喂下一阶段。**风险**：老用户路径依赖——用 `?view=` 深链兼容 + 一个 `PIPELINE_ONLY` 开关，两个阶段后再摘旧入口。

### 4.4 桌宠下线清单（鲸鱼娘）

| 项 | 位置 | 动作 |
|---|---|---|
| 组件 | `apps/web/src/CanvasPet.tsx`（**296 行**，9 个 PetState，localStorage `daguahub:pet-position` / `daguahub:pet-hidden`） | 删除文件 |
| 引用 | `App.tsx:110` `import { CanvasPet }`；`App.tsx:1911` `<CanvasPet />` | 删两行 |
| 样式 | `styles/asset-manager.css` 12 处 pet 段 + `styles/dark-tokens.css` 2 处 | 删对应规则块 |
| 本地状态 | 上述两个 localStorage 键 | 首次启动清一次（`removeItem`），之后无感 |
| 同名词命中待核 | `AboutDialog.tsx` 3 / `main.cjs` 4 / `electron.d.ts` 1 / `GenerationNode.tsx` 1 / `ResourceCenter.tsx` 11 / `VoiceWorkspace.tsx` 9 | **逐个确认**是「真桌宠」还是业务词（`pet` 可能是 `competition`/`pet` 类误命中），只删真引用 |
| 验收 | `grep -rniE "CanvasPet|daguahub:pet" apps/` 命中 **0**；`ui-audit` 合计仍 **4**；构建与启动通过 |

### 4.5 皮肤重构：7 × 6 → 一套 token + 三档主色

| 项 | 现状 | 目标 |
|---|---|---|
| 皮肤枚举 | `SkinId` 7 种（graphite/sand/mist/forest/cream/angel/bluefish）× `ProgressSkinId` 6 种 = **42 套组合** | `SkinId` 收敛为 0（并入主色）；进度皮统一 1 种、由主色派生 |
| 主题维度 | `ThemeMode` dark/light/system + 42 皮肤 | `ThemeMode`（保留）+ **主色 3 档**（青 / 紫 / 暖橙）+ **密度 2 档**（紧凑 / 舒适）→ `data-theme` / `data-accent` / `data-density` 三个属性 |
| token 存放 | `theme.tsx` 内联注入 24 键 `ThemePalette`（appBg…cardTitle） | `styles/foundation.css` 的 `:root` 与 `[data-theme="dark"]` 用 CSS 变量定义；`theme.tsx` 只切属性，不再注入内联对象 |
| 消费点 | `theme.tsx` 60 / `ThemePanel.tsx` 26 / `SettingsDialog.tsx` 14 | `ThemePanel` 精简到 ≤10 处（明暗 / 主色 / 密度三个控件）；设置页只留入口 |
| 用户设置迁移 | localStorage 存 `skin` 值 | 老 `skin` → 最近主色映射表，避免用户设置丢失变回默认 |

**我建议把 `ThemePalette` 从内联对象改成 CSS 变量，因为** 42 套 palette 内联对象会让 `ui-audit` 的 `BARE_COLOR` 规则无法覆盖（它扫 `.css` 文件里的裸色值），也使每加一个视图都要在 JS 里挑色——改成 `:root` 变量后，规范检查才能守住、新增视图只写 `var(--dg-*)`。验收：`ui-audit` 合计仍 **4**、`grep -c "ProgressSkinId"` 归 0、三主题截图人眼比对。

### 4.6 组件复用矩阵（一张表看清谁在哪儿用）

| 组件 | 用在 | 产生阶段 |
|---|---|---|
| `GeneratePanel` / `JobProgressCard` | 剪辑台 GenBar、画布 `GenerationNode`、任务队列、顶栏任务灯 | S4 |
| `AssetHub` / `AssetCardView` / `SlotGrid` | 资产中枢、生成面板素材抽屉、导演台选角 | **S1** |
| `StageRail` | 创作流水线 | S5 |
| `Timeline`（Tracks/Ruler/Playhead/Overlay） | 剪辑台 | S3 |
| `Inspector`（AdjustPanel 式） | 剪辑台右抽屉、资产卡详情 | S3 / S1 |
| 三层壳 `Shell` / `NavRail` / `Drawer` | 所有视图 | S7 |

### 4.7 为什么值得整体重构（因为）

| 理由 | 说明 |
|---|---|
| 三套壳并存 | 现在是 `App.tsx` 内嵌视图 + `studio/*` 旧视图 + 将新增的 `editor/*`，布局与间距各写一遍，`ui-audit` 的 12 类规范只能靠补丁打；收成一套壳后新视图只填空位 |
| 颜色 token 爆炸 | 7 皮肤 × 6 进度皮 = 42 套 palette，任何新视图都要在 42 套里挑色，长期必然漂移；收敛成 3×2 后可控 |
| 桌宠零业务风险 | `CanvasPet.tsx` 296 行只被 `App.tsx` 两行引用，删它不碰任何创作逻辑，却少一层常驻 z-index 与两处 localStorage |
| 结论 | 一次性「壳层 + token」重构，比「每加一个视图打一次补丁」更省；且这次正好新增 4 个视图（流水线/资产中枢/剪辑台/模型页），不做壳就会把补丁量翻四倍 |

---

## 五、分阶段（7 个阶段）

每阶段独立可验收、都在新前缀上增量（**S1 走 `/api/assets/casts/*` + `/api/assets/lineage`**，S2–S6 走 `/api/editor/*` 与 `/api/model-hub/*`，S7 不加路由），不改既有 135 条路由的行为，终值 **135 → 168**。**资产中枢排第 1，因为它是整条链里所有「同一个角色/同一个场景」的唯一定义处，越晚做返工越大；溯源与它同期落地，因为「谁生了谁」必须在产生第一张卡时就开始记账，事后补录不全。**

### 阶段 1 · 资产中枢（重中之重，最先做）

| 项 | 内容 |
|---|---|
| 目标 | `assetHub` 视图 + 可嵌入面板：人物 5 槽 / **场景 4 角度 + 上帝视角 5 槽** / 道具 2 槽 / 参考 / 音频；以主槽为参考图生图出其余槽、锁槽、版本回滚、一键补齐、删除引用反查、上传 hash 去重；所有视图共用同一份 `useAssetCards`；**同时落地 3.9 溯源骨架**（`asset_lineage` 表 + 文件边车 `.meta.json` + 3 条 lineage 路由，卡槽出图即写父子关系） |
| 改哪些文件 | 新增 `apps/web/src/assets/{AssetHub.tsx,AssetCardView.tsx,SlotGrid.tsx,SlotVersions.tsx,useAssetCards.ts,LineageDrawer.tsx}`；`WorkspaceNav.tsx` 加 `assetHub`「资产中枢」；新增 `apps/server/src/assets/{cards.ts,slots.ts,lineage.ts}`（表 `asset_cards` + `asset_lineage` + **11 条路由**）+ `apps/server/src/index.ts` 注册；`contracts.ts` 加 3.8.2 与 `LineageNode` 全部类型；`api/index.ts` 加 11 个函数；扩展 `extensions/assetReferences.ts` 识别 `asset:` 前缀 |
| 验收 | typecheck 0；`vitest` → **48 文件 / 291 例**（新增 11：默认槽/锁槽跳过/fill 串行/usage 反查/删除 409/hash 去重/revision 409/版本回滚/lineage 写入/lineage 向上查询/mp4 元数据读写）；`ui-audit` 合计 **4**；`audit-surface` **135 → 146**；`audit-paths` 0；手工：建 1 人物 + 1 场景 + 1 道具 → 一键补齐 → 场景出 5 张、道具 2 张、人物 ≥4 张；锁 1 槽再补不覆盖；删被引用卡 409 带清单；同图上传两次只落一份；任一张槽图点溯源能看到「由哪张主图、哪个模型、哪个种子」生成 |
| 回滚 | 删 `assets/` 目录 + 导航项 + 8 条路由；`DROP TABLE asset_cards`；既有 3 条 `/api/assets` 路径接口未动，旧功能不受影响 |

### 阶段 2 · 剪辑台底座：模型 + 只读回放

| 项 | 内容 |
|---|---|
| 目标 | 能建/开/存项目，能在剪辑台里**只读**看到一个已有工程的时间线与预览 |
| 改哪些文件 | 新增 `apps/server/src/editor/{index.ts,store.ts,editor.test.ts}`；`apps/server/src/index.ts` 加 `registerEditor` 调用；`packages/core/src/contracts.ts` 加 3.2 全部类型；`apps/web/src/api/index.ts` 加 10 个函数；新增 `apps/web/src/editor/{EditorWorkspace.tsx,editorDoc.ts,useEditorDoc.ts,useEditorSave.ts,useEditorPlayback.ts,PreviewStage.tsx,Transport.tsx,timeline/Timeline.tsx,timeline/Ruler.tsx,timeline/TrackLane.tsx,timeline/ClipView.tsx,timeline/Playhead.tsx}` + `apps/web/src/styles/editor.css`；`WorkspaceNav.tsx` 加 `editor`；`types.ts` 加 `editorProject` 节点；`canvas/contextMenuItems.ts` 加「打开剪辑台」 |
| 验收 | `pnpm --filter @daguahub/web typecheck` 0；`--filter @daguahub/server typecheck` 0；`npx vitest run` → **49 文件 / 297 例全绿**（新增 6 例：CRUD、revision 409、4MB 413、duplicate）；`node daguahub/scripts/ui-audit.mjs` 合计仍 **4**；`node .uicheck/audit-surface.mjs` **146 → 157**；`node .uicheck/audit-paths.mjs` **0 处** |
| 回滚 | 单提交 revert；`editor.css` 与 `editor/` 目录整体删除即回到基线；DB 新表 `DROP TABLE editor_projects` 不影响旧数据 |

### 阶段 3 · 时间线交互

| 项 | 内容 |
|---|---|
| 目标 | 拖拽/裁剪/切分/框选/多轨增删/吸附/缩放/撤销重做/快捷键/右键菜单/文本与字幕轨编辑全部可用 |
| 改哪些文件 | `apps/web/src/editor/{timeline/*,EditorHeader.tsx,Inspector.tsx,TextClipEditor.tsx,SubtitleTrackEditor.tsx}`、`editorDoc.ts` 扩命令集、`editorDoc.test.ts` 扩到 ~25 例（move/trim/split/parts 合法性/snap/时长） |
| 验收 | typecheck 0；vitest **49 文件 / 313+ 例全绿**；`ui-audit` 合计 4；`audit-surface` 仍 **157**；`audit-paths` 0；手工验收单（文档附）：500 clip 工程拖拽 ≥30fps、撤销 200 步内存 <150MB |
| 回滚 | revert 本阶段提交，时间线回到只读 |

### 阶段 4 · 生成闭环（进度卡 / 质量五档 / 二采）+ 模型中心 2.0 + 素材抽屉接资产

| 项 | 内容 |
|---|---|
| 目标 | 选区 → 写描述 → 生成 → 占位 clip 自动落位；进度卡（`39% / 第 1/2 步 / 已用/预估`）贯穿剪辑台与画布；质量五档 + 二采；生成面板的 `素材 / @角色` 改为从阶段 1 的 `useAssetCards` 取（`@人物` 带出该卡 5 张参考图）；**模型中心 2.0**（3.10：自动检测 + 三态推荐徽章 + 下载管理 + 一键盘点，按图 2 重排） |
| 改哪些文件 | 新增 `apps/web/src/ui/GeneratePanel.tsx` + `apps/web/src/ui/JobProgressCard.tsx`（从 `GenerationNode`/`TaskPanel` 抽共用）；`GenBar.tsx` 改为渲染 `GeneratePanel`；`GeneratePanel.tsx` 素材抽屉接 `useAssetCards`；新增 `apps/web/src/modelhub/ModelCenter.tsx`；`SettingsDialog.tsx` 模型页（**CRLF，注意 EOL**）；`apps/server/src/editor/index.ts` 加 `capabilities/beats/waveform` 三条；`apps/server/src/extensions/modelHub.ts` 加 `recommendModels()` 与 `recommend/downloads` 三条；`packages/core/src/contracts.ts` 加 `GenerateQuality`（`fast|light|standard|fine|extreme`）、`twoPass`、`ModelRecommendation` |
| 验收 | typecheck 0；vitest 全绿（新增 beats/waveform/质量档映射/`@角色`→参考图/recommend 分档/downloads 生命周期 9 例）；`ui-audit` 合计 4；`audit-surface` **157 → 163**；手工：本机 H3 生成 5 秒片段 → 自动进 V1，进度卡三个数与 `JobSnapshot` 对得上；`@人物` 带出 5 张参考图；模型页 30 秒内给出「能跑/缺什么/一键装」，显存/温度/磁盘与 `/api/hardware`+`VramStatus` 一致 |
| 回滚 | 关掉 `GenBar` 入口（`EDITOR_GEN` 常量）；`GeneratePanel` 保留旧内联分支一个阶段；素材抽屉回退 `CatalogPicker`；模型中心 2.0 可整体 revert（只新增 3 条只读/下载路由，旧模型页保留） |

### 阶段 5 · 创作流水线视图 + 导入桥（小说 → 提示词 → 时间线）

| 项 | 内容 |
|---|---|
| 目标 | 新增「创作流水线」视图：把 `STAGES` 26 阶段渲染成一条可视主线（点阶段看产出、点「跑」打既有 `/api/studio/.../pipeline`），与 `DirectorWorkspace`（深水区的分镜制作/成片）明确分工；打通「分镜表 → 时间线」「资产卡 → 参考集」两条导入桥 |
| 改哪些文件 | 新增 `apps/web/src/pipeline/PipelineWorkspace.tsx` + `StageRail.tsx`（只读 `GET /api/editor/stages`）；`WorkspaceNav.tsx` 加 `pipeline`「创作流水线」；新增 `apps/server/src/editor/stages.ts`（序列化 `STAGES`）；`editor/index.ts` 加 `stages`、`projects/:id/import-storyboard`、`projects/:id/import-cast` 三条；`api/index.ts` 加 3 个函数 |
| 验收 | typecheck 0；vitest 全绿（新增 stages 序列化 + 两条导入 5 例）；`ui-audit` 合计 4；`audit-surface` **163 → 166**；手工：一份真实小说跑 选题→大纲→人物画像→剧本→分集→分镜，再从分镜表一键生成时间线（V1 镜头数 = 分镜表行数） |
| 回滚 | 删 `pipeline/` 目录 + 导航项；三条后端只读/导入端点无副作用（导入失败不写库） |

### 阶段 6 · 成片渲染与导出 + 治理

| 项 | 内容 |
|---|---|
| 目标 | 时间线渲染成 mp4（变速/倒放/音量/文本/字幕烧录），导出进 `library/generated` 与资产库；把 `App.tsx` 的视图分支抽到 `WorkspaceRouter.tsx` |
| 改哪些文件 | 新增 `apps/server/src/ffmpeg.ts`（从 `studioCut.ts` 抽 `ffmpegBin/runFfmpeg/pickOutput`）；新增 `apps/server/src/editor/render.ts`（filter_complex、ASS 字幕、atempo/setpts）；`editor/index.ts` 加 `render` 两条；新增 `apps/web/src/WorkspaceRouter.tsx`、`App.tsx` 瘦身 |
| 验收 | typecheck 0；vitest 全绿（新增 render 计划构造 4 例：单轨/多轨/变速/字幕）；`ui-audit` 合计 4；`audit-surface` **166 → 168**；`audit-paths` 0；`App.tsx` **< 1600 行**；**待验证前置**：`ffmpeg -filters | findstr ass` 确认 libass |
| 回滚 | 渲染与拆 `App.tsx` 分两个提交，可分别 revert（拆壳能单独回 2051 行版本）；`ffmpeg.ts` 抽取不改行为，先跑 `studioCut` 用例对照 |

### 阶段 7 · 整体壳层 + 皮肤重构 + 桌宠下线

| 项 | 内容 |
|---|---|
| 目标 | 落地 4.0 应用层信息架构（项目切换器 + 8 步阶段步骤条）、4.1 三层壳（`Shell`/`NavRail`/`Drawer`/`AppBar`）、4.2 步骤导航与常驻工具条、4.3 旧视图收拢（`pipeline` 吸收 studio/board/episodes 并保留 `?view=` 深链）、4.4 桌宠下线、4.5 皮肤收敛（42 套 → 3 主色 × 2 密度，token 改 CSS 变量） |
| 改哪些文件 | 新增 `apps/web/src/shell/AppShell.tsx`、`NavRail.tsx`、`ContextDrawer.tsx`、`AppBar.tsx`；`WorkspaceNav.tsx` 改四组数据源；删 `CanvasPet.tsx` + `App.tsx` 两行；`styles/foundation.css` 重写 token（`:root` + `[data-theme=dark]`）、删 `skin/` 相关块；`theme.tsx` 改属性切换（保留 `ThemeMode` 与 `useTheme` 签名）、`ThemePanel.tsx` 精简；`studio/StudioWorkspace|BoardWorkspace|EpisodesWorkspace` 包一层 `?view=` 兼容壳 |
| 验收 | typecheck 0；**vitest 全绿**（重构不改断言）；`ui-audit` 合计 **4**；`audit-surface` 仍 **168**（本阶段不加路由）；`audit-paths` 0；`grep -rniE "CanvasPet\|daguahub:pet" apps/` **0**；`App.tsx` **< 800 行**；手工：8 步步骤条逐步能进能退、`?view=studio` 深链仍能开、明暗+三主色+两密度共 6 态截图无错位、窄屏（1280/1024）抽屉行为正确 |
| 回滚 | 壳层与桌宠分两个提交：删桌宠可单独 revert；`AppShell` 用 `SHELL_V2` 常量二选一（旧 `App.tsx` 布局保留一个阶段），皮肤回滚 = `git revert` 单个提交（token 改动集中在一个文件） |

---

## 六、风险与代价

| 风险 | 具体表现 | 缓解 |
|---|---|---|
| **许可与分发** | FreeVideo 代码 Apache-2.0 可借鉴；但 VDN-H3 权重受 MiniMax H3 社区许可约束：排除 EU / UK / KR / US，年营收 >2000 万美元的商用需书面授权，公开传播生成内容需披露。若把权重打进安装包，等于我们分发受限权重 | **只对接推理后端/接口，不打包分发权重**；不自带模型。首次使用剪辑台/H3 生成时弹一次性提示：「本功能需你自行安装并遵守 MiniMax H3 社区许可（地域与商用限制）」，链接到许可原文；Electron 包里不含 `.safetensors/.gguf`。**待验证：现有安装包是否已随包带任何 H3 权重** |
| **推理后端与引擎封装** | FreeVideo 把引擎封在自己目录（图 2 的 `...\FreeVideo-engine`，本质是内置 ComfyUI 一类）；工作台是分开的 `models/ComfyUI` + `packages/comfy`。用户实测 **SLA 类加速比 attention 快约 50%**，若我们仍只跑 attention，剪辑台「生成 N 段」的等待会翻倍 | 不跟进它的封装方式，**只把「后端选择」做成模型中心里的一个可选项**：优先在 `modelHub`/工作流里登记 SLA 版本；`/api/editor/capabilities` 按当前后端返回真实预估时长。**待验证：SLA 模型是否已在 `packages/models` / ComfyUI 里可调用** |
| **显存与并发** | `vramGuard` 只有单 ComfyUI 队列 + 空闲释放（`VramStatus.queue/busy/idleMs`），剪辑台一次「生成全部段落」可能连发 N 个任务，把队列打爆 | 生成走串行队列：`GenBar` 的「生成全部」按 `parts` 顺序逐个提交，前一个完成才发下一个；并发上限 1（可配 2）；能力视图在 `vramFreeMb` 不足时直接禁用高分辨率档 |
| **大文件与磁盘** | 长片 mp4 与导入素材占盘；FreeVideo 的 8GiB 拒绝阈值只是前端 | 服务端在 `POST /api/editor/render` 前估体积，低于阈值才接；导入 >8GiB 拒绝（沿用）；`*.partial` + rename |
| **EOL / CRLF** | `App.tsx`、`api/index.ts`、`styles/*.css`、`SettingsDialog.tsx` 是 CRLF，其余 LF；混写会让整个文件 diff 变成全文 | 全程只用 write/edit 工具；阶段提交前跑 `git diff --stat` 检查是否出现整文件重写；新增 `editor.css` 用 LF |
| **`App.tsx` 继续膨胀** | 阶段 1-5 会让 2051 → ~2110（多了流水线/资产中枢/剪辑台三个入口）；阶段 7 若不做壳则再涨 | 阶段 6 先抽 `WorkspaceRouter`（<1600），阶段 7 落地 `AppShell` 后硬验收 **<800 行**，两步都必须通过 |
| **整体重构的回归面** | 壳层与皮肤一次动到 `App.tsx`、`theme.tsx`、`ThemePanel.tsx`、`styles/*.css`、五个旧视图，`vitest 47 文件 / 280 用例` 全绿是唯一防线；`ui-audit` 在重构期极易从 4 涨上去 | 阶段 7 单独成段、单独立提交；每改一个 CSS 文件就跑 `node daguahub/scripts/ui-audit.mjs`；`AppShell` 用 `SHELL_V2` 开关可一键回旧布局 |
| **皮肤收敛引起用户不适** | 老用户可能已选 7 皮肤中的某套（如 angel/bluefish），收敛到 3 主色后会「变样」 | 保留 `ThemeMode` 三态与自定义主色；老 `skin` 值做映射表迁到最近主色，并在设置里留一句「外观已升级」提示；不做静默丢弃 |
| **旧视图深链与肌肉记忆** | `?view=studio/board/episodes`、旧书签、帮助文档里的路径 | 两阶段内用 `?view=` 兼容壳承接（路由到 `pipeline` 对应分段）；`docs/` 与新手引导同步改；两阶段后再评估摘除 |
| **桌宠误删业务词** | `pet` 在 `ResourceCenter/VoiceWorkspace` 等文件是 11/9 处命中，可能含非桌宠语义 | 只删 `CanvasPet`/`daguahub:pet` 明确引用；其余命中逐个读上下文再定，宁可留不误删 |
| **跨端打包体积** | 新增前端代码 + 可能的 ffmpeg 二进制 | **待验证：Electron 是否已随包 ffmpeg.exe**（`studioCut.ts` 写死 miniconda 路径，暗示可能没有）；若没有，方案要决定「随包 ~80MB ffmpeg」还是「要求用户装 ffmpeg 并配 `DAGUAHUB_FFMPEG`」 |
| **维护成本：会不会变成第二套编辑器要养** | `CutPanel`（成片台）+ 剪辑台两套并存 | **我建议：`CutPanel` 保留为「一键按镜序成片」的快捷入口，剪辑台做成它的「高级模式」（同一份 render 后端，两个前端入口），因为** 两套渲染实现必然分叉；共用 `editor/render.ts` 后，`CutPanel` 后续可退化成「预设一个线性时间线」的薄壳 |
| **浏览器解码** | 预览 mov/H.265 在 Chromium 里可能黑屏 | 预览统一转 webm/h264 代理；**待验证：现有 MediaNode 播放 mov 是否已有兼容处理** |
| **字幕烧录** | 服务器端无 ASS/libass 实现（grep 无命中） | 阶段 4 前置验证 `ffmpeg -filters`；无 libass 时降级：前端 canvas 渲字幕 PNG → ffmpeg `overlay`（成本高但可行），并在方案里标注为「降级路径」 |
| **时间线性能** | 500 clip × 每帧重绘 | 虚拟化：只渲染可视区轨道窗口；播放用 `requestVideoFrameCallback` 或 rAF 节流；memo 粒度到 clip |
| **安装污染（小伙伴的红线）** | 打包器默认会写注册表、写 `%APPDATA%`、把 Electron 缓存丢 C 盘；`studioCut.ts` 还写死了 miniconda 的 C 盘 ffmpeg 路径 | 第九章三原则：单根目录 + `app.setPath('userData')`/`TEMP` 重定向 + 不写注册表/服务/自启；ffmpeg 收进 `<root>/bin`；验收用 `reg query` 与 `%APPDATA%` 增量各 **0** 兜底 |
| **一套包适配所有配置的期望落差** | 低配机装了跑不动、高配机功能未启用；组件全包体积失控 | 安装器按 `/api/system/doctor` 检测后**标灰不支持项 + 说明原因**；核心必装、重组件按需、权重永不随包；拒绝「一个包什么都有」的想法 |
| **依赖检测误报** | 检测不到系统 ffmpeg/ComfyUI 就重复下载，或误判能跑 | doctor 返回「找到路径 + 版本」，误报一键覆盖；任何自动判断都可手动改 |
| **跨盘 / 网络盘模型复用** | `mklink /J` 目录联接跨盘可用但需权限；真符号链接要开发者模式；NAS 路径慢或休眠断连；用户移动模型后登记失效 | 优先走 ComfyUI `extra_model_paths.yaml` 直接配置多路径（无需链接）；链接失败则退「复制提示」；路径失效标「缺失」不阻塞；NAS 给出「慢盘不建议做推理目录」提示 |

---

## 七、内核形态：模块化自建 vs 整体内置（回答「哪个更难」）

### 7.1 先把「内置」拆成三层

「把整个 FreeVideo 合进来」其实是三件不同的事，难度差一个数量级：

| 层 | 具体内容 | 能不能整包搬 |
|---|---|---|
| **① UI 层** | `web/` 336 个原生 JS 文件（editor_*/cast_*/autopilot_*/agent_*） | 能搬，但它是**跑在 ComfyUI 页面里的扩展**，依赖 ComfyUI 全局对象、自己的 i18n/字体/玻璃拟态 CSS，没有模块系统、没有类型、没有测试 |
| **② 引擎层** | `freevideo_engine/`（backends / image_gen / music / voice / dubbing / stems / rife / sam2 / depth_anything_v2 / prompt_vlm / launcher） | 能搬代码，**不能搬权重**（VDN-H3 受 MiniMax H3 社区许可）；模型只能运行时下载 |
| **③ 运行时层** | ComfyUI 本体 + Python 运行环境 | 能搬，但 ComfyUI 是 **GPL-3.0**，随包分发会把许可义务带到我们整个安装包 |

### 7.2 三种形态的硬指标对比

| 维度 | A 全仓源码融合（fork 改它的 JS/Python） | B 进程分离内置内核（固定 tag + 子进程 + 契约桥，UI 自研） | C 纯模块化自建（只借信息架构，复用现有 ComfyUI 后端） |
|---|---|---|---|
| 首版开发量 | **最大**：要读懂 336 个 JS + Python 引擎，再嵌进 Electron/React | 中：写一个守护进程 + 反代 + 契约层（约 1500 行 TS），其余 UI 用我们自己的组件写 | 最小起手，但功能全自研（时间线/剪辑/生成条/Gallery 约 6–8k 行） |
| 拿到 FreeVideo 能力的比例 | 100%（含它后续每个新功能） | 引擎与剪辑算法 100%，UI 风格 0（我们自己控） | 编码能力 0，仅信息架构 |
| 上游升级 | **最痛**：git pull 必冲突，我们改过的文件全要手工 rebase | 最省：换 `vendor/` 的 tag，跑契约回归；**我们不在上游文件里留改动** | 无上游依赖，但也拿不到新能力 |
| 许可与分发 | 最脏：GPL-3.0（ComfyUI）+ 权重随包 = 双重限制 | 干净：进程边界、独立安装目录、权重运行时下载，包内零权重 | 干净：等于只用我们自己的栈 |
| 安装包体积 | 最大（ComfyUI + 引擎 + 前端） | 中（前端小，引擎按需安装，可复用用户已有 ComfyUI） | 最小 |
| 失败模式 | 上游一次重构，我们全站跟着坏；调试要同时懂两套栈 | 引擎崩了只影响生成，主界面照常；接口变更有契约测试兜底 | 功能进度慢，但每行代码都是自己的，可控 |

### 7.3 结论：难度排序 A ＞ B ＞ C，但「总成本」B 最低

**我建议走 B（内核进程化）+ C（UI 自研）的混合：把 FreeVideo 当「引擎+剪辑算法」的黑盒内置，界面全部用我们自己的 React 组件重写。因为**：

1. **整包源码融合（A）看起来最省，实际最贵**：它省掉的是「写 UI」，但把「读懂 + 长期跟进 336 个无框架 JS」的账留给了以后；而且它的 UI 依赖 ComfyUI 全局环境，塞进我们的 Electron 后是两套主题、两套 i18n、两套状态在打架。
2. **模块化不等于从零写**：我们要复用的只是 6 个模块的**信息架构**（时间线手势、clip 信封、genbar 的选区生成、库的两 tab、能力曲线、进度卡），这些在 v1 文档里已逐条拆完；真正的算法（编码、剪辑、音轨分离、四视图生成）走引擎，不用我们写。
3. **进程边界同时解决三件事**：许可（不分发权重、GPL 只在独立目录）、稳定性（崩了不拖垮主程序）、升级（换 tag 即可）。

**什么时候反过来该选 A**：如果定位变成「DAGUA 只是 FreeVideo 的换皮套壳」、完全不要自己的视觉与信息架构，那 A 更省——改它的 JS 比重写快。判据：**我们是否需要与画布/导演台/资产中枢共享同一套视觉与状态**。需要 → B+C；不需要 → A。

### 7.4 B 形态的目录与进程模型（落点，**已于 S30 按 spike 结论修正**）

> **修正说明（2026-11-28 · S30）**：原表假设「引擎是一个能独立起 HTTP 的服务，我们写 `apps/engine-host` 守护它，再用 `/api/engine/*` 反代」。读代码后确认这个假设不成立——FreeVideo 是 ComfyUI 的 `custom_nodes` 插件，`web/` 由 ComfyUI 加载，`freevideo.ps1` 只做「装 ComfyUI + 装插件 + 下模型 + 开浏览器」。所以下表的 engine-host 与反代两层**取消**，改为「插件识别 + 复用现有 ComfyUI 链路」。证据与结论文档：`docs/开发纪要/2026-11-28-阶段S30-FreeVideo引擎接入spike.md`。

| 项 | 约定（修正后） |
|---|---|
| 上游代码 | `vendor/freevideo/<tag>/`（`git subtree` 引入，**只读**，我们不在里面提交任何改动）；权重仍运行时下载，不进包 |
| 引擎位置 | `<安装根>/engine`（便携根下，与 `data/library/models` 同级）；由官方启动器 `FreeVideo.exe` / `freevideo.ps1` 安装，工作台不代装 |
| 主程序接入 | `apps/server/src/engine/detect.ts`（纯函数探测启动器 / ComfyUI / 插件目录）+ `apps/server/src/engine/index.ts` 的 **`GET /api/engine/status`**；**不建 `apps/engine-host`、不做 `/api/engine/*` 反代** |
| 起停 | 复用 `/api/comfy/control` 的 start/stop/autostart 与 vram 守卫；引擎只是「带插件的 ComfyUI」，不另开第二套进程管理 |
| 出片 | 仍走 `/api/generate` → `JobSnapshot` → `library/generated`，与本地 ComfyUI 完全同一条链路（一本账不变） |
| 升级 | 用户跑一次官方启动器换插件版本（目录名可能变成 `FreeVideo-0.6.7`，探测按 `/^freevideo/i` 前缀认），工作台无需改代码 |

### 7.5 阶段插入：阶段 0 · 内核可行性 spike（3–5 天，先做）

**执行结果（2026-11-28 · S30）：已做完，结论是「B 形态的进程分离不成立，也不需要」**——见 7.4 修正说明。下面保留原始 spike 设计与清单，供以后有人想重开这个问题时按同一套标准复核。

- 目标：FreeVideo 能在我们的机器上**独立起进程**、`/api/engine` 反代通、能触发一次生成、能把产物读成 `JobSnapshot`、能导出一次带剪辑的 mp4。
- 实际结论：第 0.2 / 0.3 项不成立——它不是独立服务（`web/` 是 ComfyUI 页面内的扩展，后端是 VDN-H3 的 ComfyUI 节点），所以「独立启动」与「反代」这两个前提本身错了。等价落地改为「探测 ComfyUI + `custom_nodes/FreeVideo` + 复用 `/api/generate`」，已实现并验收（路由 175、71 文件/436 例）。
- 回滚：删 `apps/server/src/engine/` 与 `GET /api/engine/status` 即可，零影响（没有新进程、没有新数据根）。
- 为什么放在最前：**因为**「引擎到底能不能被独立编排」决定 7.2 里 B 是否成立；不先验，后面 6 个阶段全建在假设上。**这次正因为它先做，才省掉了整个 `apps/engine-host` 进程。**

**阶段 0 执行清单（逐条打勾，全绿才进阶段 1）**

| # | 验证项 | 通过标准 | 失败即改走 |
|---|---|---|---|
| 0.1 | 上游固定 | `vendor/freevideo/` 记录 tag + commit；`git subtree` 引入、目录只读 | 改 git submodule |
| 0.2 | 独立启动 | `apps/engine-host` 能拉起引擎，`GET /healthz` 返回 `{ok:true, version}`，端口不撞 8188/8765/5173 | 端口冲突→动态端口 + 写入 `data/engine/port` |
| 0.3 | 反代通 | `GET /api/engine/healthz` 经 Hub 返回同结果；前端未直接 `<iframe>` 引擎页面 | 若必须嵌页 → 判定 B 形态不成立，回退讨论 |
| 0.4 | 一次生成 | 反代触发一次 t2v，产物落 `library/generated`，`JobSnapshot.status=done` 且 `outputs[0].url` 可播 | 只出引擎私有目录 → 加产物搬运适配层 |
| 0.5 | 溯源可写读 | 产物 mp4 带 `comment` 元数据 + `.meta.json` 边车；重新读回参数一致 | 元数据被丢 → 仅边车兜底并标注 |
| 0.6 | 一次剪辑导出 | 用引擎剪辑能力拼 2 段 → 导出 mp4，时长/音轨正确 | 只能导它私有工程 → 改走我们自己的 ffmpeg render |
| 0.7 | 权重不入包 | 安装包内 `grep` 无 `.safetensors/.gguf`；模型为运行时下载 | 有随包权重 → 立即剔除再继续 |
| 0.8 | 三线检查 | 7.6 三条硬线全绿（一门/一脸/一本账） | 任一破线 → 停，回设计 |
| 0.9 | 崩溃隔离 | 手动 kill 引擎进程，主界面不崩、任务灯转「引擎离线可重连」 | 主程序被拖死 → 改子进程/独立窗口托管 |
| 0.10 | 卸载干净 | 删 `vendor/` + `engine-host/` + `data/engine/` 后，135 条路由与 UI 完全回到基线 | 有残留改动 → 说明侵入，重构方案 |

### 7.6 怎么保证不「四不像」：三条硬线（任一破线就停）

「四不像」的根源从来不是「融合」，而是**两套东西并排放在一个屏幕上、各说各话**：它的按钮长它那样、你的画布长你那样，用户一会儿在里面点、一会儿在外面点。要避免，只需守住三条线：

| # | 硬线 | 具体要求 | 破了会怎样 |
|---|---|---|---|
| 1 | **一个门** | 用户永远只从我们的导航进入，**看不到 FreeVideo 自己的界面 / 它打开的浏览器页 / ComfyUI 画布**；它只作为后台进程干活，界面全是我们自己的 | 一旦嵌它的页面，用户就要在两套交互里来回跳，立刻四不像 |
| 2 | **一套脸** | 所有按钮、颜色、圆角、间距、图标只用我们的 `ui/` 组件与 Design Token；**它的 CSS 一个像素都不抄**，只抄它的「排布逻辑」（左库/中舞台/右检查器、时间线在下面） | 抄一半皮肤，新旧两套并存，最典型的四不像 |
| 3 | **一本账** | 素材、任务、产物都在我们这边记账：资产进「资产中枢」、生成进 `JobSnapshot`、文件落 `library/generated`；它的产物出来就登记进我们的账本，**不搞第二个素材库 / 第二套任务队列** | 两份数据各存一半，用户找不到东西，维护两套删除/引用逻辑 |

**一句话说清建议**：**把它当「后厨」，我们是「前台」。后厨换厨子，你不换招牌。** 顾客（用户）只认前台的菜单、装修、结账方式；后厨用谁的手艺（FreeVideo 引擎）是后台的事，坏了换一个，前台照常营业。

**反过来说，什么情况才会真四不像**：把它的 HTML/JS 直接嵌进来当主界面、让用户在两个界面之间跳、皮肤各留一半、素材存两份。这三件只要有一件发生，就回到「整仓源码融合」的坑里了——**这也是第七章不推荐 A 的根本原因**。

**落地检查**：阶段 0 spike 结束后，用这张三线表逐条打勾（`/api/engine` 反代通了但要确认前端没直接 `<iframe>` 它的页面；spike 产物要落进 `library/generated` 并能在资产库看到）；三条全绿才允许进阶段 1。

---

## 八、需要你拍板的三件事

> 重构范围（含桌宠下线、皮肤重做）已由 m00303 授权，无需再确认；下面三件是**尚未定口径的实现选择**，只此三个。

| # | 问题 | 选项 A | 选项 B | 推荐 | 一句话理由 |
|---|---|---|---|---|---|
| 1 | 剪辑台的形态 | **并列第二个主视图**：「剪辑台」导航项 + 画布「剪辑工程」节点作入口 | 画布节点内嵌（节点里就是时间线） | **A** | 因为时间线是全屏编排器，卡片内嵌会与 React Flow 平移缩放手势互抢，且 FreeVideo 自己就是全屏 dialog |
| 2 | 工程文档存哪 | **现有 sqlite 新增 `editor_projects` 表** | `data/editor/<id>.json` 文件 | **A** | 因为与 `canvas_state` 同库同事务、天然 revision 乐观锁，且不新增数据根 |
| 3 | FreeVideo 的内核怎么内置（见第七章） | **B 进程分离**：`vendor/freevideo/<tag>` 只读 + `apps/engine-host` 守护 + `/api/engine` 反代，UI 用我们自己的 React 重写，权重运行时下载、不进安装包 | **A 全仓源码融合**：fork 整个仓库，直接改它的 JS/Python 当我们的前端 | **B** | 因为 A 省的是首版写 UI 的时间，却把「长期跟进 336 个无框架 JS + GPL/权重随包」的账留给以后；B 同样拿到引擎与剪辑算法，升级只需换 tag |

---

## 九、安装与分发：一套安装包适配所有配置，自包含、便携、零污染

> 用户与小伙伴的两条硬要求：①**一套安装包要适配不同用户的机器配置**，缺什么提醒装什么，或者干脆集成进去；②**不许在别的硬盘乱拉屎、不许在系统空间里注册**——即「装在哪、卸了就干净」的便携式自包含安装。

### 9.1 三条原则（先定原则，再谈实现）

| 原则 | 具体做法 | 为什么 |
|---|---|---|
| **一个根目录，全在里面** | 安装时让用户选根目录（默认建议非系统盘，如 `D:\DAGUA`）；`data/` `models/` `library/` `engine/` `logs/` `temp/` 全在根目录下，只有一个数据根（与现有硬约束一致） | **因为**散在各盘 = 用户永远不知道该备份哪个、该删哪个；一个文件夹拷走就能搬家 |
| **零注册表、零系统目录** | 不写 `HKLM/HKCU`、不注册服务、不加开机自启、不做文件关联；快捷方式只放根目录内，桌面快捷方式由用户勾选；Electron 的 `userData`、`TEMP` 全部 `app.setPath()` 重定向到 `<root>/...` | **因为**「系统空间注册」是卸载残留与杀软误报的根源；便携软件的标准就是删目录即干净 |
| **缺依赖先检测，再决定装还是包** | 启动跑 `GET /api/system/doctor` 自检：ffmpeg、ComfyUI、显卡驱动、VC++ 运行库、磁盘空间；缺项给「一键安装 / 指给我已有路径 / 跳过」三选一 | **因为**一套包适配所有配置，唯一现实做法是「核心必装 + 重组件按需」；全集成会让安装包膨胀到几个 GB，轻度用户受不了 |

### 9.2 安装器设计：核心 + 可选组件

| 层 | 内容 | 大小量级 | 安装策略 |
|---|---|---|---|
| **核心（必装）** | Electron 应用 + Hub 服务 + 前端 + 基础工具 | 约 300–600 MB（待验证） | 默认勾选、不可取消 |
| **FFmpeg** | 剪辑/转码/字幕烧录依赖 | 约 80 MB | 检测到系统已有 → 复用；否则包内装一份到 `<root>/bin/ffmpeg`（**不再写死 miniconda 路径**） |
| **推理引擎** | FreeVideo 引擎（ComfyUI 形态） | 按需（数百 MB + Python 环境） | 检测到用户已有 ComfyUI → 直接复用目录；否则可选安装到 `<root>/engine/` |
| **模型权重** | H3 视频 / H3 图片 / 音频模型 | GB 级 | **永不进安装包**（MiniMax H3 社区许可）；**存放位置用户可选**，安装/首次使用时先按 3.11 扫本机已有目录，能复用就登记路径、不重复下载 |

- **适配不同配置**：安装器检测 GPU/显存/内存/磁盘 → 在「组件选择」页直接把不支持的组件标灰（显存 <8GB 时 H3 视频不可选，并说明原因），避免用户装了跑不动。
- **磁盘预检**：所选组件所需空间 + 20 GB 余量不足时，安装按钮禁用并提示还差多少。
- **便携开关**：根目录存在 `portable.flag` 时为纯便携模式（配置写根目录，不碰系统任何位置）；反之装到默认目录也一样零注册表。

### 9.3 卸载与搬家

| 场景 | 行为 |
|---|---|
| 卸载 | 运行 `<root>/uninstall.ps1`：只删自身根目录；**不删**用户显式放到别的盘的模型/素材（仅在界面里提示路径）；**通过 3.11 复用登记的外部模型目录只移除登记、不碰文件**；不碰注册表（本来就没写） |
| 搬家 | 整个根目录剪切到新盘 → 启动时按相对路径自愈；`data/` 里存的是相对路径 |
| 多用户/多实例 | 每份根目录独立；端口冲突时动态选端口并写入 `<root>/data/port`；不抢系统全局资源 |

### 9.4 与现有安装版的关系（不推翻，只加固）

仓库已有阶段 71–76 的「安装版自包含、数据目录收口」基础（`apps/desktop/main.cjs` 用 `.shortcut-root` 维护 5 个数据目录快捷方式）。本章只做三件加固：**① 把 `userData`/`TEMP` 也收进根目录；② 用 `system/doctor` 做依赖自检；③ 安装器加「组件选择 + 磁盘预检 + 已有 ComfyUI 复用」**。**待验证**：现安装包（`DAGUA工作台-0.2.1-setup.exe`）是否已写注册表 / 是否写 `%APPDATA%` / 用的是什么打包器（NSIS 还是 electron-builder）。

### 9.5 验收

- 一台从没装过的机器：装到非系统盘 → 全流程可用 → `reg query` 搜产品名 **0 命中**；`%APPDATA%`/`%LOCALAPPDATA%` 下新增目录 **0 个**；C 盘占用增量 ≈ 0（除系统临时文件）。
- 卸载后：根目录删除、系统无残留、再用同包重装可复现。
- 已装 ComfyUI 的机器：安装器识别并复用，不重复下载模型。

---

## 附：待验证清单（不编，落地前逐条验）

1. `ffmpeg` 是否带 libass / `ass` 滤镜（决定字幕烧录走原生还是降级）。
2. `/api/voices/separate` 能否直接吃时间线 clip 的音轨文件（还是只接受上传）。
3. ComfyUI/H3 单次最长秒数、输出 fps 是否与 FreeVideo `RULES`（15s/30s/24fps）一致。
4. 前端现有任务轮询的统一入口（`TaskPanel`/`TaskQueue` 用什么机制订阅 `JobSnapshot`）。
5. Electron 安装包是否已随包 `ffmpeg.exe`，以及是否随包任何 H3 权重。
6. `editor_model.js` 里 `RULES.step = 17` 的确切含义（生成时长量子 or 拖拽步进）。
7. `paths.ts` 里可用于波形/节拍缓存的 scratch 目录名。
8. 现有 `MediaNode` 播放 mov/H.265 是否已有兼容处理。
9. SLA 类加速模型是否已在 `packages/models` / ComfyUI 可调用（用户实测比 attention 快约 50%，需确认对应模型 id 与工作流）。
10. `STAGES` 里「声音特点」是否有字段可映射到 1491 个音色（若没有，需要给 `characterProfile` 加结构化字段）。
11. `studio_episode_outputs` 的「分级表」是否已有独立视图；若无，「导演台」要自带一个分集矩阵。
12. FreeVideo 的 `FreeVideo-engine` 是 ComfyUI fork 还是自定义推理层（影响我们把 SLA 接进 `packages/comfy` 的方式）。
13. 桌宠是否还有其它入口：`AboutDialog.tsx`(3) / `main.cjs`(4) / `electron.d.ts` 的命中是真桌宠还是业务词。
14. `theme.tsx` 的 `ThemePalette` 是否被画布节点/内联样式直接引用（决定改 CSS 变量时的波及面）。
15. 旧视图 `?view=studio|board|episodes` 是否有外部深链或新手引导文档引用（决定兼容壳保留多久）。
16. 皮肤收敛后 Electron 打包体积与首屏 CSS 体积变化（`dark-tokens.css` 42 套 palette 是否显著变薄）。
17. `qwen21-edit` 从单张主图出**同一场景 4 个角度 + 上帝视角**的实际可用度（是否需要 ControlNet/参考深度；这是资产中枢成败关键）。
18. `library/assets` 现有存量资产规模与 `/api/catalog` 检索在 500+ 卡时的响应（决定是否需要索引或分页缓存）。
19. ComfyUI 许可证义务确认：是否 GPL-3.0、以「独立进程 + 独立安装目录、仅 HTTP 通信」方式使用是否构成衍生作品（决定第七章 B 形态是否需随包 ComfyUI，还是只做「引导用户已有 ComfyUI」）。
20. `freevideo_engine/launcher` 能否只启插件层而不启完整 ComfyUI（若可以，B 形态体积和启动时间大幅下降）。
21. 引擎端口与现有 ComfyUI（8188）及 Hub（8765/5173）的冲突矩阵，以及多实例同时开时的显存抢占。
22. 上游 `web/` 模块对外部契约的依赖面：`editor_store.js` 调用的 `/freevideo/*` 端点是否与 `freevideo_engine` 强版本绑定（决定契约层的稳定性）。
23. ffmpeg 写/读 `-metadata comment=` 在 mp4/mov 上是否稳定保留（不同封装的键名差异、是否被二次转码丢弃）——决定 3.9 文件层能否真正「拖回来还原」。
24. 现有 `HUB_MODELS` 的 `minVramGiB/sizeGiB` 数据是否准确、是否覆盖全部在售模型（推荐规则直接依赖它，错一个就误报「能跑」）。
25. `/api/hardware` 在无独显 / 多卡 / 核显混合机器上的返回值是否足够分档（决定推荐兜底策略）。
26. 现安装包 `DAGUA工作台-0.2.1-setup.exe` 的打包器与副作用：是否写注册表、写 `%APPDATA%`/`%LOCALAPPDATA%`、开机自启、文件关联（决定第九章加固量）。
27. `apps/desktop/main.cjs` 是否已调用 `app.setPath('userData'/'temp')`；Electron 默认 userData 在 C 盘哪里。
28. 现有安装包核心体积、以及是否已随包 ffmpeg / Python 环境（决定「核心 300–600MB」这个量级是否准确）。
29. `/api/system` 现有自检项能否直接扩展成 `doctor`（缺 ffmpeg/ComfyUI/驱动/VC++ 的判定能力）。
30. 非系统盘安装时 Windows 权限（Program Files 外无需 UAC）与「便携模式」的路径自愈是否覆盖中文路径与空格。
31. FreeVideo 引擎（ComfyUI 内核）是否读取 `extra_model_paths.yaml`——决定 3.11「复用外部模型目录」走配置文件多路径（零复制、跨盘无权限问题）还是只能退 `mklink /J`。
32. 现有 safetensors 头部元数据（前 2MB）是否足以判定架构/版本，从而在不做全量哈希的情况下把「同名不同款」判对（避免误复用导致加载失败）。
33. 真实大模型库（如已有 `ComfyUI/models` 数十 GB、上千文件）的扫描与哈希耗时上限——决定 3.11 是否必须做增量索引 + 后台线程，以及首屏「盘点」要不要限目录深度。

## 附二、需求对照表（你提的每一条 → 落在哪一节）

> 用途：任何一条要求都能在这里查到出处，防止「说过但没写进方案」。逐条核对，缺的补、偏的改。

| # | 你提的要求（原话要点） | 落在文档哪里 | 状态 |
|---|---|---|---|
| 1 | 以 FreeVideo 的界面与交互为主做融合规划；先读 `web/` 源码再描述界面 | 第一节 1.1–1.8（屏区/面板/交互/时间线模型） | ✅ |
| 2 | 只做规划不写实现；六步结构；写入 `docs/规划/`；结论先行、表格优先、每个建议带「因为」 | 全文结构 + 结论先行 + 各节表格 | ✅ |
| 3 | 硬约束：不改已有 URL、不改数据根、不动 tools、不做全量改名、EOL 契约 | 〇口径说明 + 各阶段验收 | ✅ |
| 4 | 许可边界：代码 Apache-2.0 / 权重 MiniMax H3、不打包权重 | 六、风险「许可与分发」+ 9.2 权重行 | ✅ |
| 5 | 漫剧实际流程：小说→人物画像→剧本→分级表→分镜表→人物卡→建模/音频→分镜提示词→生产 | 4.2 八步生产阶段（一一对应） | ✅ |
| 6 | 「缺的不是导演大师，是小说/剧本/分集/角色卡/提示词这套前端」 | 2.7（导演台已有，缺资产/前段）+ S5 流水线视图 | ✅ |
| 7 | 市面上很多项目不符合短剧实际生产流程 | 4.0 / 4.2 设计理由（按阶段不按功能） | ✅ |
| 8 | 进度 UI 动画直观（图 1） | 3.10 生成进度 + S4 `JobProgressCard` | ✅ |
| 9 | 模型中心参照图 2（本机卡 + 模型清单 + 质量档） | 3.10 模型中心 2.0 + S4 `ModelCenter` | ✅ |
| 10 | 导演台与生成面板之间缺「资产管理」模块 | 2.7 / 2.9 / 3.8 资产中枢 | ✅ |
| 11 | 道具、场景没进去；场景要 4 角度 + 上帝视角 | 3.8.2 槽位定义（场景 5 槽）/ 3.8.3 生成策略 | ✅ |
| 12 | 整个工作台可重构：去掉鲸鱼娘桌宠、皮肤外观可重构、要整体融合方案 | 第四章 4.1–4.7 + S7（桌宠下线 4.4） | ✅ |
| 13 | 资产管理（含场景）是重中之重 | 3.8 全节 + 阶段提前为 S1 | ✅ |
| 14 | 模块化设计会不会比整体结合进来更难 | 第七章（7.1–7.6，结论：B 进程分离总成本最低） | ✅ |
| 15 | 怕融合成「四不像」，要通俗建议 | 7.6 三条硬线（一个门/一套脸/一本账）+「后厨/前台」比喻 | ✅ |
| 16 | 打动点①：每个视频素材从头溯源到尾 | 3.9 全链路溯源三层 + `LineageDrawer` + S1 | ✅ |
| 17 | 打动点②：剪辑工程做得好 | S2 剪辑台底座 + S3 时间线交互 | ✅ |
| 18 | 打动点③：按配置自动推荐可用模型、模型下载整体加强 | 3.10 推荐引擎 + 下载一体化 + S4 | ✅ |
| 19 | 打动点④：必要时从实际应用层面重构整套 UI 交互 | 4.0 双模式 + 4.2 八步导航 + S7 | ✅ |
| 20 | 自由画布、音频工作台要保留（偶尔出图/视频/配音） | 4.0 一等视图 + 首页快速模式卡 + 常驻工具条 | ✅ |
| 21 | 安装包适配不同配置、缺依赖要提醒或集成 | 第九章 9.1/9.2 + `system/doctor` | ✅ |
| 22 | 不在别的硬盘乱放、不在系统里注册（小伙伴红线） | 9.1 三原则 + 9.5 验收（注册表 0 / APPDATA 0 / C 盘≈0） | ✅ |
| 23 | 模型下载位置可自由选择；已有模型询问搜索/指定目录→检查→复用，不重复下载 | 3.11 模型库共享（多路径/扫描/识别/复用）+ 3.10 下载前先查 | ✅ |

**结论**：上述 23 条全部已入文档。若还有口头说过但这里没列到的，请指出来，我按#号补进对应章节（并同步到本表）。

### 实施状态（2026-11-28 夜间自动执行）


| 阶段 | 提交 | 路由 | 验收 |
| --- | --- | --- | --- |
| S1 资产中枢+溯源 | f8ad94c | 135→146 | 48 文件/291 例 |
| S2 剪辑台底座 | 6c79c0e | 146→157 | 49/300 |
| S3 时间线交互 | aeb03e0 | 157 | 50/311 |
| S4 生成闭环+模型中心2.0 | 55d3adc | 157→163 | 51/316 |
| S5 流水线+导入桥 | 6d00c24 | 163→166 | 52/320 |
| S6 ffmpeg 统一+出片加固 | 1b3ee14 | 166 | 52/320 |
| S7a 桌宠下线+导航+快速首页 | 8767bfd | 166 | 52/320 |
| S7b App壳层拆分+皮肤收敛 | bdd5c17 | 166 | 52/320 |
| S7c 流水线收敛旧版入口 | e801cd5 | 166 | 52/320 |

> 七阶段全部完成；App.tsx 2146→12 行（画布逻辑迁入 canvas/CanvasWorkspace.tsx，二轮细化留在 S8）。

#### 续台账（S8 起：UI 迁移 → 剪辑台能力 → 分发）

| 阶段 | 提交 | 路由 | 验收 |
| --- | --- | --- | --- |
| S8 工作区面板拆分 + Radix 原语（Tooltip/Tabs） | 097baa2 | 166 | 52/320 |
| S9a–S9d 下拉统一（select→ui/Select 23 处）、持久化纯函数、资产槽位提示词 | 0adb09c…cfad932 | 166 | 54/332 |
| S10 资产一键补齐出图闭环 | cdef9a4 | 166 | 55/334 |
| S11 画布自动保存抽成 useCanvasAutosave | 05e60a4 | 166 | 56/340 |
| S12–S20 画布控制器拆分：加载/切换/删除/快捷键/菜单 handler 五个 hook + 四个渲染单元，CanvasWorkspace 2146→1490 行 | ed85183…e26eb35 | 166 | 62/381 |
| S21 弹出层统一：右键菜单换 Radix DropdownMenu + 旧视图 31 个原生 select 清零 | 29a2783 | 166→173 | 62/381 |
| S22 模型库多路径复用（登记外部目录 + 只读扫描 + 采纳给 ComfyUI） | d743eb2 | 173 | 63/393 |
| S23 全链路溯源接线（任务/槽位/出片写 asset_lineage + 产物边车） | db95b7e | 173 | 64/398 |
| S24 剪辑台真实拍点 + 变速倒放 | 1832adc | 173 | 66/412 |
| S25 剪辑台字幕/文字轨烧录（drawtext + 字体探测 + 两层转义） | 1fdcefb | 173 | 68/420 |
| S26 导航按生产阶段重排（①②③…⑧ 分组，旧视图降级但保留） | c682df4 | 173 | 68/420 |
| S27 剪辑台转场 xfade（混接缝：concat 与 xfade 可并存） | 1a7762e | 173 | 69/424 |
| S28 环境体检 `/api/system/doctor` + 便携根 ffmpeg/字体优先 | 5a26db3 | 174 | 70/431 |
| S29 便携根：userData/temp/sessionData 全落 `<root>`，零 APPDATA | db4d1cf | 174 | 70/431 |
| S30 引擎接入 spike：结论「插件识别 + 复用 ComfyUI」，取消 engine-host；`/api/engine/status` | 3af74b2 | 175 | 71/436 |
| S31 音频交叉淡化（转场处 acrossfade 与画面同重叠） | d404608 | 175 | 71/439 |
| S32 旧视图并入流水线分段（分集 / 分镜板 / 创作台就地内嵌） | 922f394 | 175 | 71/439 |
| S33 GPU 探测与装机分档（体检第 8 条给出建议档位） | 3a0ce1c | 175 | 72/446 |
| S34 便携字体（<root>/fonts 首次启动自动从系统字体复制，不随包分发） | 1421a7e | 175 | 73/452 |
| S35 字幕折行 + 断点续传/校验 + 装机档位勾选安装 | 9152461 | 177 | 75/471 |

> 缺口现状：③ 剪辑台能力（变速/倒放/拍点/字幕/转场/音画同步）**已补齐**；⑤ 分发的代码侧（便携根、体检、`<root>/bin|fonts`）**已完成**，余安装包分档说明；⑥ 内核接入**已有结论**，不再是未知。
