// 云端 provider 配置的读写：`<dataDir>/cloud-providers.json`。
//
// 只存配置（baseUrl / key / 模型清单），不存任务与产物——那些在 jobs 与 library 里。
// key 是明文落本地盘：和 rewrite settings 里的 apiKey 一个级别，都是「本机自己的 key」，
// 不再额外加密（加密就要管密钥，反而多一个会丢的东西）。
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { type CloudProviderConfig, type CloudProviderTemplate, CLOUD_TEMPLATES } from "./types.js";

export interface CloudStore {
  providers: CloudProviderConfig[];
}

const EMPTY: CloudStore = { providers: [] };

export function cloudConfigPath(dataDir: string): string {
  return path.join(dataDir, "cloud-providers.json");
}

export function readCloudStore(filePath: string): CloudStore {
  if (!existsSync(filePath)) return { providers: [] };
  try {
    const raw = JSON.parse(readFileSync(filePath, "utf8")) as Partial<CloudStore>;
    const providers = Array.isArray(raw.providers) ? raw.providers : [];
    return {
      providers: providers
        .filter((item): item is CloudProviderConfig => Boolean(item) && typeof item.id === "string")
        .map((item) => ({
          id: item.id,
          name: typeof item.name === "string" && item.name ? item.name : item.id,
          baseUrl: typeof item.baseUrl === "string" ? item.baseUrl : "",
          apiKey: typeof item.apiKey === "string" ? item.apiKey : "",
          enabled: item.enabled !== false,
          models: Array.isArray(item.models) ? item.models : [],
        })),
    };
  } catch {
    // 配置坏了当空处理：宁可让用户重填，也不要启动即崩。
    return { ...EMPTY, providers: [] };
  }
}

export function writeCloudStore(filePath: string, store: CloudStore): void {
  mkdirSync(path.dirname(filePath), { recursive: true });
  writeFileSync(filePath, JSON.stringify(store, null, 2) + "\n", "utf8");
}

/** 对外展示用：key 只回「有没有」，不回明文（设置页够用，日志也不漏）。 */
export function publicProvider(provider: CloudProviderConfig) {
  return {
    id: provider.id,
    name: provider.name,
    baseUrl: provider.baseUrl,
    enabled: provider.enabled,
    hasKey: Boolean(provider.apiKey && provider.apiKey.trim()),
    models: provider.models,
  };
}

export function templateList(): CloudProviderTemplate[] {
  return CLOUD_TEMPLATES;
}

/** 按 id 找模板，用于「一键添加 OpenAI」这类操作。 */
export function findTemplate(id: string): CloudProviderTemplate | undefined {
  return CLOUD_TEMPLATES.find((item) => item.id === id);
}

/** 由模板生成一份可保存的配置（未填 key）。 */
export function providerFromTemplate(template: CloudProviderTemplate): CloudProviderConfig {
  return {
    id: template.id,
    name: template.name,
    baseUrl: template.baseUrl,
    apiKey: "",
    enabled: true,
    models: template.models.map((model) => ({ ...model })),
  };
}
