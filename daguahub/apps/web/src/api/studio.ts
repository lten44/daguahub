import type { BoardShot, CutClip, StudioEpisode, StudioProject, StudioSettings, TaskRole, TaskStatus, StudioTask, VramStatus } from "@daguahub/core";
import { apiFetch } from "../apiTransport";

async function readJson<T>(response: Response): Promise<T> {
  if (!response.ok) {
    const text = await response.text().catch(() => "");
    let message = text;
    try {
      const parsed = JSON.parse(text) as { error?: string; message?: string };
      message = parsed.error ?? parsed.message ?? text;
    } catch {
      /* keep raw */
    }
    throw new Error(message || `请求失败（HTTP ${response.status}）`);
  }
  return response.json() as Promise<T>;
}

export interface RunResult {
  output: string;
  provider: { id: string; name: string; kind: string; model: string };
  skill: { id: string; label: string; stage?: string };
}

export function runSkill(id: string, input: string, providerId?: string, temperature?: number): Promise<RunResult> {
  return apiFetch(`/api/skills/${encodeURIComponent(id)}/run`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      input,
      ...(providerId ? { providerId } : {}),
      ...(typeof temperature === "number" ? { temperature } : {}),
    }),
  }).then(response => readJson<RunResult>(response));
}

export function fetchSkillPrompt(id: string): Promise<{ id: string; label?: string; stage?: string; source: string; prompt: string }> {
  return apiFetch(`/api/skills/${encodeURIComponent(id)}`).then(response =>
    readJson<{ id: string; label?: string; stage?: string; source: string; prompt: string }>(response),
  );
}

export type { StudioProject };

const jsonHeaders = { "Content-Type": "application/json" };

export const fetchStudioProjects = () =>
  apiFetch("/api/studio/projects").then(r => readJson<{ projects: StudioProject[] }>(r));

export const createStudioProject = (title: string) =>
  apiFetch("/api/studio/projects", { method: "POST", headers: jsonHeaders, body: JSON.stringify({ title }) })
    .then(r => readJson<{ project: StudioProject }>(r));

export const renameStudioProject = (id: string, title: string) =>
  apiFetch(`/api/studio/projects/${id}`, { method: "PUT", headers: jsonHeaders, body: JSON.stringify({ title }) })
    .then(r => readJson<{ project: StudioProject }>(r));

export const deleteStudioProject = (id: string) =>
  apiFetch(`/api/studio/projects/${id}`, { method: "DELETE" }).then(r => readJson<{ ok: boolean }>(r));

export const fetchStudioOutputs = (id: string) =>
  apiFetch(`/api/studio/projects/${id}/outputs`).then(r =>
    readJson<{ outputs: Record<string, string>; locks?: Record<string, boolean> }>(r),
  );

/** 阶段锁：锁住后人和 Agent 都改不了这个阶段，只能显式解锁。 */
export const setStageLock = (id: string, stageKey: string, locked: boolean) =>
  apiFetch(`/api/studio/projects/${id}/outputs/${encodeURIComponent(stageKey)}/lock`, {
    method: "PUT",
    headers: jsonHeaders,
    body: JSON.stringify({ locked }),
  }).then(r => readJson<{ ok: boolean; locked: boolean }>(r));

export const saveStudioOutput = (id: string, stageKey: string, content: string) =>
  apiFetch(`/api/studio/projects/${id}/outputs/${encodeURIComponent(stageKey)}`, {
    method: "PUT",
    headers: jsonHeaders,
    body: JSON.stringify({ content }),
  }).then(r => readJson<{ ok: boolean }>(r));

export type { StudioSettings };

export const fetchStudioSettings = (id: string) =>
  apiFetch(`/api/studio/projects/${id}/settings`).then(r => readJson<{ settings: StudioSettings }>(r));

export const saveStudioSettings = (id: string, patch: Partial<StudioSettings>) =>
  apiFetch(`/api/studio/projects/${id}/settings`, {
    method: "PUT",
    headers: jsonHeaders,
    body: JSON.stringify(patch),
  }).then(r => readJson<{ ok: boolean; settings: StudioSettings }>(r));

export type { BoardShot };

export type BoardShotDraft = Omit<BoardShot, "id" | "projectId" | "episodeId" | "index" | "renderJobId" | "renderStatus" | "renderOutputs">;

export interface ShotRenderStatus {
  shotId: string;
  status: string;
  outputs: { url?: string; filename?: string }[];
  error?: string;
}

export const renderShot = (projectId: string, shotId: string, options?: { mode?: string; modelId?: string }) =>
  apiFetch(`/api/studio/projects/${projectId}/shots/${shotId}/render`, {
    method: "POST",
    headers: jsonHeaders,
    body: JSON.stringify(options ?? {}),
  }).then(r => readJson<{ job: { id: string; status: string }; shotId: string }>(r));

