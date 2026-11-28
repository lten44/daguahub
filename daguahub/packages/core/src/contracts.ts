/**
 * 前后端共享的接口契约（唯一事实来源）。
 *
 * 为什么在这里：同一个响应体，服务端负责产出、Web 负责消费，过去两边各写一份 `interface`。
 * 两份只有在「有人同时改了两处」时才一致，谁少改一次就是一处静默偏差——例如
 * `appliedAt` 服务端声明 `number`、Web 声明 `number | null`，只有真出现 null 时才会炸。
 * 现在类型只在本文档写一次，两端 `import type` 或 `export type { X } from "@daguahub/core"`。
 *
 * 约定：
 * - 只放类型，不放运行时代码（`import type` 会被擦除，不会给两端产物增重）。
 * - 名字跟随「服务端产出的形状」；Web 需要更多字段时用 `extends` 派生（如 `ResourceItemState`），
 *   不复制粘贴。
 * - 冲突名的处理：同一名字在两处指的不是同一件事时，本文档给各自一个准确的名字，
 *   两端用 `export type { A as B }` 保持原有导出面，避免连锁改名。
 */

/* ── 账号 ─────────────────────────────────────────────────────────── */

export interface Membership {
  role: string;
  roleLabel: string;
  level: "unlimited";
  unlocked: boolean;
  expiresAt: null;
  activatedAt: number;
  source: string;
}

/* ── Agent 会话 ───────────────────────────────────────────────────── */

export interface AgentSession {
  id: string;
  projectId: string;
  stageKey: string;
  title: string;
  skillId: string;
  /** 早期对话压成的一段要点；没超过窗口时是空串。 */
  summary: string;
  /** 摘要覆盖到哪条消息的 rowid，恢复上下文时从这里往后带。 */
  summaryUpto: number;
  createdAt: number;
  updatedAt: number;
  messageCount: number;
}

export interface AgentMessage {
  id: string;
  sessionId: string;
  role: "user" | "assistant";
  content: string;
  thinking: string;
  createdAt: number;
}

export interface AgentProposal {
  id: string;
  sessionId: string;
  messageId: string;
  tool: string;
  payload: Record<string, unknown>;
  status: "pending" | "applied" | "discarded";
  createdAt: number;
  /** 还没应用过就是 null（旧实现用 0 当哨兵，界面得额外判断）。 */
  appliedAt: number | null;
}

/* ── 云算力 ───────────────────────────────────────────────────────── */

export interface GpuPreset {
  id: string;
  name: string;
  vram: string;
  diskGb: number;
  hourPrice: number;
  note: string;
}

/* ── 素材库 ───────────────────────────────────────────────────────── */

export interface TrashEntry {
  id: string;
  source: "generate" | "upload";
  relativePath: string;
  trashName: string;
  bytes: number;
  deletedAt: number;
}

/* ── 硬件 ─────────────────────────────────────────────────────────── */

/** 模型中心用的那一份：只要挑模型够用的几项。 */
export interface HardwareSummary {
  gpuName: string;
  vramMiB: number;
  driver: string;
  cpuName: string;
  cpuCores: number;
  ramMiB: number;
  platform: string;
}

export interface HardwareRecommendation {
  tier: string;
  label: string;
  headline: string;
  video: {
    workflowId: string;
    modelId: string;
    mode: string;
    width: number;
    height: number;
    steps: number;
    duration: number;
  } | null;
  image: {
    workflowId: string;
    modelId: string;
    mode: string;
    width: number;
    height: number;
    steps: number;
    n: number;
  };
  limits: { maxWidth: number; maxHeight: number; maxVideoSeconds: number };
  notes: string[];
}

