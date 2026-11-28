import type { FastifyInstance } from "fastify";
import type { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { HUB_MODELS } from "../modelHubCatalog.js";
import type {
  ModelAdoptResult,
  ModelFileEntry,
  ModelFileStatus,
  ModelInventory,
  ModelRoot,
  ModelRootMode,
  ModelScanResult,
  ModelVerifyResult,
} from "@daguahub/core";
import { classifyFile, readSafetensorsHead, sha256Of, walkModelFiles } from "./scan.js";

export interface ModelRootsOptions {
  modelsDir: string;
  comfyAppDir: string;
}

interface RootRow {
  id: string;
  path: string;
  mode: string;
  scan_depth: number;
  file_count: number;
  created_at: number;
  updated_at: number;
}

interface IndexRow {
  path: string;
  root_id: string;
  file_name: string;
  size_bytes: number;
  sha256: string | null;
  arch: string;
  status: string;
  matched_model_id: string | null;
  note: string | null;
  last_seen: number;
}

function toRoot(row: RootRow): ModelRoot {
  return {
    id: row.id,
    path: row.path,
    mode: row.mode === "readwrite" ? "readwrite" : "read",
    scanDepth: row.scan_depth,
    fileCount: row.file_count,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function toEntry(row: IndexRow): ModelFileEntry {
  return {
    path: row.path,
    rootId: row.root_id,
    fileName: row.file_name,
    sizeBytes: row.size_bytes,
    sha256: row.sha256 ?? undefined,
    arch: row.arch,
    status: (row.status === "suspect" || row.status === "bad" ? row.status : "ok") as ModelFileStatus,
    matchedModelId: row.matched_model_id,
    note: row.note ?? undefined,
    lastSeen: row.last_seen,
  };
}

function normalizeDir(input: string): string {
  return path.resolve(input.trim()).replace(/[\\/]+$/, "");
}

/**
 * 模型库多路径：登记外部模型目录、只读扫描、按名字+大小对齐模型目录、采纳给 ComfyUI 用。
 * 硬约束：只读用户文件，删除登记绝不删文件；目录失效只标缺失。
 */
export function registerModelRoots(app: FastifyInstance, db: DatabaseSync, options: ModelRootsOptions): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS model_roots (
      id TEXT PRIMARY KEY,
      path TEXT NOT NULL UNIQUE,
      mode TEXT NOT NULL DEFAULT 'read',
      scan_depth INTEGER NOT NULL DEFAULT 3,
      file_count INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS model_index (
      path TEXT PRIMARY KEY,
      root_id TEXT NOT NULL,
      file_name TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      sha256 TEXT,
      arch TEXT NOT NULL,
      status TEXT NOT NULL,
      matched_model_id TEXT,
      note TEXT,
      last_seen INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_model_index_root ON model_index(root_id);
    CREATE INDEX IF NOT EXISTS idx_model_index_model ON model_index(matched_model_id);
    CREATE TABLE IF NOT EXISTS model_adoptions (
      model_id TEXT PRIMARY KEY,
      file_path TEXT NOT NULL,
      adopted_at INTEGER NOT NULL
    );
  `);

  // 自有模型目录默认登记一次，用户不必先手动添加。
  const now = Date.now();
  const existing = db.prepare("SELECT id FROM model_roots WHERE path = ?").get(options.modelsDir) as
    | { id: string }
    | undefined;
  if (!existing) {
    db.prepare(
      "INSERT INTO model_roots (id, path, mode, scan_depth, file_count, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    ).run(`root-${randomUUID().slice(0, 8)}`, options.modelsDir, "readwrite", 3, 0, now, now);
  }

  const listRoots = () => db.prepare("SELECT * FROM model_roots ORDER BY created_at ASC").all() as unknown as RootRow[];

  app.get("/api/model-hub/roots", async () => ({ items: listRoots().map(toRoot) }));

  app.post("/api/model-hub/roots", async (request, reply) => {
    const body = (request.body ?? {}) as { path?: string; mode?: string; scanDepth?: number };
    if (!body.path || typeof body.path !== "string" || !body.path.trim()) {
      reply.code(400);
      return { error: "path 必填" };
    }
    const abs = normalizeDir(body.path);
    const mode: ModelRootMode = body.mode === "readwrite" ? "readwrite" : "read";
    const depth = Math.min(Math.max(Math.round(body.scanDepth ?? 3), 1), 8);
    const stat = await fsp.stat(abs).catch(() => null);
    if (!stat || !stat.isDirectory()) {
      reply.code(400);
      return { error: "目录不存在或不可读" };
    }
    const dup = db.prepare("SELECT id FROM model_roots WHERE path = ?").get(abs) as { id: string } | undefined;
    if (dup) {
      reply.code(409);
      return { error: "该目录已登记", root: toRoot(listRoots().find((row) => row.id === dup.id) as RootRow) };
    }
    const id = `root-${randomUUID().slice(0, 8)}`;
    const stamp = Date.now();
    db.prepare(
      "INSERT INTO model_roots (id, path, mode, scan_depth, file_count, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    ).run(id, abs, mode, depth, 0, stamp, stamp);
    return { root: toRoot(listRoots().find((row) => row.id === id) as RootRow) };
  });

  app.delete("/api/model-hub/roots/:id", async (request, reply) => {
    const { id } = request.params as { id: string };
    const row = db.prepare("SELECT * FROM model_roots WHERE id = ?").get(id) as RootRow | undefined;
    if (!row) {
      reply.code(404);
      return { error: "登记不存在" };
    }
    db.prepare("DELETE FROM model_index WHERE root_id = ?").run(id);
    db.prepare("DELETE FROM model_roots WHERE id = ?").run(id);
    return { removed: id, note: "只移除登记，磁盘上的模型文件未被改动" };
  });

  app.post("/api/model-hub/scan", async (request, reply) => {
    const body = (request.body ?? {}) as { rootId?: string; deep?: boolean };
    const started = Date.now();
    const roots = body.rootId ? listRoots().filter((row) => row.id === body.rootId) : listRoots();
    if (body.rootId && roots.length === 0) {
      reply.code(404);
      return { error: "登记不存在" };
    }
    const byRoot: ModelScanResult["byRoot"] = [];
    let files = 0;
    let matched = 0;
    let truncated = false;

    for (const root of roots) {
      const walk = await walkModelFiles(root.path, { depth: root.scan_depth });
      if (walk.truncated) truncated = true;
      db.prepare("DELETE FROM model_index WHERE root_id = ?").run(root.id);
      const insert = db.prepare(
        "INSERT INTO model_index (path, root_id, file_name, size_bytes, sha256, arch, status, matched_model_id, note, last_seen) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      );
      for (const file of walk.files) {
        const safetensors = file.fileName.toLowerCase().endsWith(".safetensors");
        const head = safetensors ? await readSafetensorsHead(file.path) : null;
        const hasHead = safetensors ? head !== null : true;
        const verdict = classifyFile({
          fileName: file.fileName,
          sizeBytes: file.sizeBytes,
          models: HUB_MODELS,
          head,
          hasHead,
        });
        const digest = body.deep ? await sha256Of(file.path).catch(() => undefined) : undefined;
        insert.run(
          file.path,
          root.id,
          file.fileName,
          file.sizeBytes,
          digest ?? null,
          verdict.arch,
          verdict.status,
          verdict.matchedModelId,
          verdict.note ?? null,
          Date.now(),
        );
        files += 1;
        if (verdict.matchedModelId) matched += 1;
      }
      db.prepare("UPDATE model_roots SET file_count = ?, updated_at = ? WHERE id = ?").run(
        walk.files.length,
        Date.now(),
        root.id,
      );
      byRoot.push({ rootId: root.id, path: root.path, files: walk.files.length, skipped: walk.skipped });
    }

    return {
      scannedRoots: roots.length,
      files,
      matched,
      truncated,
      durationMs: Date.now() - started,
      byRoot,
    } satisfies ModelScanResult;
  });

  app.get("/api/model-hub/inventory", async () => {
    const rows = db
      .prepare("SELECT * FROM model_index ORDER BY size_bytes DESC")
      .all() as unknown as IndexRow[];
    const roots = listRoots();
    const missingRoots: ModelInventory["missingRoots"] = [];
    for (const root of roots) {
      const stat = await fsp.stat(root.path).catch(() => null);
      if (!stat || !stat.isDirectory()) missingRoots.push({ id: root.id, path: root.path });
    }
    const files = rows.map(toEntry);
    const totalBytes = files.reduce((sum, file) => sum + file.sizeBytes, 0);
    return { files, missingRoots, totalBytes } satisfies ModelInventory;
  });

  app.post("/api/model-hub/adopt", async (request, reply) => {
    const body = (request.body ?? {}) as { modelId?: string; filePath?: string };
    if (!body.modelId || !body.filePath) {
      reply.code(400);
      return { error: "modelId 与 filePath 必填" };
    }
    const model = HUB_MODELS.find((item) => item.id === body.modelId);
    if (!model) {
      reply.code(404);
      return { error: "模型目录里没有这个 id" };
    }
    const abs = path.resolve(body.filePath);
    const stat = await fsp.stat(abs).catch(() => null);
    if (!stat || !stat.isFile()) {
      reply.code(400);
      return { error: "文件不存在" };
    }
    const verdict = classifyFile({
      fileName: path.basename(abs),
      sizeBytes: stat.size,
      models: HUB_MODELS,
      hasHead: true,
    });
    const caution = verdict.status === "suspect" ? `${verdict.note ?? "大小与目录不符"}；已记录采纳，但生成前建议先校验` : "";

    db.prepare(
      "INSERT INTO model_adoptions (model_id, file_path, adopted_at) VALUES (?, ?, ?) ON CONFLICT(model_id) DO UPDATE SET file_path = excluded.file_path, adopted_at = excluded.adopted_at",
    ).run(model.id, abs, Date.now());

    const targetDir = path.dirname(abs);
    const snippet = [
      "daguahub_external:",
      `  base_path: "${targetDir.replace(/\\/g, "/")}"`,
      "  checkpoints: .",
      "  loras: .",
      "  vae: .",
      "",
    ].join("\n");
    const comfyDir = options.comfyAppDir;
    const comfyConfig = path.join(comfyDir, "extra_model_paths.yaml");
    const comfyPresent = fs.existsSync(comfyDir);
    if (comfyPresent && !fs.existsSync(comfyConfig)) {
      await fsp.writeFile(comfyConfig, `${snippet}`, "utf8");
      return {
        modelId: model.id,
        filePath: abs,
        mode: "adopted",
        note: ["已写入 ComfyUI 的 extra_model_paths.yaml，重启 ComfyUI 后生效", caution].filter(Boolean).join("；"),
      } satisfies ModelAdoptResult;
    }
    return {
      modelId: model.id,
      filePath: abs,
      mode: "manual",
      snippet,
      note: [
        comfyPresent
          ? "ComfyUI 已有 extra_model_paths.yaml，为避免覆盖你的配置，请自行追加下面这段"
          : "未检测到 ComfyUI 目录，已记录采纳关系，安装引擎后追加下面这段即可复用",
        caution,
      ]
        .filter(Boolean)
        .join("；"),
    } satisfies ModelAdoptResult;
  });

  app.post("/api/model-hub/verify", async (request, reply) => {
    const body = (request.body ?? {}) as { path?: string; deep?: boolean };
    if (!body.path) {
      reply.code(400);
      return { error: "path 必填" };
    }
    const abs = path.resolve(body.path);
    const stat = await fsp.stat(abs).catch(() => null);
    if (!stat || !stat.isFile()) {
      return {
        path: abs,
        exists: false,
        sizeBytes: 0,
        sizeMatchesCatalog: null,
        status: "bad",
        note: "文件不存在",
      } satisfies ModelVerifyResult;
    }
    const verdict = classifyFile({
      fileName: path.basename(abs),
      sizeBytes: stat.size,
      models: HUB_MODELS,
      hasHead: path.basename(abs).toLowerCase().endsWith(".safetensors")
        ? (await readSafetensorsHead(abs)) !== null
        : true,
    });
    const digest = body.deep ? await sha256Of(abs).catch(() => undefined) : undefined;
    return {
      path: abs,
      exists: true,
      sizeBytes: stat.size,
      sizeMatchesCatalog: verdict.matchedModelId ? verdict.status !== "suspect" : null,
      sha256: digest,
      status: verdict.status,
      note: verdict.note,
    } satisfies ModelVerifyResult;
  });
}
