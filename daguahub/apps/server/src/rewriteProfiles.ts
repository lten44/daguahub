import type { RewriteProfile } from "@daguahub/core";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** 文本模型配置档案：data/rewrite-settings.json 里存多套 API，activeId 决定当前生效。
 *  index.ts（readRewriteSettings）与 extensions/scenarios.ts（视频翻译注入 LLM）共用此模块。 */

export type { RewriteProfile };

export interface RewriteProfileFile {
  activeId?: string;
  profiles?: RewriteProfile[];
}

function newProfileId(): string {
  return "tm_" + Math.random().toString(36).slice(2, 10);
}

export function readProfileFile(filePath: string): Required<Pick<RewriteProfileFile, "profiles">> & RewriteProfileFile {
  let raw: RewriteProfileFile & { apiKey?: string; baseUrl?: string; model?: string; proxy?: string };
  try {
    raw = JSON.parse(readFileSync(filePath, "utf8")) as typeof raw;
  } catch {
    raw = {};
  }
  if (!Array.isArray(raw.profiles)) {
    // 旧版单份配置迁移成第一个档案（顶层字段可能有值也可能为空）。
    raw.profiles = [
      {
        id: newProfileId(),
        name: raw.baseUrl && raw.baseUrl.includes("deepseek.com") ? "DeepSeek" : "默认配置",
        baseUrl: raw.baseUrl,
        model: raw.model,
        apiKey: raw.apiKey,
        proxy: raw.proxy,
      },
    ];
    raw.activeId = raw.profiles[0].id;
  } else if (raw.profiles.length === 0) {
    // 显式空数组也兜一条空档案，保证 activeProfile 永远有返回值。
    raw.profiles = [{ id: newProfileId(), name: "默认配置" }];
    raw.activeId = raw.profiles[0].id;
  }
  return raw as Required<Pick<RewriteProfileFile, "profiles">> & RewriteProfileFile;
}

export function writeProfileFile(filePath: string, next: Required<Pick<RewriteProfileFile, "profiles">> & RewriteProfileFile): void {
  writeFileSync(filePath, JSON.stringify({ activeId: next.activeId, profiles: next.profiles }, null, 2), "utf8");
}

export function activeProfile(file: Required<Pick<RewriteProfileFile, "profiles">> & RewriteProfileFile): RewriteProfile {
  return file.profiles.find((p) => p.id === file.activeId) ?? file.profiles[0];
}

export function newId(): string {
  return newProfileId();
}

export function publicProfile(p: RewriteProfile): {
  id: string; name: string; baseUrl: string; model: string; proxy: string; hasKey: boolean;
} {
  return {
    id: p.id,
    name: p.name,
    baseUrl: p.baseUrl ?? "",
    model: p.model ?? "",
    proxy: p.proxy ?? "",
    hasKey: Boolean(p.apiKey),
  };
}
