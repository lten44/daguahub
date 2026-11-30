import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { DEV_HUB_PORT, hubPort } from "./runtimeIdentity.js";

// 端口不能写死：换过端口的实例会把自己存的绝对地址判成外链而丢掉引用（GitHub issue #1 同类问题）。
function isLocalAbsoluteUrl(value: string): boolean {
  if (!/^https?:\/\/(127\.0\.0\.1|localhost):\d+\//i.test(value)) return false;
  try {
    const url = new URL(value);
    const port = Number(url.port || (url.protocol === "https:" ? 443 : 80));
    return port === hubPort() || port === DEV_HUB_PORT;
  } catch {
    return false;
  }
}

export function assetKey(source: "generate" | "upload", relative: string): string {
  const normalized = path.posix.normalize(relative.replace(/\\/g, "/"));
  return `${source}:${process.platform === "win32" ? normalized.toLowerCase() : normalized}`;
}
function urlKey(value: string): string | undefined {
  const location = urlLocation(value);
  return location ? assetKey(location.source, location.relativePath) : undefined;
}
/** Resolve a persisted media URL to its store and relative path, keeping the original case for filesystem access. */
export function urlLocation(value: string): { source: "generate" | "upload"; relativePath: string } | undefined {
  if (!value.startsWith("/api/") && !isLocalAbsoluteUrl(value)) return;
  let url: URL;
  try { url = new URL(value, "http://127.0.0.1"); } catch { return; }
  if (url.pathname === "/api/preview" && url.searchParams.get("type") === "output") {
    const name = url.searchParams.get("filename");
    if (name) return { source: "generate", relativePath: path.posix.join(url.searchParams.get("subfolder") || "", name) };
  }
  if (url.pathname.startsWith("/api/assets/")) {
    try { return { source: "upload", relativePath: decodeURIComponent(url.pathname.slice("/api/assets/".length)) }; } catch { return; }
  }
}
export function buildAssetReferenceIndex(db: DatabaseSync): Map<string, { id: string; name: string }[]> {
  const index = new Map<string, Map<string, string>>();
  const tables = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(raw => z.object({ name: z.string() }).parse(raw).name));
  const sources = [
    ["canvas_state", "SELECT id, name, nodes_json AS state FROM canvas_state", "画布"],
    ["storyboard_projects", "SELECT id, title AS name, document_json AS state FROM storyboard_projects", "导演项目"],
    ["director_runs", "SELECT id, project_id AS name, state FROM director_runs", "制作版本"],
    ["director_media", "SELECT id, run_id AS name, state FROM director_media", "声音/成片"],
  ];
  for (const [table, query, label] of sources) {
    if (!tables.has(table)) continue;
    for (const raw of db.prepare(query).all()) {
      const row = z.object({ id: z.string(), name: z.string(), state: z.string() }).parse(raw);
      // Invalid persisted references must block deletion, rather than falsely declaring an asset unused.
      const state: unknown = JSON.parse(row.state);
      const visit = (value: unknown): void => {
        if (typeof value === "string") {
          const key = urlKey(value); if (!key) return;
          const bucket = index.get(key) ?? new Map<string, string>(); bucket.set(`${table}:${row.id}`, `${label} · ${row.name}`); index.set(key, bucket);
        } else if (Array.isArray(value)) value.forEach(visit);
        else if (value && typeof value === "object") Object.values(value).forEach(visit);
      };
      visit(state);
    }
  }
  return new Map([...index].map(([key, bucket]) => [key, [...bucket].map(([id, name]) => ({ id, name }))]));
}