/** `/api/hardware` 的完整探测结果。 */
export interface HardwareInfo {
  os: { platform: string; release: string; arch: string };
  cpu: { model: string; cores: number };
  memory: { totalGb: number; freeGb: number };
  gpus: { name: string; totalMiB: number; freeMiB: number; driver: string }[];
  primaryGpu: { name: string; totalMiB: number; freeMiB: number; driver: string } | null;
  disk: { freeGb: number; totalGb: number };
  recommendation: HardwareRecommendation;
  detectedAt: number;
}

/* ── 资源清单（工作流必需文件） ───────────────────────────────────── */

export type ResourceKind = "model" | "lora" | "vae" | "encoder" | "workflow";

export interface ResourceDownload {
  /** 展示名，例如「HuggingFace」「魔塔 ModelScope」 */
  label: string;
  url: string;
  /** 可选说明，例如「需登录」「国内直连」 */
  note?: string;
}

export interface ResourceItem {
  id: string;
  name: string;
  kind: ResourceKind;
  /** models = 模型根目录；resources = 仓库内 resources/ */
  root: "models" | "resources";
  group: string;
  relativePath: string;
  size?: number;
  license: string;
  source: string;
  requiredFor: string[];
  downloads: ResourceDownload[];
  note?: string;
  /** 是否允许在应用内直接下载（目前只有 Pika LoRA 支持） */
  installable?: boolean;
  /** 仓库里的文件路径（相对仓库根）；不给就用 relativePath。模型中心换过文件名时用得上 */
  sourceFile?: string;
  /** 应用内下载用的单文件直链；只有 installable 的条目需要 */
  installUrl?: string;
  /** 分类标签（图片 / 视频 / 音频 / 音乐 / 文字 / 工具），模型中心分栏用；由 tagsForItem 派生 */
  tags?: string[];
}

/** 清单条目 + 磁盘核对结果：`/api/resources` 真正返回的形状。 */
export interface ResourceItemState extends ResourceItem {
  installed: boolean;
  size: number;
  expectedSize: number;
  sizeMatches: boolean;
  fullPath: string;
  status: "installed" | "missing";
  installStatus?: "downloading" | "done" | "error";
  installError?: string;
}

export interface ResourceGroup {
  id: string;
  name: string;
  description: string;
  /** 该组是否为基础运行必需 */
  core: boolean;
}

/* ── 模型中心（可选能力） ─────────────────────────────────────────── */

export type HubKind =
  | "checkpoint"
  | "diffusion"
  | "vae"
  | "text-encoder"
  | "lora"
  | "upscale"
  | "controlnet"
  | "llm"
  | "asr";

export type HubTask = "image" | "video" | "text" | "audio" | "upscale";

export interface HubModel {
  id: string;
  name: string;
  vendor: string;
  kind: HubKind;
  tasks: HubTask[];
  /** HF 仓库 owner/name */
  repo: string;
  /** 相对模型根目录的路径（ComfyUI 层级；llm 走 ../llm） */
  relativePath: string;
  /** 仓库里的文件名；和本地落盘名不同时必填（例如 pytorch_lora_weights.safetensors） */
  fileInRepo?: string;
  sizeGiB: number;
  /** 舒服跑起来建议的最小显存（GiB）；低于它也会给，但会标「可能爆显存」 */
  minVramGiB: number;
  license: string;
  note: string;
  runtime: "comfyui" | "llm" | "aixora";
}

/** 清单条目 + 本机适配判断：`/api/model-hub` 返回的形状。 */
export interface HubModelState extends HubModel {
  installed: boolean;
  bytes: number;
  recommended: boolean;
  installableNow: boolean;
  reason: string;
  tags: string[];
}

/* ── 音频模型 ─────────────────────────────────────────────────────── */

/** Aixora 磁盘上 model_specs/*.json 的一条，离线也读得到。 */
export interface AudioModelSpec {
  /** spec 的 family，也是 Aixora 接口里认的模型 id */
  id: string;
  name: string;
  /** tts / asr / audio_tools / audio_generation / speech_analysis / voice_conversion / community */
  category: string;
  tasks: string[];
  languages: string[];
  /** 中文一句话：能干什么 */
  intro: string;
  /** 中文一句话：适合做什么 */
  usage: string;
  /** spec 自带的英文描述，做对照用 */
  description: string;
  /** 模型中心分栏标签 */
  tags: string[];
  /** spec 状态（supported / experimental …） */
  status: string;
}

