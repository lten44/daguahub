export type Mode =
  | "t2i"
  | "i2i"
  | "t2v"
  | "i2v"
  | "ref2v"
  | "t2m"
  | "cover"
  | "upscale";

export type GenerateMode = "t2i" | "i2i" | "t2v" | "i2v" | "ref2v" | "t2m" | "cover" | "upscale";

export type JobStatus =
  | "queued"
  | "running"
  | "succeeded"
  | "failed"
  | "canceled";

export interface ModelDescriptor {
  id: string;
  name: string;
  /**
   * 模型跑在哪：`comfyui` 是本机工作流，`cloud` 是网络 API。
   * 加这个联合是为了让云端模型能出现在同一份清单里，前端只按 id 前缀 `cloud:` 分流提交。
   */
  provider: "comfyui" | "cloud";
  modes: Mode[];
  available: boolean;
  eta: string;
  description: string;
  /** Short characteristic shown next to the model name in pickers. */
  tagline?: string;
  badge?: string;
  /** 云端模型的厂商显示名（本地模型不填）。 */
  providerName?: string;
}

/**
 * A user-selectable optimization profile inside one model family.
 * Workflows can differ by sampler, LoRA, precision or post-processing;
 * `modelId` is the concrete local model used for that profile.
 */
export interface WorkflowProfile {
  id: string;
  name: string;
  family: string;
  modelId: string;
  modes: GenerateMode[];
  description: string;
  tag?: string;
  steps?: number;
}

export interface GenerateImageRequest {
  /** Stable retry identifier. Reusing it cannot submit a second model task. */
  requestId?: string;
  /** Human-readable project/asset name; server sanitizes it before constructing an output prefix. */
  outputName?: string;
  /** Storyboard footage is silent; dialogue, effects and music are mixed separately. */
  productionMode?: "storyboard";
  prompt: string;
  negativePrompt?: string;
  /** Opt into the uncensored H3 checkpoint (10Eros) + heretic text encoder; off by default. */
  h3Nsfw?: boolean;
  /** Experimental override: a specific H3 UNET checkpoint filename (e.g. an alternate int8/hybrid build).
   *  When set, the default text encoder and turbo LoRA are used unchanged. Omitted keeps current behavior. */
  h3Unet?: string;
  /** 生成前用扩写规则自动扩写提示词（复用 /api/rewrite 规则）；默认关闭。 */
  expandPrompt?: boolean;
  /** 扩写规则 id；省略时图片默认 general、视频默认 wan-video。 */
  expandRule?: string;
  width?: number;
  height?: number;
  steps?: number;
  seed?: number;
  modelId?: string;
  /** Optional optimization/workflow profile; resolves to modelId + defaults. */
  workflowId?: string;
  /** Optional curated H3 adapter and its matching sampling protocol. */
  h3Profile?: import("./h3Profiles.js").H3ProfileId;
  turbo?: boolean;
  modelFile?: "int8" | "bf16";
  mode?: GenerateMode;
  /** One or more canvas/asset URLs used for i2i, i2v or ref2v. */
  referenceImageUrl?: string;
  referenceImageUrls?: string[];
  /** Hard frame chain for H3 image-to-video: first frame is usually the previous shot's last frame. */
  firstFrameUrl?: string;
  /** Hard frame chain for H3 image-to-video: last frame is the current confirmed storyboard image. */
  lastFrameUrl?: string;
  /** Internal director hand-off: resolve this prior video's last frame into firstFrameUrl before submit. */
  firstFrameFromVideoUrl?: string;
  /** White-on-black mask used by Qwen Image inpainting. */
  maskImageUrl?: string;
  /** H3 omni-reference video/audio inputs. */
  referenceVideoUrls?: string[];
  referenceAudioUrls?: string[];
  /** Number of images for t2i/i2i. */
  n?: number;
  /** Target seconds for video models; delivery rounds to the nearest output frame. */
  duration?: number;
  /** Delivery fps (8-60); H3 native AV sampling remains 24fps. */
  fps?: number;
  /** When false, the final video is muxed without an audio track. */
  generateAudio?: boolean;
  /** Opt-in native H3 audio for storyboard film. When true, the voice/music policy keeps
   *  the model's own audio track (dialogue, ambience, score) instead of forcing silent footage.
   *  Default (undefined/false) preserves the existing silent-footage contract unchanged. */
  nativeAudio?: boolean;
  /** YuE2 music generation fields. */
  musicStyle?: string;
  lyrics?: string;
  cot?: "full" | "melody" | "off";
  maxDuration?: number;
  abc?: string;
  loras?: { name: string; strength: number; stage: "model" | "clip" }[];
  preview?: boolean;
}

export interface JobOutput {
  filename: string;
  subfolder: string;
  type: string;
  url: string;
  kind?: "image" | "video" | "audio";
  width?: number;
  height?: number;
  duration?: number;
  /** Measured delivery frame rate and decoded frame count, not request estimates. */
  fps?: number;
  frameCount?: number;
}

