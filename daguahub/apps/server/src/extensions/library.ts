import type { TrashEntry } from "@daguahub/core";
import type { FastifyInstance } from "fastify";
import type { DatabaseSync } from "node:sqlite";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { copyFile, readFile, readdir, rename, rm, stat, unlink } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { assetKey, buildAssetReferenceIndex } from "../assetReferences.js";
import { removeAssetLibraryLinks, syncAssetLibrary } from "../assetLibrary.js";

/**
 * 素材库（library）域：列表 / 直发文件 / 回收站 / 删除 / 打开资源管理器窗口。
 * 路由前缀与返回值保持原样（/api/library*、/api/assets/open-library），这里只做搬家。
 */

export interface LibraryOptions {
  /** library/generated：生成物根 */
  outputDir: string;
  /** library/assets：上传根 */
  assetsDir: string;
  /** library/trash：回收站批次根 */
  trashDir: string;
  /** data/library：给用户看的硬链接镜像目录（≠ 库根） */
  mirrorDir: string;
}

const LIBRARY_EXTS = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
  ".gif",
  ".mp4",
  ".webm",
  ".mov",
  ".mkv",
  ".mp3",
  ".wav",
  ".flac",
  ".ogg",
  ".m4a",
]);

interface LibraryFileEntry {
  fullPath: string;
  relativePath: string;
  mtimeMs: number;
  size: number;
}

export type { TrashEntry };

const LIBRARY_MIME: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".mov": "video/quicktime",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".m4a": "audio/mp4",
  ".ogg": "audio/ogg",
  ".flac": "audio/flac",
};

function libraryKindForName(name: string): "image" | "video" | "audio" {
  const ext = path.extname(name).toLowerCase();
  if ([".mp4", ".webm", ".mov", ".mkv"].includes(ext)) return "video";
  if ([".mp3", ".wav", ".flac", ".ogg", ".m4a"].includes(ext)) return "audio";
  return "image";
}