/** spec + 就位状态：`/api/model-hub` 的 audio 字段。 */
export interface AudioHubRow extends AudioModelSpec {
  installed: boolean;
  incomplete: boolean;
  /** true = 后端在线、状态核对过；false = 离线，就位状态未知 */
  known: boolean;
  sizeBytes: number | null;
  minVramGb: number | null;
}

/* ── 文本模型提供商 ───────────────────────────────────────────────── */

export type ProviderKind = "comfyui" | "openai" | "minimax" | "custom";

export interface PublicProvider {
  id: string;
  name: string;
  kind: ProviderKind;
  baseUrl: string;
  hasKey: boolean;
  model: string;
  extra: Record<string, unknown>;
  enabled: boolean;
  updatedAt: number;
}

export interface ProviderTemplate {
  kind: ProviderKind;
  label: string;
  baseUrl: string;
  model: string;
  docs?: string;
  hint: string;
}

export interface VendorPreset {
  id: string;
  label: string;
  kind: ProviderKind;
  baseUrl: string;
  model: string;
  models: string[];
  keyHint: string;
  note?: string;
  local?: boolean;
}

/* ── 改写 / 文本模型配置 ──────────────────────────────────────────── */

/** 落盘的 profile。服务端存储用，API 不直接返回。 */
export interface RewriteProfile {
  id: string;
  name: string;
  baseUrl?: string;
  model?: string;
  apiKey?: string;
  proxy?: string;
}

/** 生效 profile 里真正驱动请求的那几个字段（服务端读配置用）。 */
export type StoredRewriteSettings = Pick<RewriteProfile, "apiKey" | "baseUrl" | "model" | "proxy">;

/** `/api/rewrite/settings` 的响应体：给界面看的，不吐 apiKey。 */
export interface RewriteSettings {
  hasKey: boolean;
  baseUrl: string;
  model: string;
  proxy?: string;
  local?: boolean;
}

/* ── 短剧工作台 ───────────────────────────────────────────────────── */

export interface BoardRenderOutput {
  url?: string;
  filename?: string;
}

export interface BoardShot {
  id: string;
  projectId: string;
  episodeId: string;
  index: number;
  shotSize: string;
  cameraMove: string;
  durationSec: number;
  description: string;
  dialogue: string;
  videoPrompt: string;
  characterId: string;
  voiceId: string;
  referencePath: string;
  referenceCategory: string;
  renderJobId: string;
  renderStatus: string;
  renderOutputs: BoardRenderOutput[];
}

export interface CutClip {
  shotId: string;
  index: number;
  shotSize: string;
  kind: "image" | "video";
  filename: string;
  subfolder: string;
  seconds: number;
  dialogue: string;
  characterId: string;
  voiceId: string;
}

export interface StudioEpisode {
  id: string;
  projectId: string;
  index: number;
  title: string;
  synopsis: string;
  content: string;
}

export interface StudioProject {
  id: string;
  title: string;
  note: string;
  createdAt: number;
  updatedAt: number;
  stageCount: number;
}

export interface StudioSettings {
  providerId: string;
  temperature: number;
  imageMode: string;
  width: number;
  height: number;
  /** 导演手法：全片统一的画风锚、光线、镜头语言、构图、剪辑节奏与负向约束。 */
  style: string;
  lighting: string;
  lens: string;
  composition: string;
  rhythm: string;
  negative: string;
  updatedAt: number | null;
}

export type TaskRole = "writer" | "director" | "art" | "voice" | "editor";

export type TaskStatus = "queued" | "running" | "succeeded" | "failed" | "canceled";

