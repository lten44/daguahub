import type { ResourceDownload, ResourceGroup, ResourceItemState as ResourceItem, HardwareRecommendation, HardwareInfo, HardwareSummary as HubHardware, HubModelState as HubModel, AudioHubRow, RewriteSettings, TrashEntry } from "@daguahub/core";
import type {
  GenerateImageRequest,
  JobSnapshot,
  ModelDescriptor,
  WorkflowProfile,
  DirectorConfig,
} from "@daguahub/core";
import type { Edge } from "@xyflow/react";
import type { CanvasNode } from "../types";
import { CanvasSaveQueue } from "../canvasPersistence";
import { apiFetch } from "../apiTransport";
import { describeHttpError } from "./http-error";

const canvasSaves = new CanvasSaveQueue();

async function json<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await apiFetch(url, init);
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(describeHttpError(res.status, text));
  }
  return (await res.json()) as T;
}

export async function fetchModels(): Promise<ModelDescriptor[]> {
  const data = await json<{ models: ModelDescriptor[] }>("/api/models");
  return data.models;
}

export type { ResourceDownload };

export type { ResourceGroup };

export type { ResourceItem };

export type { HardwareRecommendation };

export type { HardwareInfo };

export async function fetchHardware(): Promise<HardwareInfo> {
  return json("/api/hardware");
}

export async function fetchResources(): Promise<{
  modelsRoot: string;
  resourcesRoot: string;
  groups: ResourceGroup[];
  items: ResourceItem[];
  missing: number;
}> {
  return json("/api/resources");
}

/** 资源中心的应用内下载：断点续传 + 镜像回退，落盘即落在模型目录的正确层级。 */
export interface ResourceDownloadJob {
  id: string;
  name: string;
  target: string;
  urls: string[];
  route: string;
  status: "queued" | "downloading" | "done" | "error" | "canceled";
  received: number;
  total: number;
  speedBps: number;
  error?: string;
  startedAt: number;
  finishedAt?: number;
}

export async function fetchDownloads(): Promise<{ modelsRoot: string; jobs: ResourceDownloadJob[] }> {
  return json("/api/downloads");
}

export async function startDownload(id: string): Promise<{ ok: boolean; job: ResourceDownloadJob }> {
  return json("/api/downloads/start", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id }),
  });
}

export async function cancelDownload(id: string): Promise<{ ok: boolean }> {
  return json("/api/downloads/cancel", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id }),
  });
}

export async function resetDownload(id: string): Promise<{ ok: boolean }> {
  return json("/api/downloads/reset", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id }),
  });
}
export async function installResource(id: string): Promise<void> {
  await json("/api/resources/install", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id }),
  });
}

export async function fetchWorkflows(): Promise<WorkflowProfile[]> {
  const data = await json<{ workflows: WorkflowProfile[] }>("/api/workflows");
  return data.workflows;
}

export async function submitGeneration(
  body: GenerateImageRequest,
): Promise<JobSnapshot> {
  // 云端模型（id 带 cloud: 前缀）走网络 API 通道；对画布暴露同样的 JobSnapshot，
  // 上层轮询、进度、产物展示一行都不用改。
  if (typeof body.modelId === "string" && body.modelId.startsWith("cloud:")) {
    const data = await json<{ job: JobSnapshot }>("/api/cloud/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: body.modelId,
        prompt: body.prompt,
        width: body.width,
        height: body.height,
        n: body.n,
        referenceImages: [
          ...(body.referenceImageUrl ? [body.referenceImageUrl] : []),
          ...(body.referenceImageUrls ?? []),
        ],
      }),
    });
    return data.job;
  }
  const data = await json<{ job: JobSnapshot }>("/api/generate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return data.job;
}

/** Backwards-compatible alias used by older callers. */
export const generateImage = submitGeneration;

export async function fetchJob(id: string): Promise<JobSnapshot> {
  // 云端任务的 id 是 cloud-xxxx：轮询走云端通道，形状不变。
  const path = id.startsWith("cloud-") ? `/api/cloud/jobs/${id}` : `/api/jobs/${id}`;
  const data = await json<{ job: JobSnapshot }>(path);
  return data.job;
}