export function registerLibrary(
  app: FastifyInstance,
  db: DatabaseSync,
  options: LibraryOptions,
): void {
  const outputDir = options.outputDir;
  const uploadsDir = options.assetsDir;
  const trashDir = options.trashDir;
  const mirrorDir = options.mirrorDir;

  async function listLibraryFiles(
    root: string,
    current = root,
  ): Promise<LibraryFileEntry[]> {
    const entries = await readdir(current, { withFileTypes: true }).catch(() => []);
    const files: LibraryFileEntry[] = [];
    for (const entry of entries) {
      const fullPath = path.join(current, entry.name);
      if (entry.isDirectory()) {
        files.push(...(await listLibraryFiles(root, fullPath)));
        continue;
      }
      if (!entry.isFile() || !LIBRARY_EXTS.has(path.extname(entry.name).toLowerCase())) continue;
      try {
        const info = await stat(fullPath);
        files.push({
          fullPath,
          relativePath: path.relative(root, fullPath).split(path.sep).join("/"),
          mtimeMs: info.mtimeMs,
          size: info.size,
        });
      } catch {
        // ignore files that disappear while scanning
      }
    }
    return files;
  }

  function resolveLibraryTarget(
    source: "generate" | "upload",
    relativePath: string,
  ): { root: string; target: string } | null {
    const root = source === "generate" ? outputDir : uploadsDir;
    const rootResolved = path.resolve(root);
    const target = path.resolve(rootResolved, relativePath);
    if (
      target !== rootResolved &&
      !target.startsWith(`${rootResolved}${path.sep}`)
    ) {
      return null;
    }
    return { root: rootResolved, target };
  }

  async function moveFile(from: string, to: string): Promise<void> {
    mkdirSync(path.dirname(to), { recursive: true });
    try {
      await rename(from, to);
    } catch {
      await copyFile(from, to);
      await unlink(from);
    }
  }

  function readTrashEntries(): TrashEntry[] {
    const entries: TrashEntry[] = [];
    if (!existsSync(trashDir)) return entries;
    for (const batch of readdirSync(trashDir, { withFileTypes: true })) {
      if (!batch.isDirectory()) continue;
      const manifest = path.join(trashDir, batch.name, "manifest.json");
      if (!existsSync(manifest)) continue;
      try {
        const parsed = JSON.parse(readFileSync(manifest, "utf8")) as TrashEntry[];
        for (const item of parsed) {
          if (existsSync(path.join(trashDir, batch.name, item.trashName))) {
            entries.push(item);
          }
        }
      } catch {
        // Ignore a partially written batch.
      }
    }
    return entries.sort((a, b) => b.deletedAt - a.deletedAt);
  }

  app.get("/api/library", async () => {
    const [outputFiles, uploadFiles] = await Promise.all([
      listLibraryFiles(outputDir),
      listLibraryFiles(uploadsDir),
    ]);
    const references = buildAssetReferenceIndex(db);
    const items = [
      ...outputFiles.map((file) => {
        const normalized = file.relativePath;
        const slash = normalized.lastIndexOf("/");
        const filename = slash >= 0 ? normalized.slice(slash + 1) : normalized;
        const subfolder = slash >= 0 ? normalized.slice(0, slash) : "";
        const query = new URLSearchParams({
          filename,
          subfolder,
          type: "output",
        });
        return {
          id: `output:${normalized}`,
          name: filename,
          relativePath: normalized,
          // 生成物就在 library/generated 里，直接由本服务发，ComfyUI 没起也能预览。
          url: `/api/library/file?source=generate&path=${encodeURIComponent(normalized)}`,
          kind: libraryKindForName(filename),
          source: "generate" as const,
          mtimeMs: file.mtimeMs,
          size: file.size,
          referencedBy: references.get(assetKey("generate", normalized)) ?? [],
        };
      }),
      ...uploadFiles.map((file) => ({
        id: `upload:${file.relativePath}`,
        name: file.relativePath,
        relativePath: file.relativePath,
        url: `/api/assets/${encodeURIComponent(file.relativePath)}`,
        kind: libraryKindForName(file.relativePath),
        source: "upload" as const,
        mtimeMs: file.mtimeMs,
        size: file.size,
        referencedBy: references.get(assetKey("upload", file.relativePath)) ?? [],
      })),
    ].sort((a, b) => b.mtimeMs - a.mtimeMs);
    return {
      items: items.slice(0, 1000),
      total: items.length,
      totalBytes: items.reduce((sum, item) => sum + item.size, 0),
      generatedAt: Date.now(),
      outputRoot: outputDir,
      trash: readTrashEntries().length,
    };
  });

  // 库里的文件直接读盘发送：library/generated 与 library/assets 都是本机路径，
  // 不必再绕 ComfyUI 的 /view（ComfyUI 没启动时也能看缩略图和回放）。
  app.get<{ Querystring: { source?: string; path?: string } }>(
    "/api/library/file",
    async (request, reply) => {
      const source = request.query.source === "upload" ? "upload" : "generate";
      const relativePath = String(request.query.path ?? "")
        .replace(/\\/g, "/")
        .replace(/^\/+/, "");
      if (!relativePath) return reply.code(400).send({ error: "path is required" });
      const resolved = resolveLibraryTarget(source, relativePath);
      if (!resolved) return reply.code(400).send({ error: "invalid library path" });
      try {
        const data = await readFile(resolved.target);
        const ext = path.extname(resolved.target).toLowerCase();
        return reply
          .type(LIBRARY_MIME[ext] ?? "application/octet-stream")
          .header("cache-control", "private, max-age=60")
          .send(data);
      } catch {
        return reply.code(404).send({ error: "file not found" });
      }
    },
  );

  app.post("/api/assets/open-library", async () => {
    const [outputFiles, uploadFiles] = await Promise.all([
      listLibraryFiles(outputDir),
      listLibraryFiles(uploadsDir),
    ]);
    const all = [
      ...outputFiles.map((file) => ({ ...file, source: "generate" as const })),
      ...uploadFiles.map((file) => ({ ...file, source: "upload" as const })),
    ];
    const mirror = await syncAssetLibrary(mirrorDir, all.map(file => ({ ...file, sourcePath:
        file.source === "generate"
          ? path.join(outputDir, file.relativePath)
          : path.join(uploadsDir, file.relativePath) })));
    if (mirror.failures.length) app.log.warn({ failures: mirror.failures }, "Some library hard links could not be prepared");
    // The Hub runs in a hidden background process, so it cannot reliably open
    // an Explorer window itself. Ask the interactive desktop helper instead.
    let opened = false;
    let foreground = false;
    try {
      const response = await fetch("http://127.0.0.1:8766/open", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Daguahub-Desktop": "1" },
        body: JSON.stringify({ path: mirrorDir }),
        signal: AbortSignal.timeout(15_000),
      });
      const result = z.object({ ok: z.boolean(), opened: z.boolean().optional(), verified: z.boolean().optional(), foreground: z.boolean().optional() }).parse(await response.json());
      opened = response.ok && result.ok && result.opened === true && result.verified === true;
      foreground = opened && result.foreground === true;
    } catch (error) {
      app.log.warn({ err: error }, "Desktop helper did not confirm the library window");
    }
    return {
      ok: true,
      path: mirrorDir,
      total: all.length,
      linked: mirror.linked,
      opened,
      foreground,
      failed: mirror.failures.length,
    };
  });

  interface LibraryDeleteItem {
    source?: string;
    path?: string;
  }

  app.post<{
    Body: { items?: LibraryDeleteItem[]; mode?: string; force?: boolean };
  }>("/api/library/delete", async (request, reply) => {
    const rawItems = Array.isArray(request.body?.items) ? request.body.items : [];
    if (!rawItems.length) {
      return reply.code(400).send({ error: "items are required" });
    }
    if (rawItems.length > 500) {
      return reply.code(400).send({ error: "一次最多删除 500 项" });
    }
    const mode = request.body?.mode === "permanent" ? "permanent" : "trash";
    const force = Boolean(request.body?.force);
    const references = buildAssetReferenceIndex(db);
    const stamp = new Date();
    const batchName = `${stamp.getFullYear()}${String(stamp.getMonth() + 1).padStart(2, "0")}${String(stamp.getDate()).padStart(2, "0")}-${String(stamp.getHours()).padStart(2, "0")}${String(stamp.getMinutes()).padStart(2, "0")}${String(stamp.getSeconds()).padStart(2, "0")}`;
    const batchDir = path.join(trashDir, batchName);
    const manifest: TrashEntry[] = [];
    const deleted: { id: string; name: string; bytes: number }[] = [];
    const skipped: { id: string; name: string; reason: string }[] = [];
    let bytesFreed = 0;

    for (const raw of rawItems) {
      const source = raw?.source;
      const relativePath = String(raw?.path ?? "")
        .replace(/\\/g, "/")
        .replace(/^\/+/, "");
      if ((source !== "generate" && source !== "upload") || !relativePath) {
        skipped.push({
          id: `${source}:${relativePath}`,
          name: relativePath || "未知文件",
          reason: "路径无效",
        });
        continue;
      }
      const libraryId =
        source === "generate" ? `output:${relativePath}` : `upload:${relativePath}`;
      const resolved = resolveLibraryTarget(source, relativePath);
      const name = path.basename(relativePath);
      if (!resolved) {
        skipped.push({ id: libraryId, name, reason: "路径越界" });
        continue;
      }
      let info;
      try {
        info = await stat(resolved.target);
      } catch {
        skipped.push({ id: libraryId, name, reason: "文件已不存在" });
        continue;
      }
      if (!info.isFile()) {
        skipped.push({ id: libraryId, name, reason: "不是文件" });
        continue;
      }
      const usedBy = references.get(assetKey(source, relativePath)) ?? [];
      if (usedBy.length && !force) {
        skipped.push({
          id: libraryId,
          name,
          reason: `仍被画布或导演项目引用：${usedBy.map((item) => item.name).join(" / ")}`,
        });
        continue;
      }
      try {
        await removeAssetLibraryLinks(mirrorDir, resolved.target);
        if (mode === "trash") {
          const trashName = `${source}-${relativePath.replace(/[\\/]/g, "__")}`;
          await moveFile(resolved.target, path.join(batchDir, trashName));
          manifest.push({
            id: libraryId,
            source,
            relativePath,
            trashName,
            bytes: info.size,
            deletedAt: Date.now(),
          });
        } else {
          await unlink(resolved.target);
        }
        deleted.push({ id: libraryId, name, bytes: info.size });
        bytesFreed += info.size;
      } catch (error) {
        skipped.push({
          id: libraryId,
          name,
          reason: String(error),
        });
      }
    }

    if (mode === "trash" && manifest.length) {
      mkdirSync(batchDir, { recursive: true });
      writeFileSync(
        path.join(batchDir, "manifest.json"),
        JSON.stringify(manifest, null, 2),
        "utf8",
      );
    }

    return {
      ok: true,
      mode,
      deleted,
      skipped,
      bytesFreed,
      trashCount: readTrashEntries().length,
    };
  });

  app.get("/api/library/trash", async () => ({
    items: readTrashEntries(),
    totalBytes: readTrashEntries().reduce((sum, item) => sum + item.bytes, 0),
  }));

  app.post<{ Body: { ids?: string[] } }>(
    "/api/library/trash/restore",
    async (request, reply) => {
      const ids = new Set(
        (Array.isArray(request.body?.ids) ? request.body.ids : []).map(String),
      );
      if (!ids.size) return reply.code(400).send({ error: "ids are required" });
      const restored: string[] = [];
      const failed: { id: string; reason: string }[] = [];
      if (!existsSync(trashDir)) return { ok: true, restored, failed };
      for (const batch of readdirSync(trashDir, { withFileTypes: true })) {
        if (!batch.isDirectory()) continue;
        const batchDir = path.join(trashDir, batch.name);
        const manifestPath = path.join(batchDir, "manifest.json");
        if (!existsSync(manifestPath)) continue;
        let entries: TrashEntry[] = [];
        try {
          entries = JSON.parse(readFileSync(manifestPath, "utf8")) as TrashEntry[];
        } catch {
          continue;
        }
        const keep: TrashEntry[] = [];
        for (const entry of entries) {
          if (!ids.has(entry.id)) {
            keep.push(entry);
            continue;
          }
          const resolved = resolveLibraryTarget(entry.source, entry.relativePath);
          if (!resolved) {
            failed.push({ id: entry.id, reason: "路径越界" });
            continue;
          }
          try {
            if (existsSync(resolved.target)) {
              failed.push({ id: entry.id, reason: "目标位置已存在同名文件" });
              keep.push(entry);
              continue;
            }
            await moveFile(
              path.join(batchDir, entry.trashName),
              resolved.target,
            );
            restored.push(entry.id);
          } catch (error) {
            failed.push({ id: entry.id, reason: String(error) });
            keep.push(entry);
          }
        }
        if (keep.length) {
          writeFileSync(manifestPath, JSON.stringify(keep, null, 2), "utf8");
        } else {
          await rm(batchDir, { recursive: true, force: true });
        }
      }
      return { ok: true, restored, failed };
    },
  );

  app.post("/api/library/trash/empty", async () => {
    await rm(trashDir, { recursive: true, force: true });
    mkdirSync(trashDir, { recursive: true });
    return { ok: true };
  });

  app.delete<{
    Body: { source?: "generate" | "upload"; path?: string };
  }>("/api/library", async (request, reply) => {
    const source = request.body?.source;
    const relativePath = String(request.body?.path ?? "")
      .replace(/\\/g, "/")
      .replace(/^\/+/, "");
    if ((source !== "generate" && source !== "upload") || !relativePath) {
      return reply.code(400).send({ error: "source and path are required" });
    }
    const resolved = resolveLibraryTarget(source, relativePath);
    if (!resolved) return reply.code(400).send({ error: "invalid library path" });
    const references = buildAssetReferenceIndex(db);
    const usedBy = references.get(assetKey(source, relativePath)) ?? [];
    if (usedBy.length) {
      return reply.code(409).send({
        error: `资产仍被画布或导演项目引用：${usedBy.map((item) => item.name).join(" / ")}。请先处理对应项目的引用。`,
        canvases: usedBy.map((item) => item.name),
      });
    }
    try {
      await removeAssetLibraryLinks(mirrorDir, resolved.target);
      await unlink(resolved.target);
      return { ok: true };
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === "ENOENT") {
        return reply.code(404).send({ error: "asset not found" });
      }
      return reply.code(500).send({ error: String(error) });
    }
  });
}
