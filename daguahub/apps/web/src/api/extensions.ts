import type { Membership, GpuPreset, ProviderKind, PublicProvider, ProviderTemplate, VendorPreset } from "@daguahub/core";
import { apiFetch } from "../apiTransport";

async function json<T>(response: Response): Promise<T> {
  if (!response.ok) {
    const text = await response.text().catch(() => "");
    let message = text;
    try {
      const parsed = JSON.parse(text) as { error?: string; message?: string };
      message = parsed.error ?? parsed.message ?? text;
    } catch {
      /* keep raw text */
    }
    throw new Error(message || `请求失败（HTTP ${response.status}）`);
  }
  return response.json() as Promise<T>;
}

function postJson(url: string, body: unknown, method = "POST"): Promise<Response> {
  return apiFetch(url, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

export type { ProviderKind };

export type { ProviderTemplate };

export type { PublicProvider };

export interface ProviderInput {
  name: string;
  kind: ProviderKind;
  baseUrl: string;
  apiKey?: string;
  model: string;
  enabled: boolean;
}

export type { VendorPreset };

export const fetchProviders = () =>
  apiFetch("/api/providers").then(r => json<{ providers: PublicProvider[]; templates: ProviderTemplate[]; vendors: VendorPreset[] }>(r));

export const createProvider = (body: ProviderInput) => postJson("/api/providers", body).then(r => json<{ provider: PublicProvider }>(r));

export const updateProvider = (id: string, body: ProviderInput) =>
  postJson(`/api/providers/${id}`, body, "PUT").then(r => json<{ provider: PublicProvider }>(r));

export const deleteProvider = (id: string) => apiFetch(`/api/providers/${id}`, { method: "DELETE" }).then(r => json<{ ok: boolean }>(r));

export const testProvider = (id: string) =>
  apiFetch(`/api/providers/${id}/test`, { method: "POST" }).then(r => json<{ ok: boolean; status: number | null; message: string }>(r));

/** 拉取供应商的模型列表（可用表单里的草稿地址与密钥，不必先保存）。 */
export const discoverModels = (body: { providerId?: string; baseUrl?: string; apiKey?: string; kind?: ProviderKind }) =>
  postJson("/api/providers/discover", body).then(r => json<{ models: string[]; count: number; source: string }>(r));

export interface ProviderPing {
  ok: boolean;
  model: string;
  ms: number;
  status?: number;
  message: string;
  detail?: string;
  sample?: string;
}

/** 用该提供商当前的模型真发一次 1 token 对话，确认这个模型确实能用。 */
export const pingProvider = (id: string) =>
  apiFetch(`/api/providers/${id}/ping`, { method: "POST" }).then(r => json<ProviderPing>(r));

export interface GenerationBackend {
  kind: string;
  connectedToProvider: boolean;
  providerId: string | null;
  providerName: string | null;
  baseUrl: string;
  note: string;
}

export const fetchGenerationBackend = () => apiFetch("/api/generation/backend").then(r => json<GenerationBackend>(r));

export const activateProvider = (id: string) =>
  apiFetch(`/api/providers/${id}/activate`, { method: "POST" }).then(r =>
    json<{ ok: boolean; backend: { kind: string; providerId: string; providerName: string; baseUrl: string } }>(r),
  );

export interface SkillItem {
  id: string;
  label: string;
  isDefault: boolean;
  source: "builtin" | "pack";
}

export interface SkillStage {
  key: string;
  label: string;
  defaultSkill: string;
  skills: SkillItem[];
}

export interface SkillsResponse {
  stages: SkillStage[];
  extraSkills: { id: string; stage?: string; stageLabel?: string; label: string; source: "pack" }[];
  packs: { name: string; count: number; error?: string }[];
  total: number;
}

export const fetchSkills = () => apiFetch("/api/skills").then(r => json<SkillsResponse>(r));

export const fetchSkillBody = (id: string) =>
  apiFetch(`/api/skills/${encodeURIComponent(id)}`).then(r =>
    json<{ id: string; stage?: string; label?: string; source: string; prompt: string }>(r),
  );

export interface CloudStatus {
  connected: boolean;
  tokenMasked: string;
  baseUrl: string;
  balance: number | null;
  note: string;
}

export type { GpuPreset };

export const fetchCloudStatus = () => apiFetch("/api/cloud/status").then(r => json<CloudStatus>(r));

export const saveCloudConfig = (body: { token?: string; baseUrl?: string }) =>
  postJson("/api/cloud/config", body).then(r => json<CloudStatus>(r));

export const fetchGpus = () => apiFetch("/api/cloud/gpus").then(r => json<{ presets: GpuPreset[]; connected: boolean }>(r));

export const rentGpu = (body: { presetId: string; hours: number }) =>
  postJson("/api/cloud/rent", body).then(r => json<{ ok: boolean; message: string; estimatedCost?: number }>(r));

export type { Membership };

export interface AccountSnapshot {
  membership: Membership;
  limits: { bypassed: boolean; freeLimits: { customFolders: number; prompts: number; tags: number }; note: string };
}

export interface UsageSnapshot {
  unlimited: boolean;
  usage: { providers: number; enabledProviders: number; skillPacks: number; promptPackages: number };
  note: string;
}

export const fetchAccount = () => apiFetch("/api/account").then(r => json<AccountSnapshot>(r));

export const activateByLicence = (body: { licenceNo: string; passCode: string }) =>
  postJson("/api/account/activate", body).then(r => json<{ ok: boolean; message: string } & AccountSnapshot>(r));

export const activateByOrder = (body: { orderNo: string }) =>
  postJson("/api/account/activate-order", body).then(r => json<{ ok: boolean; message: string } & AccountSnapshot>(r));

export const fetchUsage = () => apiFetch("/api/usage").then(r => json<UsageSnapshot>(r));

  export interface PackInfo { name: string; count: number; error?: string }

  export const fetchSkillPacks = () =>
    apiFetch("/api/skills/packs").then(r => json<PackInfo[]>(r));

  export const importSkillPack = (name: string, dataBase64: string) =>
    apiFetch("/api/skills/packs/import", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, dataBase64 }),
    }).then(r => json<{ ok: boolean; name: string; count: number; packs: PackInfo[] }>(r));

  export const deleteSkillPack = (name: string) =>
    apiFetch(`/api/skills/packs/${encodeURIComponent(name)}`, { method: "DELETE" }).then(r =>
      json<{ ok: boolean; packs: PackInfo[] }>(r),
    );