export const fetchShotRender = (projectId: string, shotId: string) =>
  apiFetch(`/api/studio/projects/${projectId}/shots/${shotId}/render`).then(r => readJson<ShotRenderStatus>(r));

export const renderAllShots = (projectId: string, options?: { mode?: string; modelId?: string; episodeId?: string }) =>
  apiFetch(`/api/studio/projects/${projectId}/render-all`, {
    method: "POST",
    headers: jsonHeaders,
    body: JSON.stringify(options ?? {}),
  }).then(r => readJson<{ submitted: { shotId: string; jobId?: string; error?: string }[]; skipped: number }>(r));

export type { StudioEpisode };

export type EpisodeDraft = { title: string; synopsis: string; content: string };

export const fetchStudioEpisodes = (projectId: string) =>
  apiFetch(`/api/studio/projects/${projectId}/episodes`).then(r => readJson<{ episodes: StudioEpisode[] }>(r));

export const splitStudioEpisodes = (projectId: string, text: string) =>
  apiFetch(`/api/studio/projects/${projectId}/episodes/split`, {
    method: "POST",
    headers: jsonHeaders,
    body: JSON.stringify({ text }),
  }).then(r => readJson<{ episodes: (EpisodeDraft & { index: number })[] }>(r));

export const saveStudioEpisodes = (projectId: string, episodes: EpisodeDraft[]) =>
  apiFetch(`/api/studio/projects/${projectId}/episodes`, {
    method: "PUT",
    headers: jsonHeaders,
    body: JSON.stringify({ episodes }),
  }).then(r => readJson<{ ok: boolean; episodes: StudioEpisode[] }>(r));

export const fetchStudioShots = (id: string, episodeId?: string) =>  apiFetch(`/api/studio/projects/${id}/shots${episodeId ? `?episodeId=${encodeURIComponent(episodeId)}` : ""}`).then(r =>
    readJson<{ shots: BoardShot[] }>(r),
  );

export const saveStudioShots = (id: string, shots: BoardShotDraft[], episodeId?: string) =>
  apiFetch(`/api/studio/projects/${id}/shots${episodeId ? `?episodeId=${encodeURIComponent(episodeId)}` : ""}`, {
    method: "PUT",
    headers: jsonHeaders,
    body: JSON.stringify({ shots, episodeId }),
  }).then(r => readJson<{ ok: boolean; shots: BoardShot[] }>(r));

export interface EpisodePipelineResult {
  ok: boolean;
  outputs: Record<string, string>;
  ranStages: { stage: string; label: string; skillId: string }[];
  failedStage?: string;
  failedLabel?: string;
  error?: string;
}

export const fetchEpisodeOutputs = (projectId: string, episodeId: string) =>
  apiFetch(`/api/studio/projects/${projectId}/episodes/${episodeId}/outputs`).then(r =>
    readJson<{ outputs: Record<string, string> }>(r),
  );

export const runEpisodePipeline = (projectId: string, episodeId: string, stages: string[]) =>
  apiFetch(`/api/studio/projects/${projectId}/episodes/${episodeId}/pipeline`, {
    method: "POST",
    headers: jsonHeaders,
    body: JSON.stringify({ stages }),
  }).then(r => readJson<EpisodePipelineResult>(r));

export const importBoardText = (projectId: string, episodeId: string, text: string) =>
  apiFetch(`/api/studio/projects/${projectId}/shots/import`, {
    method: "POST",
    headers: jsonHeaders,
    body: JSON.stringify({ episodeId, text }),
  }).then(r => readJson<{ ok: boolean; imported: number; shots: BoardShot[] }>(r));

export interface StudioAudioTrack {
  id: string;
  projectId: string;
  kind: "bgm" | "sfx";
  name: string;
  fileName: string;
  mime: string;
  bytes: number;
  gainDb: number;
  startSec: number;
  loop: boolean;
  fadeIn: number;
  fadeOut: number;
  createdAt: number;
  url: string;
}

export const fetchStudioAudio = (projectId: string) =>
  apiFetch(`/api/studio/projects/${projectId}/audio`).then(r => readJson<{ tracks: StudioAudioTrack[] }>(r));

export const uploadStudioAudio = (
  projectId: string,
  body: { kind: "bgm" | "sfx"; name: string; dataBase64: string; mime: string; loop?: boolean; gainDb?: number },
) =>
  apiFetch(`/api/studio/projects/${projectId}/audio`, {
    method: "POST",
    headers: jsonHeaders,
    body: JSON.stringify(body),
  }).then(r => readJson<{ track: StudioAudioTrack; bytes: number }>(r));

