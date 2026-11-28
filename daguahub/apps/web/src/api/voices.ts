import type { ExposedField, AudioServiceConfig } from "@daguahub/core";
import { apiFetch } from "../apiTransport";

export interface Character {
  id: string;
  name: string;
  note: string;
  /** 资源中心里的定妆参考图（相对路径），生成镜头时当参考图用。 */
  refPath: string;
  refCategory: string;
  refUrl: string;
  voiceCount: number;
  createdAt: number;
}

export interface Voice {
  id: string;
  characterId: string;
  name: string;
  kind: string;
  mime: string;
  designText: string;
  refText: string;
  source: string;
  createdAt: number;
  url: string;
}

export type { ExposedField };

export interface WorkflowNode {
  nodeId: string;
  classType: string;
  fields: string[];
}

export type { AudioServiceConfig };

export interface AudioServiceProbe {
  ok: boolean;
  provider: string;
  detail: string;
  target?: string;
}

async function json<T>(response: Response): Promise<T> {
  const data = (await response.json().catch(() => ({}))) as T & { error?: string };
  if (!response.ok) throw new Error(data?.error ?? `请求失败（${response.status}）`);
  return data;
}

function postJson<T>(url: string, body: unknown): Promise<Response> {
  return apiFetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

export const fetchCharacters = () => apiFetch("/api/characters").then(r => json<{ characters: Character[] }>(r));
export const createCharacter = (name: string, note = "") =>
  postJson("/api/characters", { name, note }).then(r => json<{ character: Character }>(r));
export const deleteCharacter = (id: string) =>
  apiFetch(`/api/characters/${id}`, { method: "DELETE" }).then(r => json<{ ok: boolean }>(r));

/** 改角色资料或指定资源中心里的定妆参考图（refPath 传空串表示清掉）。 */
export const updateCharacter = (id: string, patch: { name?: string; note?: string; refPath?: string; refCategory?: string }) =>
  apiFetch(`/api/characters/${id}`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(patch),
  }).then(r => json<{ character: Character }>(r));

/** 把资源中心「声音库」里的音频直接挂成这个角色的音色（复制一份进 voices 目录）。 */
export const attachVoiceFromCatalog = (body: {
  characterId: string;
  relativePath: string;
  category?: string;
  name?: string;
  refText?: string;
  designText?: string;
}) => postJson("/api/voices/from-catalog", body).then(r => json<{ voice: Voice; bytes: number }>(r));

export const fetchVoices = (characterId: string) =>
  apiFetch(`/api/characters/${characterId}/voices`).then(r => json<{ voices: Voice[] }>(r));

/** 全库音色（带 characterName）：语音合成页跨角色选参考用。 */
export const fetchAllVoices = () =>
  apiFetch("/api/voices").then(r => json<{ voices: Array<Voice & { characterName: string }> }>(r));

export const uploadVoice = (body: {
  characterId: string;
  name: string;
  dataBase64: string;
  mime: string;
  designText?: string;
  refText?: string;
}) => postJson("/api/voices/upload", body).then(r => json<{ voice: Voice; bytes: number }>(r));

export const deleteVoice = (id: string) =>
  apiFetch(`/api/voices/${id}`, { method: "DELETE" }).then(r => json<{ ok: boolean }>(r));

/** 用已启用的音频服务生成一条音色；给 refVoiceId 时走参考克隆。 */
export const generateVoice = (body: {
  characterId: string;
  text: string;
  name?: string;
  designText?: string;
  seed?: number;
  refVoiceId?: string;
}) =>
  postJson("/api/voices/generate", body).then(r =>
    json<{ voice: Voice; promptId: string; bytes: number; applied: string[] }>(r),
  );

/** 用某条音色把一句台词合出来（返回音频字节，供分镜板试听）。 */
export async function previewVoiceLine(voiceId: string, text: string): Promise<Blob> {
  const response = await postJson("/api/voices/preview-line", { voiceId, text });
  if (!response.ok) {
    const data = (await response.json().catch(() => ({}))) as { error?: string };
    throw new Error(data.error ?? `试听失败（${response.status}）`);
  }
  return response.blob();
}

export const fetchAudioService = () => apiFetch("/api/audio-service").then(r => json<AudioServiceConfig>(r));

export const parseAudioWorkflow = (workflowApi: unknown) =>
  postJson("/api/audio-service/parse", { workflowApi }).then(r => json<{ nodes: WorkflowNode[] }>(r));

export const saveAudioService = (body: {
  provider?: "breeze" | "comfyui";
  baseUrl?: string;
  workflowApi?: unknown;
  exposed?: ExposedField[];
  enabled: boolean;
}) =>
  apiFetch("/api/audio-service", {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  }).then(r => json<AudioServiceConfig>(r));

export const probeAudioService = () =>
  apiFetch("/api/audio-service/probe").then(r => json<AudioServiceProbe>(r));

export const clearAudioService = () =>
  apiFetch("/api/audio-service", { method: "DELETE" }).then(r => json<AudioServiceConfig>(r));

/** 读本地音频文件成 base64，供上传。 */
export function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error ?? new Error("读取文件失败"));
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.readAsDataURL(file);
  });
}