export interface StudioTask {
  id: string;
  projectId: string;
  episodeId: string;
  kind: string;
  role: TaskRole;
  title: string;
  status: TaskStatus;
  priority: number;
  attempts: number;
  maxAttempts: number;
  dependsOn: string[];
  payload: Record<string, unknown>;
  result: unknown;
  summary: string;
  error: string;
  createdAt: number;
  startedAt: number;
  finishedAt: number;
  updatedAt: number;
}

/* ── 工作台 ───────────────────────────────────────────────────────── */

export interface VideoBrief {
  bvid: string;
  title: string;
  desc: string;
  duration: number;
  owner: string;
  cover: string;
  parts: { title: string; duration: number }[];
}

/* ── 音频后端（Aixora） ───────────────────────────────────────────── */

export interface ExposedField {
  nodeId: string;
  field: string;
  alias: string;
  positive?: boolean;
}

/** 音频后端暴露给 ComfyUI 的一个工作流节点。 */
export interface AudioServiceNode {
  nodeId: string;
  classType: string;
  fields: string[];
}

export interface AudioServiceConfig {
  configured: boolean;
  provider: string;
  enabled: boolean;
  baseUrl: string;
  exposed: ExposedField[];
  nodes: AudioServiceNode[];
  updatedAt: number | null;
}

/* ── 显存守卫 ─────────────────────────────────────────────────────── */

export interface VramQueue {
  running: number;
  pending: number;
}

export interface VramStatus {
  enabled: boolean;
  comfyUrl: string;
  reachable: boolean;
  device: string;
  vramUsedMb: number;
  vramTotalMb: number;
  vramFreeMb: number;
  queue: VramQueue;
  busy: boolean;
  idleSeconds: number;
  idleMs: number;
  lastActiveAt: number | null;
  lastFreedAt: number | null;
  lastFreedMb: number;
  message: string;
}

/* ── 资产中枢（Asset Hub） ─────────────────────────────────────────────
 * 人物卡 / 场景卡 / 道具卡是「一本账」：导演台、生成面板、剪辑台都引用同一张卡，
 * 不再各自维护一份素材。槽位（slot）多视图，跨镜一致性靠同一张卡 + 同 seed。
 */

/** 卡片种类。character=人物，scene=场景，prop=道具，other=其它（单图资产）。 */
export type AssetKind = "character" | "scene" | "prop" | "other";

/** 槽位生命周期：草稿 → 通过 → 锁定（锁定后生成不得覆盖，防止跑歪了被静默替换）。 */
export type AssetStatus = "draft" | "approved" | "locked";

/** 槽位键：不同 kind 的可用槽位不同（见 ASSET_SLOT_KEYS）。 */
export type AssetSlotKey =
  | "front" | "three_quarter" | "side" | "back" | "face"
  | "angle_front" | "angle_left" | "angle_right" | "angle_back" | "god"
  | "hero" | "detail"
  | "main";

export interface AssetSlotVersion {
  url: string;
  seed?: number | null;
  at: number;
}

export interface AssetSlot {
  key: AssetSlotKey;
  label: string;
  /** 资源 URL；空串表示这个槽还没出图。 */
  url: string;
  status: AssetStatus;
  /** 最近一次生成它的 job id（upload 时为空）。 */
  jobId?: string | null;
  seed?: number | null;
  prompt?: string;
  /** 最近若干版（最多 5 版），用于回退对比。 */
  versions?: AssetSlotVersion[];
  updatedAt?: number | null;
}

export interface AssetCard {
  id: string;
  kind: AssetKind;
  name: string;
  note?: string;
  /** 人物卡可绑一个音色（复用 /api/characters 的音色库）。 */
  voiceId?: string | null;
  /** 卡片封面用哪个槽；为空时按「第一个有图的槽」兜底。 */
  coverSlot?: AssetSlotKey | null;
  promptTemplateId?: string | null;
  slots: AssetSlot[];
  tags?: string[];
  /** 乐观锁：每次写 +1，PUT 带旧值不匹配返回 409。 */
  revision: number;
  source?: string;
  updatedAt: number;
}

