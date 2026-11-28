import { apiFetch } from "./apiTransport";
export interface ProjectDeletePreview {
  id: string; title: string; version: number; runs: number; files: number; bytes: number;
  shared: { name: string; usedBy: string[] }[]; missing: number; unavailable: number; blocked: boolean; reason?: string; token: string;
}
export interface TrashedProject { id: string; projectId: string; title: string; deletedAt: number; files: number; bytes: number }
async function call<T>(url: string, method = "GET", body?: unknown): Promise<T> {
  const response = await apiFetch(url, { method, cache: "no-store", ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }) });
  if (!response.ok) { const result: { error?: string } = await response.json(); throw new Error(result.error || "项目操作失败，请稍后重试。"); }
  return response.json() as Promise<T>;
}
export const directorProjectApi = {
  preview: (id: string) => call<ProjectDeletePreview>(`/api/director/projects/${encodeURIComponent(id)}/delete-preview`),
  remove: (preview: ProjectDeletePreview) => call<{ ok: true; files: number; shared: number }>(`/api/director/projects/${encodeURIComponent(preview.id)}`, "DELETE", { token: preview.token }),
  trash: () => call<{ items: TrashedProject[] }>("/api/director/project-trash"),
  restore: (id: string) => call<{ ok: true; projectId: string }>(`/api/director/project-trash/${encodeURIComponent(id)}/restore`, "POST", {}),
};