export interface MediaEnhanceJob {
  id: string;
  runId: string;
  kind: string;
  status: "running" | "ready" | "failed" | "canceled";
  error?: string;
  output?: { url: string; filename: string; width?: number; height?: number; duration?: number; fps?: number; frameCount?: number };
}

/** Start a chunked RelayVSR 2× enhancement for any local video (≤90s). */
export async function enhanceVideoSource(sourceUrl: string): Promise<MediaEnhanceJob> {
  return json<MediaEnhanceJob>("/api/enhance", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sourceUrl }),
  });
}

export async function fetchMediaJob(id: string): Promise<MediaEnhanceJob> {
  return json<MediaEnhanceJob>(`/api/director/media/${encodeURIComponent(id)}`);
}

export async function cancelJob(id: string): Promise<JobSnapshot> {
  const path = id.startsWith("cloud-") ? `/api/cloud/jobs/${id}/cancel` : `/api/jobs/${id}/cancel`;
  const data = await json<{ job: JobSnapshot }>(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{}",
  });
  return data.job;
}

// ---------------------------------------------------------------- 云端模型（网络 API）
export interface CloudModelEntry {
  id: string;
  label: string;
  kind: "image" | "video";
  protocol: "openai-images" | "openai-images-edit" | "ark-video";
  params?: Record<string, unknown>;
}

export interface CloudProviderView {
  id: string;
  name: string;
  baseUrl: string;
  enabled: boolean;
  hasKey: boolean;
  models: CloudModelEntry[];
}

export interface CloudTemplate {
  id: string;
  name: string;
  baseUrl: string;
  docs?: string;
  hint?: string;
  models: CloudModelEntry[];
}

export async function fetchCloudProviders(): Promise<{
  templates: CloudTemplate[];
  providers: CloudProviderView[];
  configPath: string;
}> {
  return json("/api/cloud/providers");
}

export async function addCloudProvider(templateId: string): Promise<CloudProviderView> {
  const data = await json<{ provider: CloudProviderView }>("/api/cloud/providers", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ templateId }),
  });
  return data.provider;
}

export async function saveCloudProvider(input: {
  id: string;
  name: string;
  baseUrl: string;
  apiKey?: string;
  enabled: boolean;
  models: CloudModelEntry[];
}): Promise<CloudProviderView> {
  const data = await json<{ provider: CloudProviderView }>("/api/cloud/providers", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  return data.provider;
}

export async function deleteCloudProvider(id: string): Promise<void> {
  await json(`/api/cloud/providers/${encodeURIComponent(id)}`, { method: "DELETE" });
}

export interface CloudTestResult {
  ok: boolean;
  status: number;
  ms: number;
  detail?: string;
  hint?: string;
  models?: string[];
}

export async function testCloudProvider(id: string): Promise<CloudTestResult> {
  return json<CloudTestResult>(`/api/cloud/providers/${encodeURIComponent(id)}/test`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{}",
  });
}

export interface JobListEntry extends JobSnapshot {
  mode?: string;
  request?: GenerateImageRequest;
}

export async function fetchJobs(): Promise<{ jobs: JobListEntry[]; active: number }> {
  return json<{ jobs: JobListEntry[]; active: number }>("/api/jobs");
}

export interface MemoryStatus {
  ok?: boolean;
  stats?: {
    total_bytes?: number;
    free_bytes?: number;
    torch_free_bytes?: number;
    device?: string;
  };
  error?: string;
}

export async function fetchMemoryStatus(): Promise<MemoryStatus> {
  // 顶栏的显存指示每 2 秒刷一次，用户不在等它；降优先级别跟点击触发的请求抢队头。
  return json<MemoryStatus>("/api/memory/status", { cache: "no-store", priority: "low" });
}

export async function cleanupMemory(
  mode: "soft" | "hard",
): Promise<unknown> {
  return json("/api/memory/cleanup", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ mode }),
  });
}

export async function fetchHealth(): Promise<{ ok: boolean; comfy: boolean }> {
  return json<{ ok: boolean; comfy: boolean }>("/api/health");
}