export interface AssetCardSummary {
  id: string;
  kind: AssetKind;
  name: string;
  note?: string;
  coverUrl: string;
  slotCount: number;
  filledCount: number;
  tags?: string[];
  revision: number;
  updatedAt: number;
}

export interface AssetUsageRef {
  key: string;
  label: string;
  source: string;
}

export interface AssetUsage {
  cardId: string;
  refs: AssetUsageRef[];
}

/* ── 全链路溯源 ─────────────────────────────────────────────────────── */

/** 溯源节点种类：成片 / 剪辑工程 / clip / job / 资产卡 / 资产槽 / 小说阶段 / 导入。 */
export type LineageNodeKind = "export" | "project" | "clip" | "job" | "cast" | "slot" | "stage" | "import";

export interface LineageNode {
  key: string;
  kind: LineageNodeKind;
  label: string;
  at: number;
  params?: Record<string, unknown>;
  parents?: string[];
  children?: string[];
}

/* ── 剪辑台（Editor）：时间线以「帧」为单位，fps 默认 24 ── */

export type EditorTrackKind = "video" | "audio" | "text" | "subtitle";

/** 片段的来源：work=本工作台生成的工程素材，import=用户导入，generated=一次生成任务产物 */
export interface EditorClipSource {
  kind: "work" | "import" | "generated";
  id?: string;
  url?: string;
}

/**
 * 文字/字幕样式。只保留能直接影响烧录结果的字段，避免出现「界面调了、出片没变」。
 */
export interface EditorTextStyle {
  /** 字号（像素）。省略时按画面高度 4.5% 自动算。 */
  size?: number;
  /** CSS 颜色或白名单里的颜色名。 */
  color?: string;
  position?: "top" | "middle" | "bottom";
  bold?: boolean;
}

/** 转场类型，与 ffmpeg xfade 的 transition 名一一对应（只开放这三个观感稳的）。 */
export type EditorTransitionType = "fade" | "fadeblack" | "fadewhite";

/**
 * 片段入点的转场。挂在「后一个片段」上：它表示这一段与前面那一段之间怎么过渡，
 * 因此第一个片段上的 transition 没有意义，渲染时会被忽略。
 */
export interface EditorTransition {
  type: EditorTransitionType;
  /** 转场时长（帧）。重叠消耗时间，成片总长会因此变短。 */
  frames: number;
}

/**
 * 一个片段。时间字段全部是帧：`start` 是它在轨道上的起点，`in` 是取源的第几帧，
 * `frames` 是占用的帧数；播放顺序由 start 决定，和 FreeVideo 的 clip 信封同构。
 */
export interface EditorClip {
  id: string;
  source: EditorClipSource;
  in: number;
  frames: number;
  start: number;
  speed?: number;
  reverse?: boolean;
  speedAudio?: "follow" | "mute";
  volume?: number;
  text?: string;
  textStyle?: EditorTextStyle;
  /** 与前一帧画面的过渡方式；第一个片段忽略。 */
  transition?: EditorTransition;
  note?: string;
  /** 音视频配对：同一段配音与画面共用 link */
  link?: string;
  jobId?: string;
}

export interface EditorTrack {
  id: string;
  kind: EditorTrackKind;
  clips: EditorClip[];
}

export interface EditorDoc {
  version: 1;
  fps: number;
  width: number;
  height: number;
  tracks: EditorTrack[];
}

export interface EditorProjectRecord {
  id: string;
  name: string;
  doc: EditorDoc;
  revision: number;
  createdAt: number;
  updatedAt: number;
}

export interface EditorProjectSummary {
  id: string;
  name: string;
  durationFrames: number;
  trackCount: number;
  clipCount: number;
  coverUrl?: string;
  revision: number;
  updatedAt: number;
}

