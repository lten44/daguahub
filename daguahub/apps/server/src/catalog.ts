import type { FastifyInstance } from "fastify";
import { createHash } from "node:crypto";
import { createReadStream, existsSync } from "node:fs";
import { copyFile, link, readFile, readdir, stat } from "node:fs/promises";
import path from "node:path";

export type CatalogKind = "audio" | "image" | "video" | "text";

export interface CatalogEntry {
  category: string;
  relativePath: string;
  name: string;
  folder: string;
  kind: CatalogKind;
  ext: string;
  size: number;
  mtimeMs: number;
  url: string;
}

interface CatalogCategory {
  id: string;
  name: string;
  dir: string;
  hint: string;
}

const CATEGORIES: CatalogCategory[] = [
  { id: "voices", name: "人物音色", dir: "声音库", hint: "1504 段参考音色，可试听、可作角色音色参考" },
  { id: "characters", name: "角色库", dir: "角色库", hint: "漫剧人物三视图与生图提示词" },
  { id: "scenes", name: "场景库", dir: "场景库", hint: "现代/古装短剧场景图" },
  { id: "motion", name: "动作库", dir: "动作库", hint: "跳舞与动作参考视频" },
];

/**
 * 把「分类 id + 相对路径」解析成资源中心里的绝对路径（供音色/参考图复用与引用读取）。
 * 分类 id 与磁盘目录名不同（scenes → 场景库），所以两侧都必须走这张表。
 */
export function resolveCatalogPath(catalogDir: string, categoryId: string, relativePath: string): string | null {
  const category = CATEGORIES.find(item => item.id === categoryId);
  if (!category) return null;
  const root = path.resolve(catalogDir, category.dir);
  const file = path.resolve(root, relativePath);
  if (!file.startsWith(root + path.sep)) return null;
  return file;
}

const IMAGE_EXT = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp"]);const AUDIO_EXT = new Set([".wav", ".mp3", ".flac", ".m4a", ".ogg", ".aac"]);
const VIDEO_EXT = new Set([".mp4", ".mov", ".webm", ".mkv"]);
const TEXT_EXT = new Set([".txt", ".md", ".json", ".csv"]);

function kindOf(ext: string): CatalogKind | null {
  if (IMAGE_EXT.has(ext)) return "image";
  if (AUDIO_EXT.has(ext)) return "audio";
  if (VIDEO_EXT.has(ext)) return "video";
  if (TEXT_EXT.has(ext)) return "text";
  return null;
}

function mimeOf(ext: string): string {
  switch (ext) {
    case ".png": return "image/png";
    case ".jpg":
    case ".jpeg": return "image/jpeg";
    case ".webp": return "image/webp";
    case ".gif": return "image/gif";
    case ".bmp": return "image/bmp";
    case ".wav": return "audio/wav";
    case ".mp3": return "audio/mpeg";
    case ".flac": return "audio/flac";
    case ".m4a": return "audio/mp4";
    case ".ogg": return "audio/ogg";
    case ".aac": return "audio/aac";
    case ".mp4": return "video/mp4";
    case ".mov": return "video/quicktime";
    case ".webm": return "video/webm";
    case ".mkv": return "video/x-matroska";
    case ".txt": return "text/plain; charset=utf-8";
    case ".md": return "text/markdown; charset=utf-8";
    case ".json": return "application/json; charset=utf-8";
    case ".csv": return "text/csv; charset=utf-8";
    default: return "application/octet-stream";
  }
}

interface ScanState {
  entries: CatalogEntry[];
  scannedAt: number;
}

