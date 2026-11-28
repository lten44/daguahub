/**
 * 资源中心的「点一下就装好」：把 modelCatalog 里的条目按 HF 仓库布局拼出直链，
 * 断点续传、HTTP → 镜像回退、进度可查。目标路径严格照 relativePath 落在模型根目录下，
 * 装完不用再手动搬文件、也不用去对目录层级 —— 这是用户提的「下载完自动配置」。
 *
 * 只用公开仓库：Comfy-Org / Pika-Labs 这些都不需要 token，所以不读也不存凭据。
 */
import { createWriteStream, existsSync, mkdirSync, renameSync, statSync, unlinkSync } from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { FastifyInstance } from "fastify";
import { RESOURCE_ITEMS, type ResourceItem } from "../modelCatalog.js";

export interface DownloaderOptions {
  /** ComfyUI 模型根目录（<数据根>/models/ComfyUI） */
  modelsRoot: string;
  /** 仓库内 resources/（工作流 JSON 之类） */
  resourcesRoot: string;
}

type JobStatus = "queued" | "downloading" | "done" | "error" | "canceled";

interface DownloadJob {
  id: string;
  name: string;
  target: string;
  urls: string[];
  route: string;
  status: JobStatus;
  received: number;
  total: number;
  speedBps: number;
  error?: string;
  startedAt: number;
  finishedAt?: number;
  controller?: AbortController;
}

const jobs = new Map<string, DownloadJob>();

/**
 * 额外可下载条目：模型中心（modelHub）的可选模型走同一个下载器、同一份进度面板，
 * 但它们不属于「工作流必需文件」，所以单独放一张表，不和 RESOURCE_ITEMS 混在一起。
 */
const extraItems: ResourceItem[] = [];

export function addDownloadItems(items: ResourceItem[]): void {
  for (const item of items) {
    if (RESOURCE_ITEMS.some((entry) => entry.id === item.id)) continue;
    if (extraItems.some((entry) => entry.id === item.id)) continue;
    extraItems.push(item);
  }
}

function findDownloadItem(id: string): ResourceItem | undefined {
  return RESOURCE_ITEMS.find((entry) => entry.id === id) ?? extraItems.find((entry) => entry.id === id);
}

/** HF 的仓库布局就是 ComfyUI 的目录层级，relativePath 直接能当文件路径用。 */
function resolveUrls(item: ResourceItem): string[] {
  const urls: string[] = [];
  if (item.installUrl) urls.push(item.installUrl);
  const repo = (item.source || "").trim();
  if (/^[\w.-]+\/[\w.-]+$/.test(repo)) {
    const file = (item.sourceFile ?? item.relativePath).split(path.sep).join("/");
    // 国内网络下 huggingface.co 经常握手超时，先走镜像再回官方；
    // 仓库、revision、文件完全一样，只是传输线路不同，落盘结果不受影响。
    urls.push(`https://hf-mirror.com/${repo}/resolve/main/${file}`);
    urls.push(`https://huggingface.co/${repo}/resolve/main/${file}`);
  }
  return [...new Set(urls)];
}

function publicJob(job: DownloadJob) {
  const { controller: _controller, ...rest } = job;
  return rest;
}