/** ComfyUI 启停：离线时一键拉起本地便携包，不用去双击 bat。 */
export interface ComfyControl {
  online: boolean;
  installed: boolean;
  running: boolean;
  pid: number | null;
  startedAt: number | null;
  dir: string;
  url: string;
  autoStart: boolean;
  error: string;
}

export async function fetchComfyControl(): Promise<ComfyControl> {
  return json<ComfyControl>("/api/comfy/control");
}

export async function startComfy(): Promise<{ ok: boolean; already?: boolean; starting?: boolean; pid?: number; log?: string }> {
  return json("/api/comfy/control/start", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
}

export async function stopComfy(): Promise<{ ok: boolean; stopped: boolean }> {
  return json("/api/comfy/control/stop", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
}

/** 记住「随应用自动拉起 ComfyUI」的开关（存在数据目录 comfy-settings.json）。 */
export async function setComfyAutostart(enabled: boolean): Promise<{ ok: boolean; autoStart: boolean }> {
  return json("/api/comfy/control/autostart", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ enabled }),
  });
}

/** 音频后端（Aixora Studio）：配音 / 音乐 / ASR 都在它那边跑，这里只做托管与清单。 */
export interface AudioBackend {
  online: boolean;
  installed: boolean;
  running: boolean;
  pid: number | null;
  startedAt: number | null;
  dir: string;
  url: string;
  autoStart: boolean;
  error: string;
  application: string | null;
  version: string | null;
  hardware: { vram_gb?: number; backend?: string; name?: string } | null;
  serverText: string | null;
  serverModel: string | null;
  busy: boolean;
  job: { id?: string; task?: string; model?: string; state?: string } | null;
}

export interface AudioCatalogEntry {
  id: string;
  label: string;
  family: string;
  task: string;
  modelTask: string;
  installed: boolean;
  installable: boolean;
  incomplete: boolean;
  minVramGb: number | null;
  sizeBytes: number | null;
  description: string;
}

export async function fetchAudioBackend(): Promise<AudioBackend> {
  return json<AudioBackend>("/api/audio/backend");
}

export async function startAudioBackend(): Promise<{ ok: boolean; already?: boolean; starting?: boolean; pid?: number; log?: string }> {
  return json("/api/audio/backend/start", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
}

export async function stopAudioBackend(): Promise<{ ok: boolean; stopped: boolean; pid: number | null }> {
  return json("/api/audio/backend/stop", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
}

export async function setAudioAutostart(enabled: boolean): Promise<{ ok: boolean; autoStart: boolean }> {
  return json("/api/audio/backend/autostart", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ enabled }),
  });
}

export async function fetchAudioCatalog(): Promise<{ version: string | null; total: number; models: AudioCatalogEntry[] }> {
  return json("/api/audio/catalog");
}

/** 音频工作台合成任务：提交后轮询到 done / error。 */
export interface WorkbenchVoiceJob {
  status: "queued" | "running" | "done" | "error";
  message: string;
  voice?: { id: string; name: string; url: string; designText?: string; refText?: string };
  bytes?: number;
  error?: string;
  // preview 模式（配音试听 / 音乐音效）：不落库，音频以 base64 回来。
  audioB64?: string;
  mime?: string;
}

export async function startWorkbenchVoice(body: {
  characterId?: string;
  text: string;
  model?: string;
  refVoiceId?: string;
  refCatalogPath?: string;
  refCatalogText?: string;
  name?: string;
  task?: "tts" | "music" | "sfx" | "design";
  preview?: boolean;
}): Promise<{ jobId: string }> {
  return json("/api/voices/generate-audio", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

export async function pollWorkbenchVoice(jobId: string): Promise<WorkbenchVoiceJob> {
  return json(`/api/voices/generate-audio/${encodeURIComponent(jobId)}`);
}

export interface SystemStatus {
  comfy: { ok: boolean; stats?: unknown; error?: string };
  memory: { ok: boolean; data?: unknown; error?: string };
  queue: { running: number; pending: number } | { ok: false; error: string };
  jobs: { active: number; total: number };
}

export async function fetchSystem(): Promise<SystemStatus> {
  return json<SystemStatus>("/api/system");
}

export interface CanvasInfo {
  id: string;
  name: string;
  updatedAt: number | null;
}

export interface SavedCanvas extends CanvasInfo {
  nodes: CanvasNode[];
  edges: Edge[];
}

export async function fetchCanvases(): Promise<CanvasInfo[]> {
  const data = await json<{ canvases: CanvasInfo[] }>("/api/canvases");
  return data.canvases;
}

export async function createCanvas(name: string): Promise<CanvasInfo> {
  return json<CanvasInfo>("/api/canvases", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name }),
  });
}

