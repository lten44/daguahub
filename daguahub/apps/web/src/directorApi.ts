import type { AudioCue, DirectorConfig, DirectorRun, DirectorMediaJob, ReferenceTarget } from "@daguahub/core";
import { directorImageRevision, directorVideoPromptRevision } from "@daguahub/core";
import { apiFetch } from "./apiTransport";
import type { Storyboard } from "./api";

async function request<T>(url: string, body?: unknown): Promise<T> {
  const response = await apiFetch(url, body === undefined ? { cache: "no-store" } : {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  if (!response.ok) {
    const error: unknown = await response.json().catch(() => null);
    throw new Error(error && typeof error === "object" && "error" in error && typeof error.error === "string" ? error.error : `请求未完成（${response.status}）。`);
  }
  return response.json() as Promise<T>;
}
export const directorApi = {
  readiness: async () => {
    const health = await request<{ directorRevision?: number; directorVideoRevision?: number }>("/api/health");
    return health.directorRevision === directorImageRevision && health.directorVideoRevision === directorVideoPromptRevision;
  },
  voices: () => request<{ voices: { id: string; name: string; language: string; gender: string }[]; indexTts?: { available: boolean; port: number; python: string; dir: string } }>("/api/director/voices"),
  h3Models: () => request<{ models: { name: string; sizeGB: number; fit: string; family: string }[]; default: string; defaultReference: string }>("/api/models/h3"),
  script: (text: string, mode: "local" | "json" | "ai", title: string) => request<Storyboard>("/api/storyboard/script", { text, mode, title }),
  novel: (novel: string, title: string, style: string, secondsPerShot = 6) =>
    request<Storyboard>("/api/storyboard/novel", { novel, title, style, secondsPerShot }),
  referencePlan: (board: Storyboard) => request<Storyboard>("/api/director/reference-plan", board),
  syncShots: (board: Storyboard, shots: number[]) => request<Storyboard>("/api/director/sync-shots", { board, shots }),
  runs: (projectId: string) => request<{ runs: DirectorRun[] }>(`/api/director/runs?projectId=${encodeURIComponent(projectId)}`),
  start: (projectId: string, version: number, shots: number[], config: DirectorConfig, purpose: "references" | "images" | "film" = "film", sourceRunId?: string, options?: { referenceTargets?: ReferenceTarget[]; sourceRunIds?: string[] }) => request<DirectorRun>("/api/director/runs", { projectId, version, shots, config, purpose, sourceRunId, ...options }),
  action: (id: string, action: "resume" | "pause" | "cancel" | "retry") => request<DirectorRun>(`/api/director/runs/${id}/${action}`, {}),
  redo: (id: string, shot: number) => request<DirectorRun>(`/api/director/runs/${id}/redo`, { shot }),
  review: (id: string, shot: number, approved: boolean) => request<DirectorRun>(`/api/director/runs/${id}/review`, { shot, approved }),
  media: (runId: string) => request<{ jobs: DirectorMediaJob[] }>(`/api/director/media?runId=${encodeURIComponent(runId)}`),
  audio: (id: string, cues: AudioCue[], voices: Record<string, string>, scriptDialogue = true) => request<DirectorMediaJob>(`/api/director/runs/${id}/audio`, { cues, voices, scriptDialogue }),
  reviewAudio: (id: string, approved: boolean) => request<DirectorMediaJob>(`/api/director/media/${id}/review`, { approved }),
  export: (id: string, audioId: string) => request<DirectorMediaJob>(`/api/director/runs/${id}/export`, { audioId }),
  exportNative: (id: string) => request<DirectorMediaJob>(`/api/director/runs/${id}/export-native`, {}),
  enhance: (id: string) => request<DirectorMediaJob>(`/api/director/media/${id}/enhance`, {}),
  enhancementAction: (id: string, action: "resume" | "retry" | "cancel") => request<DirectorMediaJob>(`/api/director/media/${id}/enhancement/${action}`, {}),
  sfx: (preset: "ding" | "tap" | "whoosh") => request<{ url: string }>("/api/director/sfx", { preset }),
};
export const defaultDirector: DirectorConfig = { width: 480, height: 864, fps: 24, seed: 1127,
  imageWorkflow: "qwen-standard", videoWorkflow: "h3-pika", style: "", cast: [], sceneImages: [],
  continuity: "references", audioMode: "silent", musicPrompt: "", cues: [], scenes: [] };