/** 这台机器「能剪多大/多长」的静态能力，来自 /api/hardware + 显存分档 */
export interface EditorCapabilities {
  fps: number;
  maxSeconds: number;
  maxTracks: number;
  resolutions: { width: number; height: number; label: string }[];
  vramMiB: number | null;
  tier: string;
  note?: string;
}

export interface EditorBeatHit {
  at: number;
  strength: number;
}

export interface EditorBeats {
  bpm: number | null;
  /** 拍点时间（秒） */
  grid: number[];
  hits: EditorBeatHit[];
  note?: string;
}

export interface EditorWaveform {
  /** 0..1 的峰值数组，长度由服务端按目标点数重采样 */
  peaks: number[];
  duration: number;
  note?: string;
}

export type EditorRenderStatus = "queued" | "running" | "done" | "failed";

export interface EditorRenderRequest {
  projectId: string;
  clipIds?: string[];
}

export interface EditorRenderJob {
  id: string;
  status: EditorRenderStatus;
  progress?: number;
  url?: string;
  error?: string;
  startedAt: number;
  finishedAt?: number;
}

// —— 模型中心 2.0：显存推荐 + 下载队列（前后端共用的唯一类型来源）——

export type ModelRecommendStatus = "smooth" | "degraded" | "unsupported";

export interface ModelRecommendation {
  id: string;
  name: string;
  vendor: string;
  kind: string;
  runtime: string;
  sizeGiB: number;
  minVramGiB: number;
  license: string;
  status: ModelRecommendStatus;
  reason: string;
}

export interface ModelRecommendResult {
  tier: string;
  vramMiB: number;
  models: ModelRecommendation[];
}

export type DownloadStatus = "queued" | "running" | "done" | "failed" | "canceled";

export interface DownloadItem {
  id: string;
  modelId: string;
  name: string;
  url: string;
  targetPath: string;
  status: DownloadStatus;
  receivedBytes: number;
  totalBytes: number | null;
  error?: string;
  startedAt: number;
  finishedAt?: number;
  /** 本次从 `.part` 的第几字节继续（0 = 从头下载）。 */
  resumedFrom?: number;
  /** 服务端声明的 SHA-256（HuggingFace `X-Linked-ETag`）；没有则不校验。 */
  expectedSha256?: string;
  /** 下载完成后的实际 SHA-256。 */
  sha256?: string;
  /** true = 校验通过；false = 不符（任务失败并删残片）；null/undefined = 无参照值，未校验。 */
  verified?: boolean | null;
}

export interface StartDownloadInput {
  modelId: string;
  url?: string;
  /** 可覆盖目标目录；默认 modelsDir。 */
  targetDir?: string;
}

// —— 创作流水线（S5）：8 个生产阶段 × 技能阶段视图 ——

export interface PipelineGroup {
  key: string;
  label: string;
  hint: string;
  stages: string[];
}

export interface PipelineStageView {
  key: string;
  label: string;
  defaultSkill: string;
  skills: string[];
  group: string;
}

/* ---------- 模型库多路径（3.11） ----------
   「我别的盘已经有这些模型了」是本机用户的常态：登记目录、只读扫描、按哈希去重，
   命中目录再交给 ComfyUI 复用，绝不动用户文件。 */
export type ModelRootMode = "read" | "readwrite";

export interface ModelRoot {
  id: string;
  path: string;
  mode: ModelRootMode;
  scanDepth: number;
  /** 最近一次扫描到多少个候选文件（0 = 还没扫过）。 */
  fileCount: number;
  createdAt: number;
  updatedAt: number;
}

export type ModelFileStatus = "ok" | "suspect" | "bad";