export async function renameCanvas(id: string, name: string): Promise<void> {
  await json(`/api/canvases/${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name }),
  });
}

export async function deleteCanvas(id: string): Promise<void> {
  await json(`/api/canvases/${encodeURIComponent(id)}`, { method: "DELETE" });
}

export async function fetchCanvas(id = "main"): Promise<SavedCanvas> {
  return json<SavedCanvas>(`/api/canvas?id=${encodeURIComponent(id)}`);
}

export async function saveCanvas(
  nodes: CanvasNode[],
  edges: Edge[],
  id = "main",
  name?: string,
): Promise<void> {
  await canvasSaves.save(id, () => json<void>("/api/canvas", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id, name, nodes, edges }),
  }));
}

export interface UploadedAsset {
  url: string;
  kind: "image" | "video" | "audio";
  fileName: string;
}

export async function uploadAsset(file: File): Promise<UploadedAsset> {
  const form = new FormData();
  form.append("file", file);
  const res = await apiFetch("/api/assets/upload", { method: "POST", body: form });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(describeHttpError(res.status, text));
  }
  return (await res.json()) as UploadedAsset;
}

/** Copy a local source frame into assets as a reference, never as a generated result. */
export async function importStoryboardFrame(url: string, index: number): Promise<UploadedAsset> {
  if (!url.startsWith("/api/storyboard/ref-frames/") && !url.startsWith("/api/storyboard/files/")) throw new Error("请使用本机导入视频的镜头截图。");
  const response = await apiFetch(url);
  if (!response.ok) throw new Error("原片截图读取失败，请重新导入参考视频。");
  const blob = await response.blob();
  if (!blob.type.startsWith("image/") || !blob.size) throw new Error("原片截图无效，请重新导入参考视频。");
  const ext = blob.type === "image/png" ? "png" : blob.type === "image/webp" ? "webp" : "jpg";
  return uploadAsset(new File([blob], `shot-${index}-source-reference.${ext}`, { type: blob.type }));
}

export interface LibraryItem {
  id: string;
  name: string;
  relativePath: string;
  url: string;
  kind: "image" | "video" | "audio";
  source: "generate" | "upload";
  mtimeMs: number;
  size: number;
  referencedBy: { id: string; name: string }[];
}

export interface LibraryResult {
  items: LibraryItem[];
  total: number;
  totalBytes: number;
  trash: number;
}

export async function fetchLibrary(): Promise<LibraryResult> {
  return json<LibraryResult>("/api/library");
}

export interface LibraryDeleteResult {
  ok: boolean;
  mode: "trash" | "permanent";
  deleted: { id: string; name: string; bytes: number }[];
  skipped: { id: string; name: string; reason: string }[];
  bytesFreed: number;
  trashCount: number;
}

export async function deleteLibraryBatch(
  items: { source: "generate" | "upload"; path: string }[],
  options: { mode?: "trash" | "permanent"; force?: boolean } = {},
): Promise<LibraryDeleteResult> {
  return json("/api/library/delete", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      items,
      mode: options.mode ?? "trash",
      force: Boolean(options.force),
    }),
  });
}

export type { TrashEntry };

export async function fetchTrash(): Promise<{
  items: TrashEntry[];
  totalBytes: number;
}> {
  return json("/api/library/trash");
}

export async function restoreTrash(ids: string[]): Promise<{
  ok: boolean;
  restored: string[];
  failed: { id: string; reason: string }[];
}> {
  return json("/api/library/trash/restore", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ids }),
  });
}

export async function emptyTrash(): Promise<void> {
  await json("/api/library/trash/empty", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({}),
  });
}

export interface RewriteRule {
  id: string;
  name: string;
  file: string;
  mode: string;
  description: string;
}

export async function fetchRewriteRules(): Promise<RewriteRule[]> {
  const data = await json<{ rules: RewriteRule[] }>("/api/rewrite/rules");
  return data.rules;
}

export async function fetchAssetPaths(): Promise<{
  assets: string;
  output: string;
}> {
  return json("/api/assets/paths");
}

export async function openAssetLibrary(): Promise<{
  ok: boolean;
  path: string;
  total: number;
  linked: number;
  opened: boolean;
  foreground: boolean;
  failed: number;
}> {
  return json("/api/assets/open-library", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({}),
  });
}

export async function deleteLibraryItem(
  source: "generate" | "upload",
  relativePath: string,
): Promise<void> {
  await json("/api/library", {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ source, path: relativePath }),
  });
}

export type { RewriteSettings };

export async function fetchRewriteSettings(): Promise<RewriteSettings> {
  return json<RewriteSettings>("/api/rewrite/settings");
}

export async function saveRewriteSettings(body: {
  apiKey?: string;
  baseUrl?: string;
  model?: string;
  proxy?: string;
}): Promise<RewriteSettings> {
  return json<RewriteSettings>("/api/rewrite/settings", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

export interface OllamaStatus {
  running: boolean;
  models: string[];
}

// ---- 文本模型配置档案（多套 API + 真实连通测试）----
export interface TextModelProfile {
  id: string;
  name: string;
  baseUrl: string;
  model: string;
  proxy: string;
  hasKey: boolean;
  local?: boolean;
}

export interface TextModelProfiles {
  activeId: string;
  profiles: TextModelProfile[];
}

export async function fetchTextModelProfiles(): Promise<TextModelProfiles> {
  return json<TextModelProfiles>("/api/rewrite/profiles");
}

export async function saveTextModelProfile(body: {
  id?: string;
  name?: string;
  baseUrl: string;
  model: string;
  apiKey?: string;
  proxy?: string;
}): Promise<{ ok: boolean; id: string; activeId: string; profiles: TextModelProfile[] }> {
  return json("/api/rewrite/profiles", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

export async function activateTextModelProfile(id: string): Promise<{ ok: boolean; activeId: string; profiles: TextModelProfile[] }> {
  return json("/api/rewrite/profiles/activate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id }),
  });
}

export async function deleteTextModelProfile(id: string): Promise<{ ok: boolean; activeId: string; profiles: TextModelProfile[] }> {
  return json(`/api/rewrite/profiles/${encodeURIComponent(id)}/delete`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{}",
  });
}

export async function testTextModelProfile(id?: string): Promise<{ ok: boolean; latencyMs: number; reply: string }> {
  return json("/api/rewrite/test", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id: id ?? "" }),
  });
}

// ---- 人声 / 伴奏分离 ----
export interface SeparateStem {
  name: string;
  b64: string;
  mime: string;
  bytes: number;
}

export interface SeparateJob {
  status: "queued" | "running" | "done" | "error";
  message: string;
  stems?: SeparateStem[];
  error?: string;
}

export async function startSeparate(body: { audioB64: string; mime?: string; fileName?: string; model?: string }): Promise<{ jobId: string }> {
  return json("/api/voices/separate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

export async function pollSeparate(jobId: string): Promise<SeparateJob> {
  return json<SeparateJob>(`/api/voices/separate/${encodeURIComponent(jobId)}`);
}

// ---- 视频字幕 / 翻译配音（Aixora scenario 代理）----
export interface ScenarioSegment {
  id: number | string;
  start: number;
  end: number;
  text: string;
  translation?: string;
  speed?: number;
  audio?: { url?: string; duration?: number };
}

export interface ScenarioProject {
  id: string;
  name: string;
  scenario: "subtitles" | "dubbing";
  revision: number;
  segments: ScenarioSegment[];
  exports: Array<{ name?: string; url?: string }>;
  preview?: { name?: string; url?: string } | null;
  media: { name?: string; duration?: number; url?: string; has_audio?: boolean };
  source_language?: string;
  target_language?: string;
  asr_model?: string;
  tts_model?: string;
  tts_voice?: string;
  confirmed_source?: boolean;
  confirmed_translation?: boolean;
  confirmed_audio?: boolean;
  job_id?: string | null;
  [key: string]: unknown;
}

export interface ScenarioCapabilities {
  asr_models: Array<{ id: string; name: string; installed: boolean; timestamps?: boolean; languages?: string[] }>;
  tts_models: Array<{
    id: string; name: string; installed: boolean; voices?: string[];
    voice_mode?: string; requires_reference_text?: boolean; languages?: string[];
  }>;
  recommended_asr?: { id: string; reason?: string } | null;
  recommended_tts?: { id: string; reason?: string } | null;
  llmReady?: boolean;
}

export interface ScenarioJob {
  id?: string;
  status: string;
  message?: string;
  stage?: string;
  progress?: number;
}

export function scenarioFileUrl(path: string): string {
  return `/api/audio/proxy?path=${encodeURIComponent(path)}`;
}

export async function fetchVideoCapabilities(): Promise<ScenarioCapabilities> {
  return json<ScenarioCapabilities>("/api/video/capabilities");
}

export async function fetchVideoProjects(): Promise<{ projects: ScenarioProject[] }> {
  return json("/api/video/projects");
}

export async function createVideoProject(body: {
  fileB64: string; fileMime?: string; fileName: string;
  subtitleText?: string; name?: string; scenario: "subtitles" | "dubbing";
}): Promise<ScenarioProject> {
  return json("/api/video/projects", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

export async function patchVideoProject(id: string, changes: Record<string, unknown>): Promise<ScenarioProject> {
  return json(`/api/video/projects/${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(changes),
  });
}