export function registerDownloads(app: FastifyInstance, options: DownloaderOptions): void {
  const baseOf = (item: ResourceItem) => (item.root === "models" ? options.modelsRoot : options.resourcesRoot);

  async function start(item: ResourceItem): Promise<DownloadJob> {
    const existing = jobs.get(item.id);
    if (existing && (existing.status === "downloading" || existing.status === "queued")) return existing;

    const target = path.resolve(baseOf(item), item.relativePath);
    const urls = resolveUrls(item);
    const job: DownloadJob = {
      id: item.id,
      name: item.name,
      target,
      urls,
      route: urls[0] ?? "",
      status: "queued",
      received: 0,
      total: item.size ?? 0,
      speedBps: 0,
      startedAt: Date.now(),
    };
    jobs.set(item.id, job);
    if (urls.length === 0) {
      job.status = "error";
      job.error = "这个条目没有可用的下载地址";
      return job;
    }

    mkdirSync(path.dirname(target), { recursive: true });
    const part = `${target}.part`;
    const controller = new AbortController();
    job.controller = controller;

    void (async () => {
      try {
        let lastError = "";
        for (const url of urls) {
          try {
            job.route = url;
            job.status = "downloading";
            await downloadOnce(url, part, job, controller.signal);
            const size = statSync(part).size;
            if (item.size && size !== item.size) {
              throw new Error(`大小对不上：应为 ${item.size} 字节，实际 ${size}`);
            }
            renameSync(part, target);
            job.status = "done";
            job.received = size;
            job.total = size;
            job.finishedAt = Date.now();
            app.log.info({ id: item.id, target }, "resource downloaded");
            return;
          } catch (error) {
            if (controller.signal.aborted) throw error;
            lastError = error instanceof Error ? error.message : String(error);
            app.log.warn({ id: item.id, url, error: lastError }, "download route failed");
          }
        }
        throw new Error(lastError || "所有下载线路都失败了");
      } catch (error) {
        const aborted = controller.signal.aborted;
        job.status = aborted ? "canceled" : "error";
        job.error = aborted ? "已取消" : error instanceof Error ? error.message : String(error);
        job.finishedAt = Date.now();
        if (!aborted) app.log.error({ id: item.id, error: job.error }, "resource download failed");
      }
    })();

    return job;
  }

  /** 单条线路：有 .part 就带 Range 续传，服务端不支持（200）时从头写。 */
  async function downloadOnce(url: string, part: string, job: DownloadJob, signal: AbortSignal) {
    let offset = 0;
    try {
      offset = statSync(part).size;
    } catch {
      offset = 0;
    }
    const headers: Record<string, string> = {};
    if (offset > 0) headers.Range = `bytes=${offset}-`;
    const res = await fetch(url, { headers, signal, redirect: "follow" });
    if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);

    let append = false;
    if (offset > 0 && res.status === 206) {
      const range = res.headers.get("content-range") ?? "";
      const start = Number(/bytes\s+(\d+)-/i.exec(range)?.[1] ?? -1);
      if (start !== offset) throw new Error("续传位置对不上，重来");
      append = true;
    }
    const length = Number(res.headers.get("content-length") ?? 0);
    const totalFromRange = Number(/\/\s*(\d+)$/.exec(res.headers.get("content-range") ?? "")?.[1] ?? 0);
    if (totalFromRange > 0) job.total = totalFromRange;
    else if (length > 0) job.total = length + (append ? offset : 0);

    job.received = append ? offset : 0;
    const startedAt = Date.now();
    const startedBytes = job.received;
    const timer = setInterval(() => {
      const seconds = (Date.now() - startedAt) / 1000;
      if (seconds > 0) job.speedBps = Math.round((job.received - startedBytes) / seconds);
    }, 500);

    try {
      const stream = Readable.fromWeb(res.body as import("stream/web").ReadableStream);
      stream.on("data", (chunk: Buffer) => {
        job.received += chunk.length;
      });
      await pipeline(stream, createWriteStream(part, { flags: append ? "a" : "w" }), { signal });
    } finally {
      clearInterval(timer);
      job.speedBps = 0;
    }
  }

  app.get("/api/downloads", async () => ({
    modelsRoot: options.modelsRoot,
    jobs: [...jobs.values()].map(publicJob),
  }));

  app.post<{ Body: { id?: string } }>("/api/downloads/start", async (request, reply) => {
    const id = String(request.body?.id ?? "");
    const item = findDownloadItem(id);
    if (!item) return reply.code(404).send({ error: "资源不存在" });
    if (existsSync(path.resolve(baseOf(item), item.relativePath))) {
      return { ok: true, job: { id, status: "done" as JobStatus, received: 0, total: 0, target: "" } };
    }
    const job = await start(item);
    return { ok: true, job: publicJob(job) };
  });

  app.post<{ Body: { id?: string } }>("/api/downloads/cancel", async (request, reply) => {
    const id = String(request.body?.id ?? "");
    const job = jobs.get(id);
    if (!job) return reply.code(404).send({ error: "没有这个下载任务" });
    job.controller?.abort();
    job.status = "canceled";
    return { ok: true };
  });

  /** 清掉半截文件：界面上的「重新下载」用。 */
  app.post<{ Body: { id?: string } }>("/api/downloads/reset", async (request, reply) => {
    const id = String(request.body?.id ?? "");
    const job = jobs.get(id);
    if (!job) return reply.code(404).send({ error: "没有这个下载任务" });
    if (job.status === "downloading") return reply.code(409).send({ error: "先取消再清" });
    try {
      unlinkSync(`${job.target}.part`);
    } catch {
      // 没有半截文件也无所谓
    }
    jobs.delete(id);
    return { ok: true };
  });
}