export interface ModelFileEntry {
  /** 绝对路径，同时是去重键之一。 */
  path: string;
  rootId: string;
  fileName: string;
  sizeBytes: number;
  /** 仅深度校验时计算。 */
  sha256?: string;
  /** 文件名推断出的架构（flux / sdxl / sd15 / h3 / qwen / unknown）。 */
  arch: string;
  status: ModelFileStatus;
  /** 命中的 HUB_MODELS id；未命中为 null。 */
  matchedModelId: string | null;
  /** 状态说明（为什么 suspect / bad）。 */
  note?: string;
  lastSeen: number;
}

export interface ModelScanResult {
  scannedRoots: number;
  files: number;
  matched: number;
  /** 超过上限提前结束时为 true。 */
  truncated: boolean;
  durationMs: number;
  byRoot: { rootId: string; path: string; files: number; skipped: string | null }[];
}

export interface ModelInventory {
  files: ModelFileEntry[];
  /** 已登记但目录失效的根（不阻塞其它根）。 */
  missingRoots: { id: string; path: string }[];
  totalBytes: number;
}

export interface ModelAdoptResult {
  modelId: string;
  filePath: string;
  /** adopted = 已写进工作台自己的登记表；manual = 需要用户把片段贴进 ComfyUI 配置。 */
  mode: "adopted" | "manual";
  /** 可直接粘贴进 extra_model_paths.yaml 的片段（manual 时给）。 */
  snippet?: string;
  note: string;
}

export interface ModelVerifyResult {
  path: string;
  exists: boolean;
  sizeBytes: number;
  sizeMatchesCatalog: boolean | null;
  sha256?: string;
  status: ModelFileStatus;
  note?: string;
}
/* ── 环境体检（install/dispatch）：便携根、ffmpeg、字体、ComfyUI、磁盘 ── */

export type DoctorStatus = "ok" | "warn" | "missing";

/** 一条体检结果。`fix` 是用户能照做的一句话，不写「请联系管理员」这种空话。 */
export interface DoctorCheck {
  id: string;
  label: string;
  status: DoctorStatus;
  detail: string;
  fix?: string;
}

export interface DoctorReport {
  /** 全部 ok 或 warn 才算可以开工；missing 一定有阻断项。 */
  ready: boolean;
  root: string;
  platform: string;
  node: string;
  checkedAt: number;
  checks: DoctorCheck[];
}
/* ── FreeVideo 引擎（可选加速层）──────────────────────────── */

/**
 * 引擎状态。`installed` = 磁盘上有启动器或 ComfyUI；`ready` = ComfyUI + FreeVideo 插件都在。
 * 引擎不是独立推理服务，它就是一个带了插件的 ComfyUI，出片仍走 /api/generate。
 */
export interface EngineStatus {
  installed: boolean;
  ready: boolean;
  engineRoot: string;
  /** 引擎 ComfyUI 的地址；没装就是空串。 */
  comfyUrl: string;
  comfyDir: string | null;
  pluginDir: string | null;
  modelsDir: string | null;
  message: string;
  checkedAt: number;
}

/* ── 装机档位与勾选式下载 ────────────────────────────────── */

/** 装机档位：按显存分四档，云端档不下载任何权重。 */
export type BundleTier = "cloud" | "light" | "standard" | "high";

export interface BundleModelView {
  id: string;
  name: string;
  kind: string;
  sizeGiB: number;
  /** 目标文件已在磁盘上。 */
  installed: boolean;
}

export interface ModelBundleView {
  tier: BundleTier;
  label: string;
  note: string;
  /** 与当前显卡匹配的那一档（界面默认勾选它）。 */
  recommended: boolean;
  totalGiB: number;
  /** 只算还没装的，就是这次要下的量。 */
  missingGiB: number;
  models: BundleModelView[];
}

export interface BundleInstallResult {
  items: Array<{ id: string; modelId: string; status: string }>;
  /** 没入队的，附原因（已安装 / 已在下载队列 / 未知模型）。 */
  skipped: Array<{ modelId: string; reason: string }>;
}