export async function submitVideoAction(id: string, body: { action: string; revision: number; options?: Record<string, unknown> }): Promise<{ id: string }> {
  return json(`/api/video/projects/${encodeURIComponent(id)}/actions`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

export async function fetchVideoJob(jobId: string): Promise<ScenarioJob> {
  return json<ScenarioJob>(`/api/video/jobs/${encodeURIComponent(jobId)}`);
}

export async function cancelVideoJob(jobId: string): Promise<ScenarioJob> {
  return json(`/api/video/jobs/${encodeURIComponent(jobId)}/cancel`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{}",
  });
}

export async function fetchOllamaStatus(): Promise<OllamaStatus> {
  return json<OllamaStatus>("/api/rewrite/ollama");
}

export async function startOllama(): Promise<
  OllamaStatus & { started?: boolean; error?: string }
> {
  return json("/api/rewrite/ollama/start", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({}),
  });
}

export async function rewritePrompt(
  prompt: string,
  ruleId: string,
): Promise<string> {
  const data = await json<{ text: string }>("/api/rewrite", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ prompt, ruleId }),
  });
  return data.text;
}

export interface StoryboardShot {
  sceneId?: string;
  useSceneReference?: boolean;
  staging?: string;
  promptNeedsSync?: boolean;
  summary?: string;
  index: number;
  start: number;
  end: number;
  duration: number;
  frameUrl?: string;
  shotSize?: string;
  camera?: string;
  action?: string;
  promptImage?: string;
  promptVideo?: string;
  dialogue?: string;
  transition?: string;
  continuity?: string;
  refs?: string[];
  confidence?: number;
  characters?: string[];
}