export const updateStudioAudio = (
  projectId: string,
  audioId: string,
  patch: Partial<Pick<StudioAudioTrack, "gainDb" | "startSec" | "loop" | "fadeIn" | "fadeOut" | "name" | "kind">>,
) =>
  apiFetch(`/api/studio/projects/${projectId}/audio/${audioId}`, {
    method: "PATCH",
    headers: jsonHeaders,
    body: JSON.stringify(patch),
  }).then(r => readJson<{ track: StudioAudioTrack }>(r));

export const deleteStudioAudio = (projectId: string, audioId: string) =>
  apiFetch(`/api/studio/projects/${projectId}/audio/${audioId}`, { method: "DELETE" }).then(r => readJson<{ ok: boolean }>(r));

export type { CutClip };

export interface CutPlan {
  episodeId: string;
  total: number;
  ready: number;
  missing: number;
  seconds: number;
  clips: CutClip[];
  existing: string;
  ffmpeg: string;
}

export interface CutResult {
  ok: boolean;
  file: string;
  url: string;
  clips: number;
  bytes: number;
  seconds: number;
  width: number;
  height: number;
  fps: number;
  voiced?: number;
  mixedTracks?: number;
  warnings?: string[];
}

export const fetchCutPlan = (projectId: string, episodeId?: string) =>
  apiFetch(`/api/studio/projects/${projectId}/cut${episodeId ? `?episodeId=${encodeURIComponent(episodeId)}` : ""}`).then(r =>
    readJson<CutPlan>(r),
  );

export const renderCut = (
  projectId: string,
  episodeId?: string,
  size?: { width: number; height: number; fps: number },
  withAudio = true,
) =>
  apiFetch(`/api/studio/projects/${projectId}/cut`, {
    method: "POST",
    headers: jsonHeaders,
    body: JSON.stringify({ episodeId: episodeId ?? "", withAudio, ...(size ?? {}) }),
  }).then(r => readJson<CutResult>(r));

/* ---------- 调度台：分角色任务（SQLite 持久化 + 服务端执行器） ---------- */

export type { TaskRole };
export type { TaskStatus };

export type { StudioTask };

export interface TaskBoard {
  tasks: StudioTask[];
  counts: Record<string, Record<string, number>>;
  roles: Record<string, string>;
  kinds: { kind: string; role: TaskRole; label: string }[];
}

export interface TaskDraft {
  kind: string;
  title?: string;
  episodeId?: string;
  payload?: Record<string, unknown>;
  priority?: number;
  /** 本批次里的下标，服务端换成真实任务 id。 */
  dependsOn?: number[];
  maxAttempts?: number;
}

export const fetchStudioTasks = (projectId: string) =>
  apiFetch(`/api/studio/projects/${projectId}/tasks`).then(r => readJson<TaskBoard>(r));

export const createStudioTasks = (projectId: string, tasks: TaskDraft[]) =>
  apiFetch(`/api/studio/projects/${projectId}/tasks/batch`, {
    method: "POST",
    headers: jsonHeaders,
    body: JSON.stringify({ tasks }),
  }).then(r => readJson<{ tasks: StudioTask[] }>(r));

export const patchStudioTask = (taskId: string, patch: { status?: "queued" | "canceled"; priority?: number; title?: string }) =>
  apiFetch(`/api/studio/tasks/${taskId}`, {
    method: "PATCH",
    headers: jsonHeaders,
    body: JSON.stringify(patch),
  }).then(r => readJson<{ task: StudioTask }>(r));

export const retryStudioTask = (taskId: string) =>
  apiFetch(`/api/studio/tasks/${taskId}/retry`, { method: "POST", headers: jsonHeaders, body: "{}" }).then(r =>
    readJson<{ task: StudioTask }>(r),
  );

export const deleteStudioTask = (taskId: string) =>
  apiFetch(`/api/studio/tasks/${taskId}`, { method: "DELETE" }).then(r => readJson<{ ok: boolean }>(r));

/** 显存守护：ComfyUI 常驻模型会把 12G 卡吃满，空闲时自动卸载。 */
export type { VramStatus };

// 显存状态每 30 秒跟着任务列表刷一次，纯展示；降优先级避免占住连接影响生成请求。
export const fetchVram = () => apiFetch("/api/comfy/vram", { priority: "low" }).then(r => readJson<VramStatus>(r));

export const releaseVram = () =>
  apiFetch("/api/comfy/free", { method: "POST", headers: jsonHeaders, body: "{}" }).then(r =>
    readJson<{ ok: boolean; freedMb: number; status: VramStatus }>(r),
  );

export const saveVramPrefs = (patch: { enabled?: boolean; idleMinutes?: number }) =>
  apiFetch("/api/comfy/vram", { method: "PATCH", headers: jsonHeaders, body: JSON.stringify(patch) }).then(r =>
    readJson<VramStatus>(r),
  );