export interface JobSnapshot {
  id: string;
  promptId: string | null;
  status: JobStatus;
  outputs: JobOutput[];
  error?: string;
  startedAt: number;
  finishedAt?: number;
  /** 云端任务的 0–100 进度；本地 ComfyUI 任务不填（沿用原来的队列状态显示）。 */
  progress?: number;
  /** 云端任务的当前动作说明（如「排队中」「下载成片」）。 */
  note?: string;
  enhancement?: import("./videoEnhancement.js").VideoEnhancementPlan;
}

export { relayVsrX2, type VideoEnhancementPlan } from "./videoEnhancement.js";
export { miniMaxImage, miniMaxImageIssue } from "./minimaxImage.js";

export const DEFAULT_SERVER = {
  host: "127.0.0.1",
  port: 8765,
} as const;

export const DEFAULT_COMFY_URL = "http://127.0.0.1:8188";

export { applyStoryboardPolicy } from "./storyboardPolicy.js";
export { resolveH3VideoTiming, type H3VideoTiming } from "./videoTiming.js";
export type { DirectorConfig, DirectorScene, CastMember, AudioCue, DirectorStep, DirectorRun, DirectorShot, RunStatus, PreparedTrack, DirectorMediaJob, ReferenceTarget, FilmEnhancementState, FilmEnhancementChunk } from "./director.js";
export { directorImageRevision, directorStylePresets, directorIdentityRules, directorSceneRules, directorShotRules } from "./directorPrompts.js";
export { compileDirectorVideoPrompt, inspectDirectorShot, assertDirectorReferenceOrdinals, directorVideoPromptRevision, type DirectorVideoReference, type DirectorPromptIssue } from "./directorVideoPrompt.js";
export { directorRulesForShot, directorWritingGuidance, directorGuidanceSource, type DirectorGuidance } from "./directorGuidance.js";

export { h3ProfileIds, h3ProfileChoices, resolveH3Profile, type H3ProfileId } from "./h3Profiles.js";
export { directorImagePlan, directorImageModels, directorReferenceWorkflows, directorReferenceWorkflowIds } from "./directorImagePrompt.js";
export { directorBlockingForShot } from "./directorBlocking.js";
export type { TaskQueueItem, TaskQueueStep, TaskQueueStatus, TaskQueueSnapshot, TaskQueueAction } from "./taskQueue.js";

// 前后端共享的接口契约：两端都从这里取，不再各自声明一份（见 contracts.ts 顶部说明）。
export type {
  Membership,
  AgentSession,
  AgentMessage,
  AgentProposal,
  GpuPreset,
  TrashEntry,
  HardwareSummary,
  HardwareRecommendation,
  HardwareInfo,
  ResourceKind,
  ResourceDownload,
  ResourceItem,
  ResourceItemState,
  ResourceGroup,
  HubKind,
  HubTask,
  HubModel,
  HubModelState,
  AudioModelSpec,
  AudioHubRow,
  ProviderKind,
  PublicProvider,
  ProviderTemplate,
  VendorPreset,
  RewriteProfile,
  StoredRewriteSettings,
  RewriteSettings,
  BoardRenderOutput,
  BoardShot,
  CutClip,
  StudioEpisode,
  StudioProject,
  StudioSettings,
  TaskRole,
  TaskStatus,
  StudioTask,
  VideoBrief,
  ExposedField,
  AudioServiceNode,
  AudioServiceConfig,
  VramQueue,
  VramStatus,
  AssetKind,
  AssetStatus,
  AssetSlotKey,
  AssetSlotVersion,
  AssetSlot,
  AssetCard,
  AssetCardSummary,
  AssetUsageRef,
  AssetUsage,
  LineageNodeKind,
  LineageNode,
  EditorTrackKind,
  EditorClipSource,
  EditorTextStyle,
  EditorTransition,
  EditorTransitionType,
  EditorClip,
  EditorTrack,
  EditorDoc,
  EditorProjectRecord,
  EditorProjectSummary,
  EditorCapabilities,
  EditorBeatHit,
  EditorBeats,
  EditorWaveform,
  EditorRenderStatus,
  EditorRenderRequest,
  EditorRenderJob,
  ModelRecommendStatus,
  ModelRecommendation,
  ModelRecommendResult,
  DownloadStatus,
  DownloadItem,
  StartDownloadInput,
  PipelineGroup,
  PipelineStageView,
  ModelRootMode,
  ModelRoot,
  ModelFileStatus,
  ModelFileEntry,
  ModelScanResult,
  ModelInventory,
  ModelAdoptResult,
  ModelVerifyResult,
  DoctorStatus,
  DoctorCheck,
  DoctorReport,
  EngineStatus,
  BundleTier,
  BundleModelView,
  ModelBundleView,
  BundleInstallResult,
} from "./contracts.js";