export interface Storyboard {
  id?: string;
  title?: string;
  source?: { duration?: number; width?: number; height?: number; fps?: number };
  format?: { aspect?: string; fps?: number; width?: number; height?: number };
  styleBible?: Record<string, unknown>;
  hardwarePlan?: Record<string, unknown>;
  shots: StoryboardShot[];
  director?: DirectorConfig;
}

export interface StoryboardProjectInfo {
  id: string;
  title: string;
  version: number;
  updatedAt: number;
}

export interface StoryboardProject extends StoryboardProjectInfo {
  storyboard: Storyboard;
}

export async function fetchStoryboardProjects(): Promise<StoryboardProjectInfo[]> {
  return (await json<{ projects: StoryboardProjectInfo[] }>("/api/storyboard/projects")).projects;
}

export async function fetchStoryboardProject(id: string): Promise<StoryboardProject> {
  return json(`/api/storyboard/projects/${encodeURIComponent(id)}`);
}

export async function createStoryboardProject(storyboard: Storyboard): Promise<StoryboardProject> {
  return json("/api/storyboard/projects", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(storyboard) });
}

export async function saveStoryboardProject(id: string, version: number, storyboard: Storyboard): Promise<StoryboardProject> {
  return json(`/api/storyboard/projects/${encodeURIComponent(id)}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ version, storyboard }) });
}

export async function fetchReferenceStoryboard(): Promise<Storyboard> {
  return json<Storyboard>("/api/storyboard/reference");
}

export async function analyzeStoryboardVideo(file: File): Promise<Storyboard> {
  const form = new FormData();
  form.append("file", file);
  const res = await apiFetch("/api/storyboard/analyze", {
    method: "POST",
    body: form,
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(describeHttpError(res.status, text));
  }
  return (await res.json()) as Storyboard;
}

export interface VisionShotResult {
  index: number;
  description?: string;
  shot_size?: string;
  camera_angle?: string;
  camera_move?: string;
  transition?: string;
  characters?: string | string[];
  scene?: string;
  props?: string | string[];
  lighting?: string;
  color?: string;
  narrative_role?: string;
  image_prompt?: string;
  video_prompt?: string;
  confidence?: number;
}

export async function analyzeStoryboardVision(
  shots: StoryboardShot[],
  storyboardId?: string,
): Promise<{ shots: VisionShotResult[]; usage?: unknown }> {
  return json("/api/storyboard/vision", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      storyboardId,
      shots: shots.map((shot) => ({
        index: shot.index,
        start: shot.start,
        end: shot.end,
        frameUrl: shot.frameUrl,
        shotSize: shot.shotSize,
      })),
    }),
  });
}

/** 模型中心：本机配置 + 可选模型（能不能装按显存判断，服务端给结论，前端不再算）。 */
export type { HubHardware };

export type { HubModel };

export interface ModelHubResult {
  hardware: HubHardware;
  tier: "cpu" | "basic" | "standard" | "high" | "ultra";
  tierLabel: string;
  runtime: {
    comfyui: { online: boolean };
    aixora: { online: boolean; dir: string | null };
  };
  models: HubModel[];
  /** Aixora 音频模型（离线也列全；在线时含就位状态） */
  audio: AudioHubRow[];
}

export function fetchModelHub(): Promise<ModelHubResult> {
  return json("/api/model-hub");
}

/** Aixora 音频模型行：specs 静态字段 + 在线核对出的就位状态。 */
export type { AudioHubRow };

export interface AudioDownloadJob {
  id: string;
  model: string;
  label: string;
  status: string;
  message: string;
  received: number;
  total: number;
  route: string;
}

export function fetchAudioDownloads(): Promise<{ online: boolean; downloads: AudioDownloadJob[] }> {
  return json("/api/audio/downloads");
}

export function startAudioDownload(model: string): Promise<{ ok: boolean; download: unknown }> {
  return json("/api/audio/download/start", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model }),
  });
}

export function controlAudioDownload(
  model: string,
  action: "pause" | "resume" | "cancel",
): Promise<{ ok: boolean }> {
  return json("/api/audio/download/control", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model, action }),
  });
}

export interface AudioLoadResult {
  ok: boolean;
  message: string;
  serverModel: string | null;
  serverText: string | null;
}

export function loadAudioModel(model: string): Promise<AudioLoadResult> {
  return json("/api/audio/load", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model }),
  });
}

export function unloadAudioModel(): Promise<AudioLoadResult> {
  return json("/api/audio/unload", { method: "POST" });
}

// 单一出口：其余 API 分组从这里透出，页面与组件一律只 import "../api"。
export * from "./studio";
export * from "./extensions";
export * from "./workbench";
export * from "./voices";
export * from "./assets";
export * from "./editor";
export * from "./modelhub";
export * from "./system";
