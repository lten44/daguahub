import fs from "node:fs";
import { createReadStream, createWriteStream } from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { randomUUID } from "node:crypto";
import { HUB_MODELS, type HubModel } from "../modelHubCatalog.js";
import type { DownloadStatus, DownloadItem, StartDownloadInput } from "@daguahub/core";

function safeJoin(base: string, relative: string): string {
  const target = path.resolve(base, relative);
  const root = path.resolve(base);
  if (!(target === root || target.startsWith(root + path.sep))) throw new Error("目标路径越界");
  return target;
}

/**
 * 从响应头里取期望的 SHA-256。
 * HuggingFace 对 LFS 文件返回 `X-Linked-ETag: "sha256:<64 hex>"`，
 * 普通静态服务器可能给裸 ETag，两种都认；不是 64 位十六进制就当没有。
 */
export function sha256FromHeaders(headers: Headers): string | null {
  const raw = headers.get("x-linked-etag") ?? headers.get("etag");
  if (!raw) return null;
  const cleaned = raw.replace(/^W\//i, "").replace(/^"|"$/g, "").trim();
  const match = /^(?:sha256:)?([0-9a-f]{64})$/i.exec(cleaned);
  return match ? match[1].toLowerCase() : null;
}

/** `bytes 100-999/1000` → { start: 100, end: 999, total: 1000 }；解析不出返回 null。 */
export function parseContentRange(value: string | null): { start: number; end: number; total: number | null } | null {
  if (!value) return null;
  const match = /^bytes\s+(\d+)-(\d+)\/(\d+|\*)$/i.exec(value.trim());
  if (!match) return null;
  const total = match[3] === "*" ? null : Number(match[3]);
  return { start: Number(match[1]), end: Number(match[2]), total };
}

/** 下载中的临时文件：<目标>.part，续传就是从这个文件接着写。 */
export function partPathOf(targetPath: string): string {
  return `${targetPath}.part`;
}

/**
 * 模型该落到哪个绝对路径（vendor/file）。下载队列与「已安装」判定必须用同一个算法，
 * 否则会出现「显示已装、其实又下了一遍」。
 */
export function modelTargetPath(modelId: string, base: string): string {
  const model = HUB_MODELS.find(item => item.id === modelId);
  if (!model) throw new Error(`未知模型：${modelId}`);
  const fileInRepo = model.fileInRepo ?? path.basename(model.relativePath);
  return safeJoin(path.resolve(base), path.join(model.vendor || "hub", fileInRepo));
}

export interface DownloadDeps {
  fetch: typeof fetch;
  now: () => number;
}

/**
 * 下载队列：同一时间只跑一个（保护带宽与磁盘），支持取消、重试、**断点续传**与 **SHA-256 校验**。
 *
 * 断点续传：内容先落到 `<目标>.part`，取消或失败时**保留**这个文件；
 * 下次重试发 `Range: bytes=<已有>-`，服务端回 206 就接着写，回 200（不支持分段）就从零重下，
 * 两种情况都不会把文件写坏成「重复拼接」。
 *
 * 校验：边下边算 SHA-256，完成时与服务端 ETag 比对；
 * 不符就判失败并删掉 .part（留着只会让下次续传继续错），没有参照值则标记 `verified: null`（未校验）。
 *
 * 只写到 modelsDir 之下；不删用户已有的完整模型文件。
 */
export function createDownloadManager(modelsDir: string, deps: Partial<DownloadDeps> = {}) {
  const items = new Map<string, DownloadItem>();
  const controllers = new Map<string, AbortController>();
  const fetchImpl = deps.fetch ?? fetch;
  const now = deps.now ?? (() => Date.now());
  let running = false;

  function list(): DownloadItem[] {
    return [...items.values()].sort((a, b) => b.startedAt - a.startedAt);
  }

  function get(id: string): DownloadItem | undefined {
    return items.get(id);
  }

  function enqueue(input: StartDownloadInput): DownloadItem {
    const model = HUB_MODELS.find(item => item.id === input.modelId);
    if (!model) throw new Error(`未知模型：${input.modelId}`);
    const fileInRepo = model.fileInRepo ?? path.basename(model.relativePath);
    const url = input.url?.trim() || `https://huggingface.co/${model.repo}/resolve/main/${fileInRepo}`;
    const base = input.targetDir ? path.resolve(input.targetDir) : modelsDir;
    const targetPath = modelTargetPath(model.id, base);
    const item: DownloadItem = {
      id: randomUUID().slice(0, 8),
      modelId: model.id,
      name: model.name,
      url,
      targetPath,
      status: "queued",
      receivedBytes: 0,
      totalBytes: null,
      resumedFrom: 0,
      startedAt: now(),
    };
    items.set(item.id, item);
    void pump();
    return item;
  }

  function cancel(id: string): DownloadItem | undefined {
    const item = items.get(id);
    if (!item) return undefined;
    if (item.status === "queued") {
      item.status = "canceled";
      item.finishedAt = now();
    } else if (item.status === "running") {
      controllers.get(id)?.abort();
    }
    return item;
  }

  /** 重试：有 .part 就续传，没有就从头下。 */
  function retry(id: string): DownloadItem | undefined {
    const item = items.get(id);
    if (!item || item.status === "running" || item.status === "queued") return item;
    item.status = "queued";
    item.receivedBytes = 0;
    item.totalBytes = null;
    item.error = undefined;
    item.finishedAt = undefined;
    item.verified = undefined;
    item.sha256 = undefined;
    void pump();
    return item;
  }

  async function sizeOf(file: string): Promise<number> {
    try {
      const stat = await fs.promises.stat(file);
      return stat.isFile() ? stat.size : 0;
    } catch {
      return 0;
    }
  }

  function hashFile(file: string, hash: ReturnType<typeof createHash>): Promise<void> {
    return new Promise((resolve, reject) => {
      const stream = createReadStream(file);
      stream.on("data", chunk => hash.update(chunk as Buffer));
      stream.on("end", () => resolve());
      stream.on("error", reject);
    });
  }

  async function runOne(item: DownloadItem, controller: AbortController): Promise<void> {
    const partPath = partPathOf(item.targetPath);
    await fs.promises.mkdir(path.dirname(item.targetPath), { recursive: true });
    const existing = await sizeOf(partPath);
    const headers: Record<string, string> = {};
    if (existing > 0) headers.Range = `bytes=${existing}-`;
    const response = await fetchImpl(item.url, { signal: controller.signal, redirect: "follow", headers });

    const hash = createHash("sha256");
    let append = false;
    if (existing > 0 && response.status === 206) {
      const range = parseContentRange(response.headers.get("content-range"));
      append = true;
      item.resumedFrom = existing;
      item.receivedBytes = existing;
      item.totalBytes = range?.total ?? null;
      await hashFile(partPath, hash);
    } else if (!response.ok || !response.body) {
      throw new Error(`HTTP ${response.status}`);
    } else {
      // 200：服务端不认分段（或本来是首次下载），从头写。
      item.resumedFrom = 0;
      item.receivedBytes = 0;
      const length = response.headers.get("content-length");
      item.totalBytes = length ? Number(length) : null;
    }

    if (!response.body) throw new Error(`HTTP ${response.status}`);
    item.expectedSha256 = sha256FromHeaders(response.headers) ?? undefined;
    if (item.totalBytes === null && item.resumedFrom > 0) item.totalBytes = null;

    const source = Readable.fromWeb(response.body as unknown as Parameters<typeof Readable.fromWeb>[0]);
    source.on("data", (chunk: Buffer) => {
      hash.update(chunk);
      item.receivedBytes += chunk.length;
    });
    await pipeline(source, createWriteStream(partPath, { flags: append ? "a" : "w" }));

    const digest = hash.digest("hex");
    item.sha256 = digest;
    if (item.expectedSha256) {
      item.verified = digest === item.expectedSha256;
      if (!item.verified) {
        await fs.promises.rm(partPath, { force: true });
        throw new Error(`SHA-256 校验不符：期望 ${item.expectedSha256.slice(0, 12)}…，实际 ${digest.slice(0, 12)}…；已删除残片，重试会重新下载`);
      }
    } else {
      item.verified = null;
    }
    await fs.promises.rename(partPath, item.targetPath);
    item.status = "done";
    item.finishedAt = now();
  }

  async function pump(): Promise<void> {
    if (running) return;
    const next = [...items.values()].find(item => item.status === "queued");
    if (!next) return;
    running = true;
    const controller = new AbortController();
    controllers.set(next.id, controller);
    next.status = "running";
    try {
      await runOne(next, controller);
    } catch (err) {
      const aborted = controller.signal.aborted;
      next.status = aborted ? "canceled" : "failed";
      next.error = aborted ? undefined : err instanceof Error ? err.message : String(err);
      next.finishedAt = now();
      // 取消是「等会儿接着下」，失败也留着残片让 retry 能续传；只有校验不符那条路径会主动删残片。
    } finally {
      controllers.delete(next.id);
      running = false;
      void pump();
    }
  }

  return { list, get, enqueue, cancel, retry };
}

export type DownloadManager = ReturnType<typeof createDownloadManager>;
export type { HubModel };