async function scanCategory(catalogDir: string, category: CatalogCategory): Promise<CatalogEntry[]> {
  const root = path.join(catalogDir, category.dir);
  const result: CatalogEntry[] = [];
  async function walk(dir: string): Promise<void> {
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(full);
        continue;
      }
      if (!entry.isFile()) continue;
      const ext = path.extname(entry.name).toLowerCase();
      const kind = kindOf(ext);
      if (!kind) continue;
      let info;
      try { info = await stat(full); } catch { continue; }
      const relativePath = path.relative(root, full).split(path.sep).join("/");
      const slash = relativePath.lastIndexOf("/");
      const folder = slash >= 0 ? relativePath.slice(0, slash) : "";
      result.push({
        category: category.id,
        relativePath,
        name: slash >= 0 ? relativePath.slice(slash + 1) : relativePath,
        folder,
        kind,
        ext,
        size: info.size,
        mtimeMs: info.mtimeMs,
        url: `/api/catalog/file?category=${encodeURIComponent(category.id)}&path=${encodeURIComponent(relativePath)}`,
      });
    }
  }
  await walk(root);
  return result;
}

function normalizeQuery(value: unknown): string {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

export function registerCatalog(app: FastifyInstance, catalogDir: string, assetsDir?: string): void {
  const cache = new Map<string, ScanState>();
  const categoryMap = new Map(CATEGORIES.map(item => [item.id, item]));

  app.post<{ Body: { category?: string; path?: string } }>("/api/catalog/import", async (request, reply) => {
    if (!assetsDir) return reply.code(503).send({ error: "素材导入目录未配置" });
    const categoryId = typeof request.body?.category === "string" ? request.body.category : "";
    const category = categoryMap.get(categoryId);
    if (!category) return reply.code(400).send({ error: "未知素材分类" });
    const relativePath = typeof request.body?.path === "string" ? request.body.path : "";
    const root = path.resolve(catalogDir, category.dir);
    const source = path.resolve(root, relativePath);
    if (source !== root && !source.startsWith(`${root}${path.sep}`)) return reply.code(403).send({ error: "非法路径" });
    let info;
    try { info = await stat(source); } catch { return reply.code(404).send({ error: "素材不存在" }); }
    if (!info.isFile()) return reply.code(404).send({ error: "素材不存在" });
    const ext = path.extname(source).toLowerCase();
    const stem = path.basename(source, ext).replace(/[^\p{L}\p{N}._-]+/gu, "-").slice(0, 48) || "asset";
    const hash = createHash("sha1").update(`${categoryId}:${relativePath}`).digest("hex").slice(0, 10);
    const filename = `${categoryId}-${hash}-${stem}${ext}`;
    const target = path.join(assetsDir, filename);
    if (!existsSync(target)) {
      try { await link(source, target); }
      catch { await copyFile(source, target); }
    }
    return { url: `/api/assets/${encodeURIComponent(filename)}`, name: path.basename(source), filename };
  });

  async function entriesFor(categoryId: string, refresh = false): Promise<CatalogEntry[]> {
    const category = categoryMap.get(categoryId);
    if (!category) return [];
    if (!existsSync(path.join(catalogDir, category.dir))) return [];
    const existing = cache.get(categoryId);
    if (existing && !refresh) return existing.entries;
    const entries = await scanCategory(catalogDir, category);
    cache.set(categoryId, { entries, scannedAt: Date.now() });
    return entries;
  }

  async function countAndCover(category: CatalogEntry[]): Promise<{ count: number; cover: string | null }> {
    const visual = category.find(item => item.kind === "image" || item.kind === "video");
    return { count: category.length, cover: visual?.url ?? null };
  }

  app.get("/api/catalog/summary", async () => {
    const rows = await Promise.all(CATEGORIES.map(async category => {
      const entries = await entriesFor(category.id);
      const { count, cover } = await countAndCover(entries);
      return { ...category, count, cover, scannedAt: cache.get(category.id)?.scannedAt ?? 0 };
    }));
    return { categories: rows, total: rows.reduce((sum, item) => sum + item.count, 0) };
  });

  app.get<{ Querystring: { category?: string; q?: string; folder?: string; offset?: string; limit?: string; refresh?: string } }>("/api/catalog/items", async (request, reply) => {
    const categoryId = typeof request.query.category === "string" ? request.query.category : "";
    if (!categoryMap.has(categoryId)) return reply.code(400).send({ error: "未知素材分类" });
    const entries = await entriesFor(categoryId, request.query.refresh === "1");
    const q = normalizeQuery(request.query.q);
    const folder = typeof request.query.folder === "string" ? request.query.folder : "";
    const filtered = entries.filter(item => {
      if (folder && item.folder !== folder) return false;
      if (!q) return true;
      return item.relativePath.toLowerCase().includes(q);
    });
    filtered.sort((a, b) => a.relativePath.localeCompare(b.relativePath, "zh-CN"));
    const offset = Math.max(0, Number(request.query.offset ?? 0) || 0);
    const limit = Math.min(200, Math.max(1, Number(request.query.limit ?? 80) || 80));
    return {
      category: categoryId,
      total: filtered.length,
      offset,
      limit,
      items: filtered.slice(offset, offset + limit),
    };
  });

  app.get<{ Querystring: { category?: string; q?: string; limit?: string } }>("/api/catalog/folders", async (request, reply) => {
    const categoryId = typeof request.query.category === "string" ? request.query.category : "";
    if (!categoryMap.has(categoryId)) return reply.code(400).send({ error: "未知素材分类" });
    const entries = await entriesFor(categoryId);
    const q = normalizeQuery(request.query.q);
    const map = new Map<string, { folder: string; count: number; cover: string | null }>();
    for (const item of entries) {
      if (q && !item.relativePath.toLowerCase().includes(q)) continue;
      const current = map.get(item.folder) ?? { folder: item.folder, count: 0, cover: null };
      current.count += 1;
      if (!current.cover && (item.kind === "image" || item.kind === "video")) current.cover = item.url;
      map.set(item.folder, current);
    }
    const folders = [...map.values()].sort((a, b) => a.folder.localeCompare(b.folder, "zh-CN"));
    const limit = Math.min(300, Math.max(1, Number(request.query.limit ?? 120) || 120));
    return { category: categoryId, total: folders.length, folders: folders.slice(0, limit) };
  });

  app.get<{ Querystring: { category?: string; path?: string } }>("/api/catalog/file", async (request, reply) => {
    const categoryId = typeof request.query.category === "string" ? request.query.category : "";
    const category = categoryMap.get(categoryId);
    if (!category) return reply.code(400).send({ error: "未知素材分类" });
    const relativePath = typeof request.query.path === "string" ? request.query.path : "";
    const root = path.resolve(catalogDir, category.dir);
    const full = path.resolve(root, relativePath);
    if (full !== root && !full.startsWith(`${root}${path.sep}`)) return reply.code(403).send({ error: "非法路径" });
    let info;
    try { info = await stat(full); } catch { return reply.code(404).send({ error: "素材不存在" }); }
    if (!info.isFile()) return reply.code(404).send({ error: "素材不存在" });
    const ext = path.extname(full).toLowerCase();
    reply.header("Content-Length", String(info.size));
    reply.header("Cache-Control", "public, max-age=86400");
    return reply.type(mimeOf(ext)).send(createReadStream(full));
  });

  app.get<{ Querystring: { category?: string; path?: string } }>("/api/catalog/text", async (request, reply) => {
    const categoryId = typeof request.query.category === "string" ? request.query.category : "";
    const category = categoryMap.get(categoryId);
    if (!category) return reply.code(400).send({ error: "未知素材分类" });
    const relativePath = typeof request.query.path === "string" ? request.query.path : "";
    const root = path.resolve(catalogDir, category.dir);
    const full = path.resolve(root, relativePath);
    if (full !== root && !full.startsWith(`${root}${path.sep}`)) return reply.code(403).send({ error: "非法路径" });
    const ext = path.extname(full).toLowerCase();
    if (!TEXT_EXT.has(ext)) return reply.code(400).send({ error: "不是文本素材" });
    try {
      const text = await readFile(full, "utf8");
      return { category: categoryId, path: relativePath, text };
    } catch {
      return reply.code(404).send({ error: "素材不存在" });
    }
  });
}
