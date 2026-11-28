import type {
  EditorBeats,
  EditorCapabilities,
  EditorDoc,
  EditorProjectRecord,
  EditorProjectSummary,
  EditorRenderJob,
  EditorWaveform,
} from "@daguahub/core";
import { apiFetch } from "../apiTransport";

async function json<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await apiFetch(url, init);
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(describeHttpError(res.status, text));
  }
  return (await res.json()) as T;
}

function send<T>(url: string, method: string, body?: unknown): Promise<T> {
  return json<T>(url, {
    method,
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

/* ── 剪辑台：工程 ── */

export function fetchEditorProjects(): Promise<{ projects: EditorProjectSummary[] }> {
  return json("/api/editor/projects");
}

export function createEditorProject(payload: { name?: string; doc?: EditorDoc } = {}): Promise<{ project: EditorProjectRecord }> {
  return send("/api/editor/projects", "POST", payload);
}

export function fetchEditorProject(id: string): Promise<{ project: EditorProjectRecord }> {
  return json(`/api/editor/projects/${encodeURIComponent(id)}`);
}

export function saveEditorProject(
  id: string,
  payload: { name?: string; doc?: EditorDoc; revision?: number },
): Promise<{ project: EditorProjectRecord }> {
  return send(`/api/editor/projects/${encodeURIComponent(id)}`, "PUT", payload);
}

export function deleteEditorProject(id: string): Promise<{ ok: boolean }> {
  return json(`/api/editor/projects/${encodeURIComponent(id)}`, { method: "DELETE" });
}

export function duplicateEditorProject(id: string): Promise<{ project: EditorProjectRecord }> {
  return send(`/api/editor/projects/${encodeURIComponent(id)}/duplicate`, "POST", {});
}

/* ── 剪辑台：能力 / 拍点 / 波形 / 渲染 ── */

export function fetchEditorCapabilities(): Promise<EditorCapabilities> {
  return json("/api/editor/capabilities");
}

export function fetchEditorBeats(file: string): Promise<EditorBeats> {
  return json(`/api/editor/beats?file=${encodeURIComponent(file)}`);
}

export function fetchEditorWaveform(file: string, points = 400): Promise<EditorWaveform> {
  return json(`/api/editor/waveform?file=${encodeURIComponent(file)}&points=${points}`);
}

export function submitEditorRender(payload: { projectId: string; clipIds?: string[] }): Promise<{ job: EditorRenderJob }> {
  return send("/api/editor/render", "POST", payload);
}

export function fetchEditorRender(jobId: string): Promise<{ job: EditorRenderJob }> {
  return json(`/api/editor/render/${encodeURIComponent(jobId)}`);
}

import type { PipelineGroup, PipelineStageView } from "@daguahub/core";
import { describeHttpError } from "./http-error";
export type { PipelineGroup, PipelineStageView };

export function fetchEditorStages(): Promise<{ groups: PipelineGroup[]; stages: PipelineStageView[] }> {
  return json("/api/editor/stages");
}

export interface StoryboardShotInput {
  title?: string;
  url?: string;
  durationSeconds?: number;
  note?: string;
}

export function importStoryboardToEditor(payload: { name?: string; shots: StoryboardShotInput[] }): Promise<{ project: { id: string; name: string }; importedClipCount: number }> {
  return send("/api/editor/import-storyboard", "POST", payload);
}

export function importCastReferences(cardIds: string[]): Promise<{ references: { cardId: string; name: string; slotKey: string; url: string }[] }> {
  return send("/api/editor/import-cast", "POST", { cardIds });
}
