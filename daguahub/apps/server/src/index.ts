import Fastify from "fastify";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import cors from "@fastify/cors";
import fastifyStatic from "@fastify/static";
import multipart from "@fastify/multipart";
import { z } from "zod";
import { execFile, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import os from "node:os";
import { createWriteStream, existsSync, mkdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { readFile, readdir, rename, stat, statfs, unlink, writeFile } from "node:fs/promises";
import {
  resolveDataLayout,
  resolveAudioModelsDir,
  resolveLibraryMirrorDir,
  resolveComfyDefaultOutputDir,
} from "./paths.js";
import { registerExtensions } from "./extensions/index.js";
import { recordJobLineage, relativePathFromUrl, writeSidecar } from "./assets/lineageRecord.js";
import { registerLibrary } from "./extensions/library.js";
import { isLocalAiBase, readRewriteSettings, registerRewrite } from "./extensions/rewrite.js";
import { registerDirector, registerDirectorMedia, registerDirectorPlanning, registerDirectorProjects, registerNovelScript, registerStoryboardProjects, registerStoryboardScript, registerStoryboardVideo, scriptInstructions, storyboardDocument, type DirectorJobs } from "./drama/index.js";
import { registerCanvas } from "./canvas.js";
import { registerCloud } from "./cloud/routes.js";
import { readCloudStore, cloudConfigPath } from "./cloud/store.js";
import { cloudModelKey } from "./cloud/types.js";
import { runCapture, runCurl } from "./exec.js";
import { registerDownloads, addDownloadItems } from "./extensions/downloader.js";
import { registerModelHub, hubDownloadItems } from "./extensions/modelHub.js";
import { DEFAULT_AUDIO_URL } from "./extensions/audioBackend.js";
import { pipeline } from "node:stream/promises";
import { Readable } from "node:stream";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { ComfyClient, ComfyError } from "@daguahub/comfy";
import {
  DEFAULT_SERVER,
  directorImageRevision,
  directorVideoPromptRevision,
  applyStoryboardPolicy,
  resolveH3VideoTiming,
  relayVsrX2,
  miniMaxImage,
  miniMaxImageIssue,
  type VideoEnhancementPlan,
  type H3VideoTiming,
  type GenerateImageRequest,
  h3ProfileIds,
  type GenerateMode,
  type JobOutput,
  type JobSnapshot,
} from "@daguahub/core";
import {
  getModel,
  getWorkflow,
  listModels,
  listWorkflows,
} from "@daguahub/models";
import {
  buildH3ReferenceVideo,
  buildMiniMaxImage,
  buildH3Video,
  buildRelayVSRVideo,
  buildMossEdit,
  buildMossT2I,
  buildKrea2T2I,
  buildQwenI2I,
  buildQwenInpaint,
  buildYuE2Music,
  buildQwenT2I,
} from "@daguahub/workflows";
import {
  listKnowledgeEntries,
  listKnowledgeTags,
  readKnowledge,
  searchKnowledge,
} from "./knowledge.js";
import { MemoryManager } from "./memory.js";
import { assertMiniMaxImageReady } from "./minimaxImage.js";
import { registerLocalApiAccess } from "./localAccess.js";
import { HUB_BOOT_ID, HUB_STARTED_AT, hubResolution } from "./runtimeIdentity.js";
import { registerSecurityHeaders } from "./securityHeaders.js";
import { JobStateStore, type JobRecord } from "./jobState.js";
import { checkVideoDeliveryTools, finalizeVideoOutput } from "./videoDelivery.js";
import { checkEnhancementModels, EnhancementInputError, finalizeEnhancement, prepareEnhancement } from "./videoEnhancement.js";
import { registerGenerationIntents, GenerationNotSubmitted } from "./generationIntents.js";
import { registerTaskQueue } from "./taskQueue.js";
import { registerCatalog, resolveCatalogPath } from "./catalog.js";
import { outputLabel } from "./outputNaming.js";
import { motionContext, motionLastFrame } from "./motionContext.js";
import { RESOURCE_GROUPS, RESOURCE_ITEMS } from "./modelCatalog.js";

const require = createRequire(import.meta.url);
const { DatabaseSync } = require("node:sqlite") as typeof import("node:sqlite");

// 端口只在这里解析一次；其它模块统一 import runtimeIdentity.js 取同一个值。
// 非法值会带上「实际值 + 来源」直接抛错，不再只给一句「只支持 8765 或 5173」。
const portResolution = hubResolution();
const serverPort = portResolution.port;
const app = Fastify({ logger: { level: process.env.LOG_LEVEL ?? "info" } });
const comfy = new ComfyClient(process.env.COMFY_URL);
const jobs = new Map<string, JobRecord>();
const jobPolls = new Map<string, NodeJS.Timeout>();
const completingJobs = new Map<string, Promise<void>>();
const enhancementReservations = new Set<string>();
const referenceCache = new Map<string, string>();
const memory = new MemoryManager(comfy, app.log);

const repoRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../..",
);
// 数据库和状态文件放 data/，所有「看得见的资产」统一放仓库根的 library/。
// 开源出去别人不用猜生成物在哪：library/generated 是出来的片子，library/assets 是资产库，
// library/catalog 是素材中心，library/trash 是回收站。
// 这些路径一个都不在这里拼——全部来自 paths.ts（与 Electron 共用的布局表）。
const layout = resolveDataLayout(repoRoot);
const dataDir = layout.data;
mkdirSync(dataDir, { recursive: true });
const libraryRoot = layout.library;
const assetsDir = layout.assets;
mkdirSync(assetsDir, { recursive: true });
const catalogDir = layout.catalog;
mkdirSync(catalogDir, { recursive: true });
const libraryTrashDir = layout.trash;
mkdirSync(libraryTrashDir, { recursive: true });
// 给系统文件管理器看的镜像视图（data 下的映像，不是库根本身）。
const libraryMirrorDir = resolveLibraryMirrorDir(repoRoot);
const storyboardDir = path.join(dataDir, "storyboard");
const referenceStoryboardDir = path.join(dataDir, "ref-cat-office");
mkdirSync(storyboardDir, { recursive: true });
const jobsStatePath = path.join(dataDir, "jobs-state.json");
const jobState = new JobStateStore(jobsStatePath);
const modelsRoot = layout.models;
const resourcesRoot = layout.resources;
const rewriteSettingsPath = path.join(dataDir, "rewrite-settings.json");

const comfyOutputDir = layout.generated;
mkdirSync(comfyOutputDir, { recursive: true });

const promptsDir = path.join(repoRoot, "packages", "prompts", "qwen-image-2.1");
const shortDramaDir = path.join(repoRoot, "packages", "prompts", "short-drama");
const db = new DatabaseSync(path.join(dataDir, "daguahub.db"));
db.exec(`
  CREATE TABLE IF NOT EXISTS canvas_state (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL DEFAULT '画布1',
    nodes_json TEXT NOT NULL,
    edges_json TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  )
`);
try {
  db.exec("ALTER TABLE canvas_state ADD COLUMN name TEXT NOT NULL DEFAULT '画布1'");
} catch {
  // Existing databases already have the column.
}

const allowedBrowserOrigins = registerLocalApiAccess(app);
registerSecurityHeaders(app, { enabled: process.env.DAGUAHUB_SECURITY_HEADERS !== "off" });
const recordGenerationIntent = registerGenerationIntents(app, db,
  key => { const job = [...jobs.values()].find(item => item.request.requestId === key); return job ? toSnapshot(job) : undefined; });
await app.register(cors, {
  origin: allowedBrowserOrigins,
  methods: ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  allowedHeaders: ["Content-Type", "X-Daguahub-Session", "Authorization"],
});
registerStoryboardProjects(app, db);
await app.register(multipart, {
  limits: { fileSize: 200 * 1024 * 1024, files: 1 },
});
await app.register(fastifyStatic, {
  root: assetsDir,
  prefix: "/api/assets/",
  decorateReply: false,
});
if (existsSync(referenceStoryboardDir)) {
  await app.register(fastifyStatic, {
    root: path.join(referenceStoryboardDir, "frames"),
    prefix: "/api/storyboard/ref-frames/",
    decorateReply: false,
  });
}
await app.register(fastifyStatic, {
  root: storyboardDir,
  prefix: "/api/storyboard/files/",
  decorateReply: false,
});

// GPT/MCP is an optional private add-on. The public build simply omits
// mcp-http.ts / mcp.ts and starts without MCP routes.
const mcpAddonDir = path.dirname(fileURLToPath(import.meta.url));
for (const name of ["mcp-http.js", "mcp-http.ts"]) {
  const candidate = path.join(mcpAddonDir, name);
  if (!existsSync(candidate)) continue;
  try {
    const addon = (await import(pathToFileURL(candidate).href)) as {
      registerMcp: (app: FastifyInstance, dataDir: string) => void;
    };
    addon.registerMcp(app, dataDir);
    app.log.info({ addon: candidate }, "GPT/MCP add-on loaded");
  } catch (error) {
    app.log.warn({ err: error, addon: candidate }, "GPT/MCP add-on failed to load");
  }
  break;
}

function toSnapshot(job: JobRecord): JobSnapshot {
  return {
    id: job.id,
    promptId: job.promptId,
    status: job.status,
    outputs: job.outputs,
    error: [job.error, jobState.warning].filter(Boolean).join("\n") || undefined,
    startedAt: job.startedAt,
    finishedAt: job.finishedAt,
    enhancement: job.enhancement,
  };
}

interface ComfyOutputFile {
  filename: string;
  subfolder?: string;
  type?: string;
  metadata?: {
    kind?: string;
    width?: number;
    height?: number;
    duration?: number;
    fps?: number;
  };
}

function collectOutputs(
  outputs:
    | Record<
      string,
      { images?: ComfyOutputFile[]; audio?: ComfyOutputFile[] }
    >
    | undefined,
): JobOutput[] {
  const result: JobOutput[] = [];
  for (const node of Object.values(outputs ?? {})) {
    for (const image of [...(node.images ?? []), ...(node.audio ?? [])]) {
      const q = new URLSearchParams({
        filename: image.filename,
        subfolder: image.subfolder ?? "",
        type: image.type ?? "output",
      });
      const isVideo =
        image.metadata?.kind === "video" ||
        /\.(mp4|webm|mov|mkv)$/i.test(image.filename);
      const isAudio =
        image.metadata?.kind === "audio" ||
        /\.(mp3|wav|flac|m4a|ogg)$/i.test(image.filename);
      result.push({
        filename: image.filename,
        subfolder: image.subfolder ?? "",
        type: image.type ?? "output",
        url: `/api/preview?${q.toString()}`,
        kind: isVideo ? "video" : isAudio ? "audio" : "image",
        width: image.metadata?.width,
        height: image.metadata?.height,
        duration: image.metadata?.duration,
      });
    }
  }
  return result;
}

function stopJobPoll(job: JobRecord): void {
  const timer = jobPolls.get(job.id);
  if (timer) clearInterval(timer);
  jobPolls.delete(job.id);
}

function finishJob(
  job: JobRecord,
  status: "succeeded" | "failed" | "canceled",
  outputs: JobOutput[] = [],
  error?: string,
): void {
  if (job.finishedAt) return;
  job.status = status;
  job.outputs = outputs;
  job.error = error;
  job.finishedAt = Date.now();
  stopJobPoll(job);
  memory.jobFinished();
  app.log.info(
    { jobId: job.id, status, outputs: outputs.length },
    "generation job finished",
  );
  if (status === "succeeded" && outputs.length > 0) recordJobProvenance(job);
  saveJobsState();
}

/**
 * 任务成功后落溯源：一个 job 节点 + 每个产物一个节点，再给产物写 .meta.json 边车。
 * 溯源属于「锦上添花」，写失败只告警，绝不把已经成功的任务改成失败。
 */
function recordJobProvenance(job: JobRecord): void {
  let keys: string[] = [];
  try {
    keys = recordJobLineage(db, { id: job.id, request: job.request, outputs: job.outputs });
  } catch (err) {
    app.log.warn({ err, jobId: job.id }, "lineage record failed");
    return;
  }
  if (keys.length === 0) return;
  const request = job.request as unknown as Record<string, unknown>;
  const summary = {
    jobId: job.id,
    prompt: job.request.prompt,
    modelId: typeof request.modelId === "string" ? request.modelId : undefined,
    mode: typeof request.mode === "string" ? request.mode : undefined,
    seed: typeof request.seed === "number" ? request.seed : undefined,
    at: job.finishedAt,
    status: "succeeded",
  };
  void (async () => {
    for (const output of job.outputs) {
      const relative = relativePathFromUrl(output.url ?? "");
      if (!relative) continue;
      const absolute = path.join(comfyOutputDir, relative);
      await writeSidecar(absolute, summary).catch((err: unknown) => {
        app.log.warn({ err, file: absolute }, "sidecar write failed");
      });
    }
  })();
}

/** ComfyUI 自己那条 output 目录：用户手动跑 run_nvidia_gpu.bat 时它就写这里。 */
const comfyDefaultOutputDir = resolveComfyDefaultOutputDir(repoRoot);

/**
 * 把生成物收进 library/generated。
 *
 * ComfyUI 用哪条启动命令决定了它把文件写在哪：走 start-daguahub-app.ps1 时已经有
 * --output-directory 直写 library；用户自己双击 run_nvidia_gpu.bat 时它会写回自己的 output。
 * 所以任务完成时统一兜一次：库里没有就从 ComfyUI /view 拉下来存进 library，
 * 再把 url 换成 /api/library/file，资产库与画布始终指向同一个位置。
 */
async function ingestOutput(output: JobOutput): Promise<JobOutput> {
  if (output.type !== "output" || !output.filename) return output;
  const subfolder = String(output.subfolder ?? "")
    .replace(/\\/g, "/")
    .replace(/^\/+|\/+$/g, "");
  const relative = subfolder ? `${subfolder}/${output.filename}` : output.filename;
  const localUrl = `/api/library/file?source=generate&path=${encodeURIComponent(relative)}`;
  const target = path.join(comfyOutputDir, relative);
  try {
    const already = existsSync(target) ? statSync(target).size : 0;
    if (already > 0) return { ...output, url: localUrl };
    const view = await comfy.fetchView(output.filename, subfolder, "output");
    mkdirSync(path.dirname(target), { recursive: true });
    await writeFile(target, Buffer.from(view.data));
    // 拉成功就把 ComfyUI 自己那份删掉，免得同一段成片在磁盘上存两份。
    const stray = path.join(comfyDefaultOutputDir, relative);
    if (path.resolve(stray) !== path.resolve(target) && existsSync(stray)) {
      await unlink(stray).catch(() => undefined);
    }
    return { ...output, url: localUrl };
  } catch (error) {
    app.log.warn({ err: error, filename: output.filename }, "output ingest into library failed");
    return output;
  }
}

async function completeSuccessfulJob(job: JobRecord, outputs: JobOutput[]): Promise<void> {
  const existing = completingJobs.get(job.id);
  if (existing) return existing;
  const completion = (async () => {
    // 先落盘到 library/generated，后面所有分支（增强、时长校验）都读本地路径。
    outputs = await Promise.all(outputs.map(ingestOutput));
    job.sourceOutputs = outputs.filter(output => output.type === "output");
    saveJobsState();
    if (job.enhancement) {
      job.status = "running";
      try {
        // LoadVideo also emits an input preview; only the saved derivative is a result.
        const videos = outputs.filter(output => output.kind === "video" && output.type === "output");
        if (videos.length !== 1) throw new Error("Expected exactly one enhanced video");
        const delivered = await finalizeEnhancement(videos[0], job.enhancement, job.promptId,
          { assets: assetsDir, output: comfyOutputDir });
        finishJob(job, "succeeded", [delivered]);
      } catch (error) {
        app.log.error({ err: error, jobId: job.id }, "enhanced video validation failed");
        finishJob(job, "failed", [], "增强结果的尺寸、帧数、声音或来源检查未通过，未发布增强版本；原片仍保留。请检查任务记录后重试。");
      }
      return;
    }
    if (!job.videoTiming) { finishJob(job, "succeeded", outputs); return; }
    job.status = "running";
    try {
      if (!outputs.some(output => output.kind === "video")) throw new Error("Video output missing");
      const delivered: JobOutput[] = [];
      for (const output of outputs) {
        delivered.push(output.kind === "video" ? await finalizeVideoOutput(output, job.videoTiming,
          job.request.generateAudio === false, { comfyOutputDir }) : output);
      }
      finishJob(job, "succeeded", delivered);
    } catch (error) {
      app.log.error({ err: error, jobId: job.id }, "video delivery validation failed");
      finishJob(job, "failed", outputs, "交付文件的时长、帧率或声音检查未通过，未标记完成。原始结果记录已保留，请检查本机 FFmpeg 和任务日志，不要重复生成。");
    }
  })();
  completingJobs.set(job.id, completion);
  try { await completion; } finally { completingJobs.delete(job.id); }
}

async function refreshJob(job: JobRecord): Promise<void> {
  if (jobState.warning) saveJobsState();
  if (job.finishedAt || job.refreshing || job.status === "canceled") return;
  job.refreshing = true;
  try {
    const history = await comfy.getHistory(job.promptId).catch(() => null);
    if (history) {
      const statusStr = history.status?.status_str;
      if (statusStr === "success") {
        await completeSuccessfulJob(job, collectOutputs(history.outputs));
      } else if (statusStr === "error") {
        finishJob(
          job,
          "failed",
          [],
          JSON.stringify(history.status?.messages ?? []).slice(0, 4000),
        );
      }
      return;
    }

    const queue = await comfy.getQueue().catch(() => null);
    if (!queue) return;
    const running = queue.queue_running.some((item) => item[1] === job.promptId);
    const pending = queue.queue_pending.some((item) => item[1] === job.promptId);
    job.status = running ? "running" : pending ? "queued" : job.status;
  } finally {
    job.refreshing = false;
  }
}

function startJobPoll(job: JobRecord): void {
  const timer = setInterval(() => {
    void refreshJob(job);
  }, 2000);
  timer.unref?.();
  jobPolls.set(job.id, timer);
}

function saveJobsState(): boolean {
  const wasFailing = Boolean(jobState.warning);
  try {
    jobState.save(jobs.values());
    if (wasFailing) app.log.info("任务记录保存已恢复");
    return true;
  } catch (error) {
    if (!wasFailing) app.log.error({ err: error }, "任务记录保存失败，暂缓新任务，现有任务继续跟踪");
    return false;
  }
}

function loadJobsState(): void {
  const list = jobState.load();
  for (const job of list) {
    jobs.set(job.id, job);
    if (job.status === "running" || job.status === "queued") {
      memory.jobStarted();
      startJobPoll(job);
    }
  }
}

function referenceExtension(url: string, contentType = ""): string {
  const pathname = (() => {
    try {
      return new URL(url, "http://127.0.0.1").pathname;
    } catch {
      return url;
    }
  })();
  const ext = path.extname(pathname).toLowerCase();
  const known = [
    ".png",
    ".jpg",
    ".jpeg",
    ".webp",
    ".bmp",
    ".mp4",
    ".webm",
    ".mov",
    ".mkv",
    ".mp3",
    ".wav",
    ".m4a",
    ".flac",
    ".ogg",
  ];
  if (known.includes(ext)) return ext;
  if (contentType.includes("png")) return ".png";
  if (contentType.includes("jpeg")) return ".jpg";
  if (contentType.includes("webp")) return ".webp";
  if (contentType.includes("mp4")) return ".mp4";
  if (contentType.includes("webm")) return ".webm";
  if (contentType.includes("quicktime")) return ".mov";
  if (contentType.includes("mpeg") || contentType.includes("mp3")) return ".mp3";
  if (contentType.includes("wav")) return ".wav";
  if (contentType.includes("m4a")) return ".m4a";
  return ".png";
}

async function readReference(url: string): Promise<{ data: Uint8Array; contentType: string }> {
  if (url.startsWith("data:")) {
    const match = /^data:([^;,]+)?(;base64)?,(.*)$/s.exec(url);
    if (!match) throw new Error("invalid data URL");
    const contentType = match[1] ?? "image/png";
    const data = match[2]
      ? Buffer.from(match[3] ?? "", "base64")
      : Buffer.from(decodeURIComponent(match[3] ?? ""), "utf8");
    return { data, contentType };
  }

  if (url.startsWith("/api/assets/")) {
    const name = path.basename(decodeURIComponent(url.slice("/api/assets/".length)));
    const file = path.join(assetsDir, name);
    if (!file.startsWith(assetsDir)) throw new Error("invalid asset path");
    return { data: await readFile(file), contentType: "" };
  }

  if (url.startsWith("/api/catalog/file")) {
    // 资源中心（声音库/角色库/场景库/动作库）的素材也能直接当参考图/参考音：
    // 前端只要把 /api/catalog/file?category=scenes&path=xxx.png 传进来即可。
    const parsed = new URL(url, "http://127.0.0.1");
    const category = parsed.searchParams.get("category") ?? "";
    const relative = parsed.searchParams.get("path") ?? "";
    if (!category || !relative) throw new Error("catalog reference is missing category or path");
    const file = resolveCatalogPath(catalogDir, category, relative);
    if (!file) throw new Error("invalid catalog reference path");
    if (!existsSync(file)) throw new Error(`catalog reference not found: ${relative}`);
    return { data: await readFile(file), contentType: "" };
  }

  if (url.startsWith("/api/preview")) {
    const parsed = new URL(url, "http://127.0.0.1");
    const filename = parsed.searchParams.get("filename");
    if (!filename) throw new Error("preview URL is missing filename");
    const view = await comfy.fetchView(
      filename,
      parsed.searchParams.get("subfolder") ?? "",
      parsed.searchParams.get("type") ?? "output",
    );
    return { data: new Uint8Array(view.data), contentType: view.contentType };
  }

  if (/^https?:\/\//i.test(url)) {
    const res = await fetch(url, { signal: AbortSignal.timeout(60_000) });
    if (!res.ok) throw new Error(`reference download failed: HTTP ${res.status}`);
    const length = Number(res.headers.get("content-length") ?? 0);
    if (length > 30 * 1024 * 1024) throw new Error("reference image is too large");
    const data = new Uint8Array(await res.arrayBuffer());
    if (data.byteLength > 30 * 1024 * 1024) {
      throw new Error("reference image is too large");
    }
    return { data, contentType: res.headers.get("content-type") ?? "" };
  }

  throw new Error(`unsupported reference URL: ${url.slice(0, 200)}`);
}

function makeOutputPrefixesUnique(prompt: Record<string, unknown>, name?: string): void {
  const tag = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const saveNodes = new Set(["SaveImage", "SaveVideo", "SaveAudio", "SaveAudioMP3"]);
  for (const node of Object.values(prompt)) {
    if (!node || typeof node !== "object") continue;
    const value = node as { class_type?: string; inputs?: Record<string, unknown> };
    if (!value.class_type || !saveNodes.has(value.class_type)) continue;
    if (typeof value.inputs?.filename_prefix === "string") {
      value.inputs.filename_prefix = `${typeof name === "string" && name.trim() ? `daguahub/${outputLabel(name)}` : value.inputs.filename_prefix}-${tag}`;
    }
  }
}

type ReferenceKind = "image" | "video" | "audio";

class InvalidReferenceError extends Error {}

function referenceKind(
  url: string,
  contentType: string,
): ReferenceKind | null {
  const type = contentType.toLowerCase().split(";")[0].trim();
  if (type.startsWith("image/")) return "image";
  if (type.startsWith("video/")) return "video";
  if (type.startsWith("audio/")) return "audio";
  const ext = path.extname(url.split("?")[0]).toLowerCase();
  if (IMAGE_EXTS.has(ext)) return "image";
  if (VIDEO_EXTS.has(ext)) return "video";
  if (AUDIO_EXTS.has(ext)) return "audio";
  return null;
}

const IMAGE_EXTS = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp"]);
const VIDEO_EXTS = new Set([".mp4", ".webm", ".mov", ".mkv", ".avi"]);
const AUDIO_EXTS = new Set([".mp3", ".wav", ".flac", ".ogg", ".m4a", ".aac"]);

async function prepareReference(
  url: string,
  expected?: ReferenceKind,
): Promise<string> {
  const cacheKey = expected ? `${expected}:${url}` : url;
  const cached = referenceCache.get(cacheKey);
  if (cached) return cached;
  const { data, contentType } = await readReference(url);
  if (!data.byteLength) throw new Error("reference file is empty");
  const actual = referenceKind(url, contentType);
  if (expected && actual && actual !== expected) {
    const label = expected === "image" ? "参考图" : expected === "video" ? "参考视频" : "参考音频";
    throw new InvalidReferenceError(
      `${label}必须是 ${expected} 文件，但收到的是 ${actual}：${url}`,
    );
  }
  const ext = referenceExtension(url, contentType);
  const hash = createHash("sha256").update(data).digest("hex").slice(0, 20);
  const uploaded = await comfy.uploadImage(data, `daguahub-ref-${hash}${ext}`);
  const name = uploaded.subfolder
    ? `${uploaded.subfolder}/${uploaded.name}`
    : uploaded.name;
  referenceCache.set(cacheKey, name);
  return name;
}

async function prepareReferenceList(
  urls: string[] | undefined,
  limit: number,
  expected?: ReferenceKind,
): Promise<string[]> {
  const unique = [
    ...new Set(
      (urls ?? []).map((item) => item.trim()).filter(Boolean),
    ),
  ].slice(0, limit);
  const names: string[] = [];
  for (const url of unique) {
    names.push(await prepareReference(url, expected));
  }
  return names;
}

async function preparedImageSize(name: string): Promise<{ width: number; height: number }> {
  const url = new URL(`${comfy.baseUrl.replace(/\/$/, "")}/view`);
  url.search = new URLSearchParams({ filename: path.posix.basename(name), subfolder: path.posix.dirname(name) === "." ? "" : path.posix.dirname(name), type: "input" }).toString();
  try {
    const { stdout } = await runCapture("ffprobe", ["-v", "error", "-rw_timeout", "10000000", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "json", url.toString()]);
    return z.object({ streams: z.array(z.object({ width: z.number().int().positive(), height: z.number().int().positive() })).min(1) }).parse(JSON.parse(stdout)).streams[0];
  } catch (error) {
    app.log.warn({ err: error }, "masked edit image dimensions unavailable");
    throw new InvalidReferenceError("无法读取局部修复原图尺寸，请重新选择图片。");
  }
}

async function prepareReferences(body: GenerateImageRequest): Promise<{
  images: string[];
  videos: string[];
  audios: string[];
  lastFrame?: string;
}> {
  const imageUrls = [
    ...(body.firstFrameUrl ? [body.firstFrameUrl] : []),
    ...(body.referenceImageUrls ?? []),
    ...(body.referenceImageUrl ? [body.referenceImageUrl] : []),
  ];
  const [images, videos, audios, lastFrame] = await Promise.all([
    prepareReferenceList(imageUrls, 9, "image"),
    prepareReferenceList(body.referenceVideoUrls, 3, "video"),
    prepareReferenceList(body.referenceAudioUrls, 3, "audio"),
    prepareReferenceList(body.lastFrameUrl ? [body.lastFrameUrl] : [], 1, "image"),
  ]);
  return { images, videos, audios, ...(lastFrame[0] ? { lastFrame: lastFrame[0] } : {}) };
}

app.get<{ Querystring: { q?: string; tag?: string; limit?: string } }>(
  "/api/knowledge/search",
  async (request) => {
    const q = request.query.q?.trim() ?? "";
    if (!q) return { results: [] };
    const tags = request.query.tag ? [request.query.tag] : undefined;
    const limit = Math.max(1, Math.min(20, Number(request.query.limit) || 5));
    return { results: await searchKnowledge(q, tags, limit) };
  },
);

app.get("/api/knowledge/index", async () => ({
  entries: await listKnowledgeEntries(),
  tags: await listKnowledgeTags(),
}));

app.get<{ Params: { id: string } }>(
  "/api/knowledge/:id",
  async (request, reply) => {
    const result = await readKnowledge(request.params.id);
    if (!result) return reply.code(404).send({ error: "knowledge not found" });
    return result;
  },
);

// 就绪探测专用：桌面端每 2 秒打一次 /api/health，这里必须**秒回**。
// ComfyUI 没装/没起的机器上，system_stats 会一直等到超时——用 1200ms 探一次即可，
// 超时一律当 comfy:false。真要看 ComfyUI 细节走 /api/system（那边允许长超时）。
// bootId / pid / port 是给桌面端的身份证：端口被别的程序占用时，对方不会返回我们的 bootId，
// 桌面端可以立刻判定「不是我的进程」，而不是空等 90 秒（GitHub issue #1）。
app.get("/api/health", async () => {
  const identity = {
    bootId: HUB_BOOT_ID,
    pid: process.pid,
    port: serverPort,
    startedAt: HUB_STARTED_AT,
  };
  try {
    await comfy.getSystemStats(1200);
    return { ok: true, comfy: true, version: 1, ...identity, directorRevision: directorImageRevision, directorVideoRevision: directorVideoPromptRevision };
  } catch {
    return { ok: true, comfy: false, version: 1, ...identity, directorRevision: directorImageRevision, directorVideoRevision: directorVideoPromptRevision };
  }
});

app.get("/api/system", async () => {
  const [stats, memory, queue] = await Promise.allSettled([
    comfy.getSystemStats(),
    comfy.memoryStatus(),
    comfy.getQueue(),
  ]);
  return {
    comfy:
      stats.status === "fulfilled"
        ? { ok: true, stats: stats.value }
        : { ok: false, error: String(stats.reason) },
    memory:
      memory.status === "fulfilled"
        ? { ok: true, data: memory.value }
        : { ok: false, error: String(memory.reason) },
    queue:
      queue.status === "fulfilled"
        ? {
            running: queue.value.queue_running.length,
            pending: queue.value.queue_pending.length,
          }
        : { ok: false, error: String(queue.reason) },
    jobs: {
      active: [...jobs.values()].filter((job) => !job.finishedAt).length,
      total: jobs.size,
    },
  };
});

async function miniMaxImageAvailable() {
  try { await assertMiniMaxImageReady(modelsRoot, await comfy.objectInfo(5000)); return true; }
  catch (error) { app.log.warn({ err: error }, "MiniMax image unavailable"); return false; }
}
app.get("/api/models", async () => {
  const available = await miniMaxImageAvailable();
  // 本地模型照旧，后面拼上云端模型：前端拿到的是一份清单，
  // 只是云端那几项 id 带 `cloud:` 前缀，提交时按前缀分流到 /api/cloud/generate。
  const cloud = readCloudStore(cloudConfigPath(dataDir))
    .providers.filter((provider) => provider.enabled && (provider.apiKey ?? "").trim())
    .flatMap((provider) =>
      provider.models
        .filter((model) => model.id.trim())
        .map((model) => ({
          id: cloudModelKey(provider.id, model.id),
          name: model.label || model.id,
          provider: "cloud" as const,
          providerName: provider.name,
          modes: [model.kind === "video" ? "t2v" : "t2i"],
          available: true,
          eta: model.kind === "video" ? "1–5 分钟" : "10–30 秒",
          description: `${provider.name} 的网络 API 模型，不占本机显存。`,
          tagline: `${provider.name} · 网络 API`,
          badge: "云端",
        })),
    );
  return {
    models: [
      ...listModels().map(model => model.id === miniMaxImage.id ? { ...model, available } : model),
      ...cloud,
    ],
  };
});


app.get("/api/resources", async () => {
  const items = RESOURCE_ITEMS.map((item) => {
    const base = item.root === "models" ? modelsRoot : resourcesRoot;
    const fullPath = path.resolve(base, item.relativePath);
    let installed = false;
    let size = 0;
    try {
      const info = statSync(fullPath);
      installed = info.isFile();
      size = info.size;
    } catch {
      installed = false;
    }
    return {
      ...item,
      installed,
      size,
      expectedSize: item.size ?? 0,
      sizeMatches: !item.size || !installed || item.size === size,
      fullPath,
      status: installed ? "installed" : "missing",
      installStatus: resourceInstalls.get(item.id)?.status,
      installError: resourceInstalls.get(item.id)?.error,
    };
  });
  return {
    modelsRoot,
    resourcesRoot,
    groups: RESOURCE_GROUPS,
    items,
    missing: items.filter((item) => !item.installed).length,
  };
});

interface GpuInfo {
  name: string;
  totalMiB: number;
  freeMiB: number;
  driver: string;
}

function detectGpus(): GpuInfo[] {
  try {
    const output = execFileSync(
      "nvidia-smi",
      [
        "--query-gpu=name,memory.total,memory.free,driver_version",
        "--format=csv,noheader,nounits",
      ],
      { encoding: "utf8", timeout: 5000, windowsHide: true },
    );
    return output
      .split(/\r?\n/)
      .map((line) => line.split(",").map((part) => part.trim()))
      .filter((parts) => parts.length >= 4)
      .map(([name, total, free, driver]) => ({
        name,
        totalMiB: Number(total) || 0,
        freeMiB: Number(free) || 0,
        driver,
      }));
  } catch {
    return [];
  }
}

function recommendFor(vramGb: number) {
  if (vramGb < 8) {
    return {
      tier: "entry",
      label: "轻量档",
      headline: "优先图片和短音乐，不建议跑 H3 视频",
      video: null,
      image: {
        workflowId: "moss-8step",
        modelId: "moss-sft-8step",
        mode: "t2i",
        width: 768,
        height: 768,
        steps: 8,
        n: 1,
      },
      limits: { maxWidth: 768, maxHeight: 768, maxVideoSeconds: 0 },
      notes: ["8GB 以下建议关闭其他占显存程序", "视频任务容易 OOM，优先图片"],
    };
  }
  if (vramGb < 11) {
    return {
      tier: "entry",
      label: "入门档",
      headline: "MOSS / Qwen 图片为主，H3 只建议低分辨率短片段",
      video: {
        workflowId: "h3-video",
        modelId: "h3-t2v",
        mode: "t2v",
        width: 640,
        height: 352,
        steps: 8,
        duration: 3,
      },
      image: {
        workflowId: "qwen-turbo",
        modelId: "qwen21-fast",
        mode: "t2i",
        width: 1024,
        height: 1024,
        steps: 8,
        n: 1,
      },
      limits: { maxWidth: 640, maxHeight: 352, maxVideoSeconds: 3 },
      notes: ["H3 建议 640×352、3 秒以内", "生成前先释放显存"],
    };
  }
  if (vramGb < 16) {
    return {
      tier: "mainstream",
      label: "主流档",
      headline: "H3 Pika 6 步 480p，图片 1024 比较稳",
      video: {
        workflowId: "h3-pika",
        modelId: "h3-t2v",
        mode: "t2v",
        width: 864,
        height: 480,
        steps: 6,
        duration: 5,
      },
      image: {
        workflowId: "qwen-standard",
        modelId: "qwen21-pro",
        mode: "t2i",
        width: 1024,
        height: 1024,
        steps: 20,
        n: 1,
      },
      limits: { maxWidth: 864, maxHeight: 480, maxVideoSeconds: 5 },
      notes: ["当前机器实测 Pika 1 秒约 1 分钟量级", "5 秒视频需要耐心等待，建议一次只跑一个任务"],
    };
  }
  if (vramGb < 24) {
    return {
      tier: "performance",
      label: "高性能档",
      headline: "H3 Pika 480p / 768p 都能尝试",
      video: {
        workflowId: "h3-pika",
        modelId: "h3-t2v",
        mode: "t2v",
        width: 960,
        height: 544,
        steps: 6,
        duration: 5,
      },
      image: {
        workflowId: "qwen-standard",
        modelId: "qwen21-pro",
        mode: "t2i",
        width: 1328,
        height: 1328,
        steps: 20,
        n: 1,
      },
      limits: { maxWidth: 960, maxHeight: 544, maxVideoSeconds: 8 },
      notes: ["768p 建议 5 秒以内先试", "同时开图片和视频任务容易触发显存回收"],
    };
  }
  return {
    tier: "enthusiast",
    label: "旗舰档",
    headline: "H3 高分辨率、长视频和批量图片都可尝试",
    video: {
      workflowId: "h3-pika",
      modelId: "h3-t2v",
      mode: "t2v",
      width: 1280,
      height: 720,
      steps: 6,
      duration: 10,
    },
    image: {
      workflowId: "qwen-standard",
      modelId: "qwen21-pro",
      mode: "t2i",
      width: 1536,
      height: 1536,
      steps: 20,
      n: 2,
    },
    limits: { maxWidth: 1280, maxHeight: 720, maxVideoSeconds: 15 },
    notes: ["优先使用 Pika 6 步；更高分辨率可继续压测"],
  };
}

app.get("/api/hardware", async () => {
  const gpus = detectGpus();
  const primary = gpus[0];
  const vramGb = primary ? primary.totalMiB / 1024 : 0;
  let diskFreeGb = 0;
  let diskTotalGb = 0;
  try {
    const fsInfo = await statfs(path.parse(modelsRoot).root);
    diskFreeGb = (fsInfo.bavail * fsInfo.bsize) / 1024 ** 3;
    diskTotalGb = (fsInfo.blocks * fsInfo.bsize) / 1024 ** 3;
  } catch {
    // Disk information is optional.
  }
  return {
    os: {
      platform: os.platform(),
      release: os.release(),
      arch: os.arch(),
    },
    cpu: {
      model: os.cpus()[0]?.model ?? "unknown",
      cores: os.cpus().length,
    },
    memory: {
      totalGb: os.totalmem() / 1024 ** 3,
      freeGb: os.freemem() / 1024 ** 3,
    },
    gpus,
    primaryGpu: primary ?? null,
    disk: { freeGb: diskFreeGb, totalGb: diskTotalGb },
    recommendation: recommendFor(vramGb),
    detectedAt: Date.now(),
  };
});

const resourceInstalls = new Map<
  string,
  { status: "downloading" | "done" | "error"; error?: string }
>();

app.post<{ Body: { id?: string } }>("/api/resources/install", async (request, reply) => {
  const id = String(request.body?.id ?? "");
  const item = RESOURCE_ITEMS.find((entry) => entry.id === id);
  if (!item) return reply.code(404).send({ error: "resource not found" });
  if (!item.installable || !item.installUrl) {
    return reply.code(400).send({ error: "该资源没有可用的下载地址" });
  }
  const targetBase = item.root === "models" ? modelsRoot : resourcesRoot;
  const target = path.resolve(targetBase, item.relativePath);
  if (existsSync(target)) {
    return { ok: true, status: "done" };
  }
  if (resourceInstalls.get(id)?.status === "downloading") {
    return { ok: true, status: "downloading" };
  }
  resourceInstalls.set(id, { status: "downloading" });
  mkdirSync(path.dirname(target), { recursive: true });
  const temp = `${target}.part`;
  void (async () => {
    try {
      if (!item.installUrl) throw new Error("这个资源没有安装地址");
      const res = await fetch(item.installUrl);
      if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
      await pipeline(
        Readable.fromWeb(res.body as import("stream/web").ReadableStream),
        createWriteStream(temp),
      );
      await rename(temp, target);
      resourceInstalls.set(id, { status: "done" });
      app.log.info({ resourceId: id, target }, "resource installed");
    } catch (error) {
      await unlink(temp).catch(() => undefined);
      resourceInstalls.set(id, { status: "error", error: String(error) });
      app.log.error({ resourceId: id, error }, "resource install failed");
    }
  })();
  return { ok: true, status: "downloading" };
});

app.get("/api/workflows", async () => {
  const available = await miniMaxImageAvailable();
  return {
  workflows: listWorkflows().map((workflow) => ({
    ...workflow,
    available: workflow.modelId === miniMaxImage.id ? available : getModel(workflow.modelId)?.available ?? false,
  })),
  };
});

interface OpenAIImageRequest {
  model?: string;
  prompt?: string;
  n?: number;
  size?: string;
  quality?: string;
  response_format?: string;
  output_format?: string;
  background?: string;
}

function parseSize(size?: string): { width: number; height: number } {
  const match = /^(\d+)\s*x\s*(\d+)$/i.exec(size ?? "");
  if (!match) return { width: 1024, height: 1024 };
  return {
    width: Math.min(2048, Math.max(256, Math.round(Number(match[1]) / 16) * 16)),
    height: Math.min(2048, Math.max(256, Math.round(Number(match[2]) / 16) * 16)),
  };
}

function stepsForQuality(quality?: string, fast?: boolean): number {
  if (fast) return 8;
  if (quality === "low") return 12;
  if (quality === "high") return 32;
  return 20;
}

async function runOpenAIImage(
  request: OpenAIImageRequest,
  referenceNames: string[] = [],
): Promise<{
  created: number;
  data: { b64_json: string }[];
}> {
  const prompt = String(request.prompt ?? "").trim();
  if (!prompt) throw new Error("prompt is required");
  const count = Math.max(1, Math.min(4, Math.floor(Number(request.n) || 1)));
  const editing = referenceNames.length > 0;
  const modelId = String(
    request.model ?? (editing ? "qwen21-edit" : "qwen21-pro"),
  );
  const fast = !editing && /fast/i.test(modelId);
  const isMoss = !editing && modelId.startsWith("moss-");
  const isKrea2 = !editing && modelId.startsWith("krea2-");
  const isMossEdit = editing && modelId === "moss-edit";
  const { width, height } = parseSize(request.size);
  const steps = isKrea2
    ? 10
    : isMossEdit
    ? 30
    : isMoss
      ? modelId.includes("50step")
        ? 50
        : /turbo-15step/i.test(modelId)
          ? 15
          : 8
      : stepsForQuality(request.quality, fast);
  const data: { b64_json: string }[] = [];

  memory.jobStarted();
  try {
    for (let index = 0; index < count; index += 1) {
      const built = editing
        ? isMossEdit
          ? buildMossEdit(
              {
                prompt,
                width,
                height,
                steps,
                seed: Math.floor(Math.random() * 2 ** 32),
                modelId,
                mode: "i2i",
              },
              referenceNames[0],
            )
          : buildQwenI2I(
              {
                prompt,
                width,
                height,
                steps,
                seed: Math.floor(Math.random() * 2 ** 32),
                modelId,
                mode: "i2i",
              },
              referenceNames,
            )
        : isKrea2
          ? buildKrea2T2I({
              prompt,
              width,
              height,
              steps,
              seed: Math.floor(Math.random() * 2 ** 32),
              modelId,
              modelFile: modelId.includes("bf16") ? "bf16" : "int8",
              n: count,
            })
          : isMoss
          ? buildMossT2I({
              prompt,
              width,
              height,
              steps,
              seed: Math.floor(Math.random() * 2 ** 32),
              modelId,
              modelFile: modelId.includes("int8") ? "int8" : "bf16",
              n: count,
            })
          : buildQwenT2I({
              prompt,
              width,
              height,
              steps,
              seed: Math.floor(Math.random() * 2 ** 32),
              modelId,
              turbo: fast,
              modelFile: "int8",
            });
      makeOutputPrefixesUnique(built.prompt);
      const submitted = await comfy.submitPrompt(
        built.prompt,
        `daguahub-openai-${Date.now()}`,
      );
      if (
        submitted.node_errors &&
        Object.keys(submitted.node_errors as Record<string, unknown>).length
      ) {
        throw new Error(JSON.stringify(submitted.node_errors).slice(0, 2000));
      }
      const promptId = submitted.prompt_id;
      const deadline = Date.now() + 10 * 60_000;
      let done = false;
      while (Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 2000));
        const history = await comfy.getHistory(promptId).catch(() => null);
        if (!history) continue;
        if (history.status?.status_str === "error") {
          throw new Error(
            JSON.stringify(history.status.messages ?? []).slice(0, 4000),
          );
        }
        if (history.status?.status_str !== "success") continue;
        const images = Object.values(history.outputs ?? {}).flatMap(
          (node) => node.images ?? [],
        );
        if (!images.length) throw new Error("ComfyUI returned no image");
        const image = images[0];
        const view = await comfy.fetchView(
          image.filename,
          image.subfolder ?? "",
          image.type ?? "output",
        );
        data.push({ b64_json: Buffer.from(view.data).toString("base64") });
        done = true;
        break;
      }
      if (!done) throw new Error("ComfyUI image generation timed out");
    }
  } finally {
    memory.jobFinished();
  }

  return { created: Math.floor(Date.now() / 1000), data };
}

function openAiError(reply: FastifyReply, error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return reply.code(502).send({ error: { message, type: "daguahub_error" } });
}

app.get("/v1/models", async () => ({
  object: "list",
  data: [
    { id: "qwen21-pro", object: "model", created: 0, owned_by: "daguahub" },
    { id: "qwen21-fast", object: "model", created: 0, owned_by: "daguahub" },
    { id: "krea2-turbo", object: "model", created: 0, owned_by: "daguahub" },
    { id: "krea2-turbo-bf16", object: "model", created: 0, owned_by: "daguahub" },
  ],
}));

app.post<{ Body: OpenAIImageRequest }>(
  "/v1/images/generations",
  async (request, reply) => {
    try {
      return await runOpenAIImage(request.body ?? {});
    } catch (error) {
      return openAiError(reply, error);
    }
  },
);

app.post("/v1/images/edits", async (request, reply) => {
  const fields: Record<string, string> = {};
  const references: string[] = [];
  try {
    for await (const part of request.parts()) {
      if (part.type === "file") {
        const buffer = await part.toBuffer();
        const ext = path.extname(part.filename ?? "").toLowerCase() || ".png";
        const hash = createHash("sha256").update(buffer).digest("hex").slice(0, 20);
        const uploaded = await comfy.uploadImage(
          buffer,
          `daguahub-edit-${hash}${ext}`,
        );
        references.push(
          uploaded.subfolder
            ? `${uploaded.subfolder}/${uploaded.name}`
            : uploaded.name,
        );
      } else {
        fields[part.fieldname] = String(part.value ?? "");
      }
    }
    return await runOpenAIImage(
      {
        model: fields.model,
        prompt: fields.prompt,
        n: Number(fields.n) || 1,
        size: fields.size,
        quality: fields.quality,
        response_format: fields.response_format,
        output_format: fields.output_format,
        background: fields.background,
      },
      references.slice(0, 3),
    );
  } catch (error) {
    return openAiError(reply, error);
  }
});

const ALLOWED_ASSET_EXTS = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
  ".gif",
  ".mp4",
  ".webm",
  ".mov",
  ".mp3",
  ".wav",
  ".m4a",
  ".ogg",
]);

app.get("/api/assets/paths", async () => ({
  assets: assetsDir,
  output: comfyOutputDir,
}));

app.post("/api/assets/upload", async (request, reply) => {
  const file = await request.file();
  if (!file) return reply.code(400).send({ error: "file is required" });
  const ext = path.extname(file.filename).toLowerCase();
  if (!ALLOWED_ASSET_EXTS.has(ext)) {
    file.file.resume();
    return reply.code(415).send({ error: `unsupported file type: ${ext || "unknown"}` });
  }
  const fileName = `${crypto.randomUUID()}${ext}`;
  const dest = path.join(assetsDir, fileName);
  try {
    await pipeline(file.file, createWriteStream(dest));
  } catch (error) {
    await unlink(dest).catch(() => {});
    return reply.code(400).send({ error: String(error) });
  }
  if (file.file.truncated) {
    await unlink(dest).catch(() => {});
    return reply.code(413).send({ error: "file is too large" });
  }
  const kind = file.mimetype.startsWith("image/")
    ? "image"
    : file.mimetype.startsWith("video/")
      ? "video"
      : file.mimetype.startsWith("audio/")
        ? "audio"
        : [".png", ".jpg", ".jpeg", ".webp", ".gif"].includes(ext)
          ? "image"
          : [".mp4", ".webm", ".mov"].includes(ext)
            ? "video"
            : "audio";
  return {
    url: `/api/assets/${fileName}`,
    kind,
    fileName: file.filename,
  };
});


// 分镜拉片与素材库各自一个注册入口；路由与返回值保持原状，搬家只为把 index.ts 收回装配层。
registerStoryboardVideo(app, {
  dataDir,
  storyboardDir,
  referenceStoryboardDir,
  settingsPath: rewriteSettingsPath,
});
registerLibrary(app, db, {
  outputDir: comfyOutputDir,
  assetsDir,
  trashDir: libraryTrashDir,
  mirrorDir: libraryMirrorDir,
});

// 文本模型配置域（档案 CRUD / 连通测试 / 规则清单 / Ollama 托管 / 扩写代理）
registerRewrite(app, {
  settingsPath: rewriteSettingsPath,
  promptsDir,
  modelsRoot,
});

// 画布状态域（多画布列表与单画布读写，实现在 canvas.ts）
registerCanvas(app, db);

// 云端模型（网络 API）：独立通道，不经过 ComfyUI 队列。
// 产物同样落 library/generated，URL 与本地生成同一个出口，前端只按 id 前缀分流。
registerCloud(app, {
  dataDir,
  outputDir: comfyOutputDir,
  toUrl: (relative) => `/api/library/file?source=generate&path=${encodeURIComponent(relative)}`,
});

app.post<{ Body: GenerateImageRequest }>("/api/generate", async (request, reply) => {
  const body = applyStoryboardPolicy(request.body ?? { prompt: "" });
  let prompt = String(body.prompt ?? "").trim();
  if (!prompt) {
    return reply.code(400).send({ error: "prompt is required" });
  }
  const mode: GenerateMode = body.mode ?? "t2i";
  if (!["t2i", "i2i", "t2v", "i2v", "ref2v", "t2m", "cover", "upscale"].includes(mode)) {
    return reply.code(400).send({ error: `unsupported mode: ${mode}` });
  }
  const isVideo = mode === "t2v" || mode === "i2v" || mode === "ref2v";
  const hasReferenceImage =
    mode === "i2v" || mode === "ref2v" ||
    Boolean(body.referenceImageUrl) || (body.referenceImageUrls?.length ?? 0) > 0;
  const originalPrompt = prompt;
  // “坐下惯性把胸弹出、不用手扒衣”这类动作：7B 翻译常丢掉否定句，模型于是用手去拉。
  // 用确定性英文模板 + 双手放腿上的正面锚定，避免手部参与。
  const momentumExposure =
    isVideo && hasReferenceImage &&
    /抖动跳出|跳出衣服|跳出衣|蹦出|弹出|弹出来|跳出来/.test(originalPrompt) &&
    /没有用手|没用手|不用手|别用手|不要用手|手不|自然/.test(originalPrompt);
  if (momentumExposure) {
    prompt =
      "An adult woman sits down heavily on a chair. From the force and momentum of sitting down, her breasts bounce and pop out over the top of her clothing on their own, bare breasts exposed. She keeps both hands resting palms-down on her lap the whole time and does not use them at all; no hand touches, pulls, or lifts the clothing. Her dress or top slips down naturally from gravity and the movement. Natural physics, realistic jiggle, smooth cinematic motion. no text, no subtitles, no mosaic, no censorship.";
    body.prompt = prompt;
  }
  // 带参考图（i2v/ref2v）时不走“自由扩写/重建分镜”规则：那会改写人物与场景，导致成片与参考图脱节。
  // 参考图视频改为“英译 + 确定性细节增强 + 锁定参考人物/场景”。
  if (body.expandPrompt && prompt && !hasReferenceImage) {
    const defaultRule = isVideo ? "wan-video" : "general";
    const ruleId = String(body.expandRule || defaultRule);
    try {
      const expanded = await expandPromptWithRule(prompt, ruleId);
      if (expanded && expanded !== prompt) { prompt = expanded; body.prompt = expanded; }
    } catch (error) {
      app.log.warn({ err: error, ruleId }, "prompt expansion failed; using original prompt");
    }
  }
  if (isVideo && hasCjk(prompt)) {
    const translated = await translateVideoPrompt(prompt, originalPrompt).catch(() => prompt);
    if (translated && translated !== prompt) { prompt = translated; body.prompt = translated; }
  }
  if (isVideo && hasReferenceImage && prompt) {
    // 参考图作为首帧时，防止扩写/翻译文本把参考人物、服装、场景改写掉（视频与参考图脱节）。
    // 仅当原文本身是英文时才在此补细节（中文原文已在 translateVideoPrompt 里 enrich 过，避免重复）。
    if (body.expandPrompt && !hasCjk(prompt) && !hasCjk(originalPrompt)) { prompt = enrichVideoPrompt(prompt, originalPrompt); body.prompt = prompt; }
    const grounding =
      "Keep the exact same person (identical face, hairstyle, body type), the same outfit/clothing, and the same background/scene as the reference image; only animate the described action and camera movement; do not change identity, clothing, or setting.";
    if (!/keep the exact same person|same person|reference image/i.test(prompt)) {
      prompt = `${prompt.trim().replace(/[.\s]+$/, "")}. ${grounding}`;
      body.prompt = prompt;
    }
  }
  const isMusic = mode === "t2m" || mode === "cover";
  const isEnhancement = mode === "upscale";
  let enhancement: VideoEnhancementPlan | undefined;
  let enhancementReservation: string | undefined;
  if (body.h3Profile !== undefined && (!isVideo || !h3ProfileIds.some(id => id === body.h3Profile)))
    return reply.code(400).send({ error: "请选择有效的视频 LoRA 方案。" });
  let videoTiming: H3VideoTiming | undefined;
  if (isVideo) {
    try { videoTiming = resolveH3VideoTiming(body.duration, body.fps); }
    catch { return reply.code(400).send({ error: "视频时长和帧率必须是有效的正数。" }); }
  }
  const workflow = body.workflowId ? getWorkflow(body.workflowId) : undefined;
  // A saved canvas may carry a workflow from a previous mode (for example a
  // T2I workflow after switching the node to I2I). Fall back to the node's
  // model/mode instead of failing the whole generation.
  if (workflow && !workflow.modes.includes(mode)) {
    app.log.warn(
      { workflowId: workflow.id, mode },
      "workflow does not support current mode; falling back to model defaults",
    );
  }
  const compatibleWorkflow =
    workflow && workflow.modes.includes(mode) ? workflow : undefined;
  const fallbackModel =
    isEnhancement ? relayVsrX2.id : mode === "ref2v"
      ? "h3-ref2v"
      : isVideo
        ? "h3-t2v"
        : isMusic
          ? "yue2-int8"
          : mode === "i2i"
            ? "qwen21-edit"
            : "qwen21-pro";
  const modelId = compatibleWorkflow?.modelId ?? body.modelId ?? fallbackModel;
  const isMiniMaxImage = modelId === miniMaxImage.id;
  if (isMiniMaxImage) {
    const issue = miniMaxImageIssue({ ...body, prompt, mode });
    if (issue) return reply.code(400).send({ error: issue });
  }
  const model = isEnhancement && modelId === relayVsrX2.id
    ? { available: true, modes: ["upscale"] } : getModel(modelId);
  if (!model || !model.available || !model.modes.includes(mode)) {
    return reply.code(400).send({
      error: `model ${modelId} is not available for ${mode}`,
    });
  }

  if (body.maskImageUrl && mode !== "i2i") return reply.code(400).send({ error: "局部修复需要图生图模式。" });
  if (body.maskImageUrl && body.n !== undefined && body.n !== 1) return reply.code(400).send({ error: "局部修复每次只生成一张，并保持原图尺寸；请逐次修复。" });
  const step = isVideo || isMiniMaxImage || mode === "i2i" && modelId === "qwen21-edit" ? 32 : 16;
  let width = Math.min(
    isMiniMaxImage ? 4096 : 2048,
    Math.max(256, Math.round((body.width ?? (isVideo ? 864 : isMiniMaxImage && mode === "i2i" ? 2048 : 1024)) / step) * step),
  );
  let height = Math.min(
    isMiniMaxImage ? 4096 : 2048,
    Math.max(256, Math.round((body.height ?? (isVideo ? 480 : isMiniMaxImage && mode === "i2i" ? 2048 : 1024)) / step) * step),
  );
  const turbo = modelId === "qwen21-fast";
  const isMoss = modelId.startsWith("moss-");
  const isKrea2 = modelId.startsWith("krea2-");
  const mossDefaultSteps = /4step/i.test(modelId)
    ? 4
    : /turbo-15step/i.test(modelId)
      ? 15
      : /50step/i.test(modelId)
        ? 50
        : modelId === "moss-edit"
          ? 30
          : 8;
  const steps = Math.min(
    isVideo ? 20 : isMusic ? 64 : 60,
    Math.max(
      1,
      Math.round(
        body.steps ??
          compatibleWorkflow?.steps ??
          (isMiniMaxImage ? 6 : isVideo ? 8 : isMusic ? 32 : isKrea2 ? 10 : isMoss ? mossDefaultSteps : turbo ? 8 : 20),
      ),
    ),
  );
  const seed =
    typeof body.seed === "number" && Number.isFinite(body.seed)
      ? Math.trunc(body.seed)
      : Math.floor(Math.random() * 2 ** 32);
  const n = isVideo || isMusic ? 1 : Math.max(1, Math.min(4, Math.round(body.n ?? 1)));
  const duration = isVideo
    ? videoTiming?.requestedDuration
    : isMusic
      ? Math.max(8, Math.min(600, Number(body.maxDuration ?? body.duration) || 120))
      : undefined;

  if (!saveJobsState()) {
    return reply.code(503).send({ error: "任务记录暂时无法保存，尚未提交新任务。请检查存储后重试。" });
  }

  try {
    let built;
    const maskName = body.maskImageUrl
      ? await prepareReference(body.maskImageUrl, "image")
      : undefined;
    if (isMiniMaxImage) {
      try { await assertMiniMaxImageReady(modelsRoot, await comfy.objectInfo(5000)); }
      catch (error) {
        app.log.error({ err: error }, "MiniMax image preflight failed");
        return reply.code(503).send({ error: "MiniMax图像节点或配套模型暂不可用，尚未提交任务。请检查本机模型和生成服务。" });
      }
      const references = await prepareReferences(body);
      built = buildMiniMaxImage({ ...body, prompt, mode, width, height, steps, seed, n }, references.images);
    } else if (isEnhancement) {
      if (body.referenceVideoUrls?.length !== 1 || body.referenceImageUrl || body.referenceImageUrls?.length ||
          body.referenceAudioUrls?.length || body.maskImageUrl || body.loras?.length || !body.requestId) {
        return reply.code(400).send({ error: "画质增强需要一个本机视频和稳定请求编号，不接受附加参考图、声音、遮罩或 LoRA。" });
      }
      await checkVideoDeliveryTools();
      await checkEnhancementModels(modelsRoot);
      const prepared = await prepareEnhancement(body.referenceVideoUrls[0], { assets: assetsDir, output: comfyOutputDir });
      const active = [...jobs.values()].find(job => !job.finishedAt && job.enhancement?.sourceSha256 === prepared.plan.sourceSha256);
      if (active || enhancementReservations.has(prepared.plan.sourceSha256))
        return reply.code(409).send({ error: "此原片正在准备或增强，请等待已有任务。", ...(active ? { job: toSnapshot(active) } : {}) });
      enhancementReservation = prepared.plan.sourceSha256;
      enhancementReservations.add(enhancementReservation);
      const uploaded = await comfy.uploadImage(prepared.data, `relayvsr-${prepared.plan.sourceSha256}.mp4`);
      enhancement = prepared.plan;
      built = buildRelayVSRVideo(uploaded.subfolder ? `${uploaded.subfolder}/${uploaded.name}` : uploaded.name,
        prepared.plan.width, prepared.plan.height);
    } else if (isMusic) {
      let coverAudio: string | undefined;
      if (mode === "cover") {
        const references = await prepareReferences(body);
        if (!references.audios.length) {
          return reply.code(400).send({ error: "cover requires an audio reference" });
        }
        coverAudio = references.audios[0];
      }
      built = buildYuE2Music(
        {
          ...body,
          prompt,
          musicStyle: body.musicStyle ?? prompt,
          lyrics: body.lyrics,
          cot: body.cot,
          maxDuration: duration,
          seed,
          modelId,
          mode,
        },
        coverAudio,
      );
    } else if (isVideo) {
      try { await checkVideoDeliveryTools(); }
      catch (error) {
        app.log.error({ err: error }, "video delivery tools unavailable before submission");
        return reply.code(503).send({ error: "本机 FFmpeg 或 FFprobe 暂不可用，尚未提交视频任务。请检查安装与启动环境。" });
      }
      const references = await prepareReferences(body);
      if (mode === "i2v" && !references.images.length) {
        return reply.code(400).send({ error: "i2v requires a reference image" });
      }
      if (
        mode === "ref2v" &&
        !references.images.length &&
        !references.videos.length &&
        !references.audios.length
      ) {
        return reply.code(400).send({
          error: "ref2v requires at least one image, video or audio reference",
        });
      }
      if (mode === "ref2v") {
        built = buildH3ReferenceVideo(
          {
            ...body,
            prompt,
            width,
            height,
            steps,
            seed,
            modelId,
            mode,
            duration,
            fps: videoTiming?.fps,
          },
          references,
        );
      } else {
        built = buildH3Video(
          {
            ...body,
            prompt,
            width,
            height,
            steps,
            seed,
            modelId,
            mode,
            duration,
            fps: videoTiming?.fps,
          },
          mode === "i2v" ? references.images[0] : undefined,
          mode === "i2v" ? references.lastFrame : undefined,
        );
      }
    } else if (mode === "i2i") {
      const references = await prepareReferences(body);
      if (!references.images.length) {
        return reply.code(400).send({ error: "i2i requires a reference image" });
      }
      if (maskName) {
        const original = await preparedImageSize(references.images[0]);
        const mask = await preparedImageSize(maskName);
        if (mask.width !== original.width || mask.height !== original.height) return reply.code(400).send({ error: "修复遮罩须与原图尺寸一致，请重新绘制遮罩。" });
        width = original.width; height = original.height;
      }
      built =
        maskName
          ? buildQwenInpaint(
              {
                ...body,
                prompt,
                width,
                height,
                steps,
                seed,
                modelId: "qwen21-edit",
                mode,
              },
              references.images[0],
              maskName,
              references.images.slice(1),
            )
          : modelId === "moss-edit"
          ? buildMossEdit(
              {
                ...body,
                prompt,
                width,
                height,
                steps,
                seed,
                modelId,
                mode,
                n,
              },
              references.images[0],
            )
          : buildQwenI2I(
              {
                ...body,
                prompt,
                width,
                height,
                steps,
                seed,
                modelId,
                mode,
                n,
              },
              references.images,
            );
    } else if (isKrea2) {
      built = buildKrea2T2I({
        prompt,
        width,
        height,
        steps,
        seed,
        modelId,
        modelFile: modelId.includes("bf16") ? "bf16" : "int8",
        n,
      });
    } else if (isMoss) {
      built = buildMossT2I({
        prompt,
        width,
        height,
        steps,
        seed,
        modelId,
        modelFile: modelId.includes("int8") ? "int8" : "bf16",
        n,
      });
    } else {
      built = buildQwenT2I({
        prompt,
        width,
        height,
        steps,
        seed,
        modelId,
        turbo,
        modelFile: "int8",
        n,
      });
    }

    makeOutputPrefixesUnique(built.prompt, body.outputName);
    recordGenerationIntent.submitting(body.requestId);
    const submitted = await comfy.submitPrompt(
      built.prompt,
      `daguahub-${Date.now()}`,
    );
    if (
      submitted.node_errors &&
      Object.keys(submitted.node_errors as Record<string, unknown>).length
    ) {
      return reply.code(502).send({
        error: "ComfyUI rejected the workflow",
        detail: JSON.stringify(submitted.node_errors).slice(0, 4000),
      });
    }
    const id = crypto.randomUUID();
    const requestData: GenerateImageRequest = {
      ...body,
      prompt,
      width,
      height,
      steps,
      seed,
      modelId,
      mode,
      n,
      duration,
      ...(videoTiming ? { fps: videoTiming.fps } : {}),
      ...(enhancement ? { width: enhancement.width * 2, height: enhancement.height * 2, steps: 1, seed: 42,
        n: 1, duration: enhancement.duration, fps: enhancement.fps } : {}),
    };
    const job: JobRecord = {
      id,
      promptId: submitted.prompt_id,
      status: "queued",
      outputs: [],
      startedAt: Date.now(),
      request: requestData,
      mode,
      ...(videoTiming ? { videoTiming } : {}),
      ...(enhancement ? { enhancement } : {}),
    };
    jobs.set(id, job);
    memory.jobStarted();
    startJobPoll(job);
    saveJobsState();
    recordGenerationIntent.complete(body.requestId, id);
    app.log.info(
      {
        jobId: id,
        promptId: submitted.prompt_id,
        mode,
        modelId,
        width: requestData.width,
        height: requestData.height,
        steps: requestData.steps,
        n: requestData.n,
        duration: requestData.duration,
      },
      "queued generation job",
    );
    return { job: toSnapshot(job) };
  } catch (error) {
    if (error instanceof EnhancementInputError) {
      return reply.code(400).send({ error: error.message });
    }
    if (error instanceof InvalidReferenceError) {
      return reply.code(400).send({ error: error.message });
    }
    if (isEnhancement) {
      app.log.error({ err: error }, "enhancement submission failed");
      return reply.code(503).send({ error: "本机画质增强暂未完成提交，请检查模型、视频和服务状态。若提示提交状态不明，请先核对任务记录，不要重复生成。" });
    }
    if (error instanceof ComfyError) {
      return reply.code(502).send({
        error: "ComfyUI rejected the workflow",
        detail: error.body.slice(0, 4000),
      });
    }
    return reply.code(502).send({ error: String(error) });
  } finally {
    if (enhancementReservation) enhancementReservations.delete(enhancementReservation);
  }
});

app.get("/api/jobs", async () => {
  const all = [...jobs.values()]
    .sort((a, b) => b.startedAt - a.startedAt)
    .slice(0, 60)
    .map((job) => ({
      ...toSnapshot(job),
      mode: job.mode,
      request: job.request,
    }));
  return { jobs: all, active: all.filter((job) => !job.finishedAt).length };
});

app.get<{ Params: { id: string } }>("/api/jobs/:id", async (request, reply) => {
  const job = jobs.get(request.params.id);
  if (!job) return reply.code(404).send({ error: "job not found" });
  await refreshJob(job);
  return { job: toSnapshot(job) };
});

app.post<{ Params: { id: string } }>(
  "/api/jobs/:id/cancel",
  async (request, reply) => {
    const job = jobs.get(request.params.id);
    if (!job) return reply.code(404).send({ error: "job not found" });
    if (job.finishedAt) return { job: toSnapshot(job) };
    try {
      await comfy.cancelPrompt(job.promptId);
      const history = await comfy.getHistory(job.promptId);
      if (job.finishedAt) return { job: toSnapshot(job) };
      if (history?.status?.status_str === "success") {
        await completeSuccessfulJob(job, collectOutputs(history.outputs));
        return { job: toSnapshot(job) };
      }
      if (history?.status?.status_str === "error" &&
          !JSON.stringify(history.status.messages ?? []).includes("execution_interrupted")) {
        finishJob(job, "failed", [], "任务在取消前已失败，请查看任务日志。");
        return { job: toSnapshot(job) };
      }
    } catch (error) {
      app.log.warn({ err: error, jobId: job.id }, "cancel prompt failed");
      return reply.code(502).send({ error: "无法确认任务已停止，任务将继续跟踪，请稍后重试取消。" });
    }
    finishJob(job, "canceled", [], "已取消");
    return { job: toSnapshot(job) };
  },
);

app.get<{ Querystring: { filename?: string; subfolder?: string; type?: string } }>(
  "/api/preview",
  async (request, reply) => {
    const { filename, subfolder = "", type = "output" } = request.query;
    if (!filename) return reply.code(400).send({ error: "filename is required" });
    const view = await comfy.fetchView(filename, subfolder, type);
    return reply
      .header("Content-Type", view.contentType)
      .header("Cache-Control", "public, max-age=3600")
      .send(Buffer.from(view.data));
  },
);

app.get("/api/memory/status", async (_request, reply) => {
  try {
    return await comfy.memoryStatus();
  } catch (error) {
    return reply.code(503).send({ error: String(error) });
  }
});

app.get("/api/memory/policy", async () => memory.policy());

app.post<{ Body: { mode?: "soft" | "hard" } }>(
  "/api/memory/cleanup",
  async (request, reply) => {
    const mode = request.body?.mode === "soft" ? "soft" : "hard";
    try {
      return await memory.manualCleanup(mode);
    } catch (error) {
      const message = String(error);
      if (message.includes("generation is running")) {
        return reply.code(409).send({ error: message });
      }
      return reply.code(503).send({ error: message });
    }
  },
);

const webDist = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../web/dist",
);
if (existsSync(webDist)) {
  await app.register(fastifyStatic, { root: webDist, prefix: "/" });
  app.setNotFoundHandler((request, reply) => {
    if (request.url.startsWith("/api/")) {
      return reply.code(404).send({ error: "not found" });
    }
    return reply.sendFile("index.html");
  });
}

loadJobsState();
memory.start();
const directorJobs: DirectorJobs = {
  submit: async body => {
    const response = await app.inject({ method: "POST", url: "/api/generate", headers: { host: `127.0.0.1:${serverPort}` }, payload: body });
    if (response.statusCode >= 400) {
      const message = response.json<{ error: string }>().error;
      if (response.headers["x-daguahub-submission"] === "not-submitted") throw new GenerationNotSubmitted(message);
      throw new Error(message);
    }
    return response.json<{ job: JobSnapshot }>().job;
  },
  read: async id => { const job = jobs.get(id); if (!job) throw new Error("原任务记录不存在，禁止自动重提。"); await refreshJob(job); return toSnapshot(job); },
  recover: key => { const job = [...jobs.values()].find(item => item.request.requestId === key); return job ? toSnapshot(job) : undefined; },
  cancel: async id => {
    const response = await app.inject({ method: "POST", url: `/api/jobs/${id}/cancel`, headers: { host: `127.0.0.1:${serverPort}` }, payload: {} });
    if (response.statusCode >= 400) throw new Error("当前生成任务未确认取消，请在任务面板核对。");
    return response.json<{ job: JobSnapshot }>().job;
  },
  exists: async output => { try { return (await readReference(output.url)).data.length > 0; } catch { return false; } },
  busy: () => [...jobs.values()].some(job => !job.finishedAt),
  context: output => motionContext(output, { assets: assetsDir, output: comfyOutputDir }),
  lastFrame: output => motionLastFrame(output, { assets: assetsDir, output: comfyOutputDir }),
};
const director = registerDirector(app, db, directorJobs);
const directorMedia = registerDirectorMedia(app, db, director, { assets: assetsDir, output: comfyOutputDir }, directorJobs);
const directorProjects = registerDirectorProjects(app, db, {
  roots: { generate: comfyOutputDir, upload: assetsDir, library: libraryMirrorDir, trash: path.join(libraryRoot, "trash", "projects") },
  runs: () => director.list(), media: () => directorMedia.list(), jobs: () => [...jobs.values()],
  busy: id => director.projectBusy(id) || directorMedia.projectBusy(id),
  originals: async list => {
    const results = await Promise.allSettled(list.map(async job => {
      const history = await comfy.getHistory(job.promptId);
      if (!history) throw new Error("Original history unavailable");
      return collectOutputs(history.outputs).filter(output => output.type === "output");
    }));
    return { outputs: results.flatMap(result => result.status === "fulfilled" ? result.value : []), unavailable: results.filter(result => result.status === "rejected").length };
  },
});
const taskQueueDismissedPath = path.join(dataDir, "task-queue-dismissed.json");
const taskQueueDismissed = new Set<string>((() => { try { const raw = readFileSync(taskQueueDismissedPath, "utf8"); const parsed = JSON.parse(raw); return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string") : []; } catch { return []; } })());
function saveTaskQueueDismissed() { try { writeFileSync(taskQueueDismissedPath, JSON.stringify([...taskQueueDismissed]), "utf8"); } catch { /* 忽略写入失败，内存态仍生效至重启 */ } }
registerTaskQueue(app, { runs: () => director.list(), media: () => directorMedia.list(), jobs: () => {
  const hidden = directorProjects.hiddenJobs();
  return [...jobs.values()].filter(job => !hidden.has(job.id)).map(job => ({ ...toSnapshot(job), mode: job.mode, request: job.request }));
}, dismissed: { list: () => [...taskQueueDismissed], add: ids => { for (const id of ids) taskQueueDismissed.add(id); saveTaskQueueDismissed(); } } }, async (item, action) => {
  if (item.source === "director" && item.runId) {
    if (action === "restart") {
      const old = director.get(item.runId);
      if (!["ready", "canceled"].includes(old.status) || director.projectBusy(old.projectId)) throw new Error("请先确认原任务已经结束。");
      const row = z.object({ version: z.number(), document_json: z.string() }).parse(db.prepare("SELECT * FROM storyboard_projects WHERE id=?").get(old.projectId));
      const board = storyboardDocument.parse(JSON.parse(row.document_json));
      const next = director.create(old.projectId, row.version, old.shots.map(shot => shot.index), board.director ?? old.config, old.purpose ?? "film", undefined,
        old.purpose === "references" ? { referenceTargets: old.steps.flatMap(step => step.reference ? [{ kind: step.reference.kind, id: step.reference.id }] : []) } : {});
      await director.resume(next.id);
      return { runId: next.id, projectId: next.projectId, purpose: next.purpose };
    }
    if (action === "resume") await director.resume(item.runId);
    else if (action === "retry") await director.retry(item.runId);
    else await director.pause(item.runId, action === "cancel");
    return {};
  }
  const id = item.id.slice(item.id.indexOf(":") + 1);
  if (item.source === "media") {
    await directorMedia.enhancementAction(id, action === "cancel" ? "cancel" : action === "retry" ? "retry" : "resume");
    return {};
  }
  const job = jobs.get(id); if (!job) throw new Error("原任务记录不存在。");
  const response = action === "cancel"
    ? await app.inject({ method: "POST", url: `/api/jobs/${id}/cancel`, headers: { host: `127.0.0.1:${serverPort}` }, payload: {} })
    : await app.inject({ method: "POST", url: "/api/generate", headers: { host: `127.0.0.1:${serverPort}` }, payload: { ...job.request, requestId: crypto.randomUUID() } });
  if (response.statusCode >= 400) throw new Error(response.json<{ error: string }>().error);
  return {};
});
/** 视频生成前把中文字面提示词翻成英文（本地 Ollama 优先），失败则保留原文，不阻断生成。 */
// Deterministic enrichment: the local 7B translator tends to soften explicit wording
// ("expose the chest") and drop aesthetic detail. We append guaranteed English phrases
// based on the source keywords so the video model reliably gets the intended content.
function enrichVideoPrompt(translated: string, source: string): string {
  const extras: string[] = [];
  if (/露胸|露出胸|胸部|乳房|裸|上衣滑|衣服滑落|衣襟滑落/.test(source))
    extras.push("bare breasts fully exposed, nipples visible, topless");
  if (/古风|古典|汉服|古装|仙|舞|长袖|水袖/.test(source))
    extras.push("elegant ancient Chinese aesthetic, hanfu and flowing silk, misty bamboo grove, soft diffused daylight, cinematic film grain");
  if (/拉远|推远|镜头拉远/.test(source)) extras.push("the camera slowly pulls back");
  if (/没有用手|没用手|不用手|别用手|不要用手|手不要|手不碰|自然抖动|抖动跳出|跳出衣服/.test(source))
    extras.unshift("the breasts jiggle and pop out purely from the momentum of sitting down heavily; she does NOT use her hands, her hands stay at her sides and never touch, pull, lift or remove the clothing; the dress/top slips down on its own from the force of the movement");
  extras.push("no text, no subtitles, no mosaic, no censorship");
  const base = translated.trim().replace(/[.;\s]+$/, "");
  return base ? `${base}. ${extras.join("; ")}.` : extras.join("; ") + ".";
}

// Reusable prompt expansion: run a rewrite rule (from packages/prompts) against the
// current text using the configured AI (local Ollama or cloud). Returns the original
// text unchanged if no rule/model is available or the call fails.
async function expandPromptWithRule(text: string, ruleId: string): Promise<string> {
  let rule: { id?: string; file?: string } | undefined;
  try {
    const rules = JSON.parse(await readFile(path.join(promptsDir, "rules.json"), "utf8")) as { id?: string; file?: string }[];
    rule = rules.find((item) => item.id === ruleId);
  } catch { return text; }
  if (!rule?.file) return text;
  let systemPrompt: string;
  try { systemPrompt = await readFile(path.join(promptsDir, rule.file), "utf8"); }
  catch { return text; }
  const settings = readRewriteSettings(rewriteSettingsPath);
  const base = (settings.baseUrl ?? process.env.DEEPSEEK_BASE_URL ?? "https://api.deepseek.com/v1").replace(/\/+$/, "");
  const local = isLocalAiBase(base);
  const key = settings.apiKey ?? process.env.DEEPSEEK_API_KEY;
  if (!key && !local) return text;
  const model = settings.model ?? process.env.DEEPSEEK_MODEL ?? "deepseek-flash";
  const messages = [
    { role: "system", content: systemPrompt },
    { role: "user", content: text },
  ];
  const body = local
    ? { model, stream: false, options: { temperature: 0.85 }, messages }
    : { model, temperature: 0.85, max_tokens: 2200, messages };
  const file = path.join(dataDir, `expand-request-${crypto.randomUUID()}.json`);
  writeFileSync(file, JSON.stringify(body), "utf8");
  try {
    const proxy = local ? undefined : (settings.proxy ?? process.env.DEEPSEEK_PROXY ?? process.env.HTTPS_PROXY);
    const endpoint = local ? `${base.replace(/\/v1$/i, "")}/api/chat` : `${base}/chat/completions`;
    const response = await runCurl(["-sS", "--fail-with-body", "--max-time", "120", "-H", "Content-Type: application/json",
      ...(key && !local ? ["-H", `Authorization: Bearer ${key}`] : []),
      ...(proxy ? ["-x", proxy] : []), "--data-binary", `@${file}`, endpoint]);
    if (response.code !== 0) return text;
    const payload = JSON.parse(response.stdout) as { message?: { content?: unknown }; choices?: { message?: { content?: unknown } }[] };
    const content = local ? payload.message?.content : payload.choices?.[0]?.message?.content;
    if (typeof content !== "string") return text;
    const out = content.trim().replace(/^```[\s\S]*?\n/, "").replace(/\n```$/, "").replace(/^["'“”]+|["'“”]+$/g, "").trim();
    return out || text;
  } catch { return text; }
  finally { await unlink(file).catch(() => {}); }
}

async function translateVideoPrompt(text: string, source?: string): Promise<string> {
  const settings = readRewriteSettings(rewriteSettingsPath);
  const base = (settings.baseUrl ?? process.env.DEEPSEEK_BASE_URL ?? "https://api.deepseek.com/v1").replace(/\/+$/, "");
  const local = isLocalAiBase(base);
  const key = settings.apiKey ?? process.env.DEEPSEEK_API_KEY;
  if (!key && !local) return text;
  const model = settings.model ?? process.env.DEEPSEEK_MODEL ?? "deepseek-flash";
  const proxy = local ? undefined : (settings.proxy ?? process.env.DEEPSEEK_PROXY ?? process.env.HTTPS_PROXY);
  const endpoint = local ? `${base.replace(/\/v1$/i, "")}/api/chat` : `${base}/chat/completions`;
  const clean = (value: string) => value.trim().replace(/^```[\s\S]*?\n/, "").replace(/\n```$/, "").replace(/^["'“”]+|["'“”]+$/g, "").trim();
  const call = async (system: string, user: string, temperature: number): Promise<string | null> => {
    const body = local
      ? { model, stream: false, options: { temperature }, messages: [{ role: "system", content: system }, { role: "user", content: user }] }
      : { model, temperature, max_tokens: 1200, messages: [{ role: "system", content: system }, { role: "user", content: user }] };
    const file = path.join(dataDir, `translate-request-${crypto.randomUUID()}.json`);
    writeFileSync(file, JSON.stringify(body), "utf8");
    try {
      const response = await runCurl(["-sS", "--fail-with-body", "--max-time", "120", "-H", "Content-Type: application/json",
        ...(key && !local ? ["-H", `Authorization: Bearer ${key}`] : []),
        ...(proxy ? ["-x", proxy] : []), "--data-binary", `@${file}`, endpoint]);
      if (response.code !== 0) return null;
      const payload = JSON.parse(response.stdout) as { message?: { content?: unknown }; choices?: { message?: { content?: unknown } }[] };
      const content = local ? payload.message?.content : payload.choices?.[0]?.message?.content;
      return typeof content === "string" ? clean(content) : null;
    } catch { return null; } finally { await unlink(file).catch(() => {}); }
  };
  const mainInstruction =
    "You are a prompt translator for an image-to-video generation model. Translate the user's Chinese video prompt into natural, vivid, explicit English suitable for direct video generation. Preserve every action, camera move, clothing/skin exposure and the exact intent; do not soften, censor, add or explain. Preserve every negative/exclusion constraint explicitly in English (for example if the user writes 没有用手去把衣服扒开, you MUST state clearly that she does NOT use her hands and does not pull the clothing off). Output ONLY the English prompt, no quotes, no JSON, and absolutely NO Chinese characters.";
  let out = (await call(mainInstruction, text, 0.4)) ?? "";
  if (hasCjk(out) || !out) {
    // 残留中文或空：再翻一次，只允许英文；仍不行才剔除 CJK 片段，露骨/美学英文由 enrich 按原文补齐。
    const retry = await call(
      "Translate any remaining Chinese characters in the following text into English. Keep all English content. Output ONLY English words and punctuation, with no Chinese characters at all. If there is no Chinese, return it unchanged.",
      out || text,
      0.2,
    );
    if (retry && !hasCjk(retry) && retry.trim()) out = retry;
    else {
      const stripped = out.replace(/[\u4e00-\u9fff]+/g, " ").replace(/\s+/g, " ").replace(/\s+([,.;:])/g, "$1").trim();
      if (stripped) out = stripped;
    }
  }
  return enrichVideoPrompt(out || text, source ?? text);
}

async function directorAi(script: string, instructions: string): Promise<unknown> {
  const settings = readRewriteSettings(rewriteSettingsPath);
  const base = (settings.baseUrl ?? process.env.DEEPSEEK_BASE_URL ?? "https://api.deepseek.com/v1").replace(/\/+$/, "");
  const local = isLocalAiBase(base);
  const key = settings.apiKey ?? process.env.DEEPSEEK_API_KEY;
  if (!key && !local) throw new Error("尚未配置 AI 服务，请先设置现有 AI 扩写服务；也可使用本地分段导入。");
  const file = path.join(dataDir, `script-request-${crypto.randomUUID()}.json`);
  const model = settings.model ?? process.env.DEEPSEEK_MODEL ?? "deepseek-flash";
  const messages = [{ role: "system", content: instructions }, { role: "user", content: script }];
  const body = local
    ? { model, stream: false, format: "json", options: { temperature: 0.6 }, messages }
    : { model, temperature: 0.6, max_tokens: 12000, messages };
  writeFileSync(file, JSON.stringify(body), "utf8");
  try {
    const proxy = local ? undefined : (settings.proxy ?? process.env.DEEPSEEK_PROXY ?? process.env.HTTPS_PROXY);
    const endpoint = local ? `${base.replace(/\/v1$/i, "")}/api/chat` : `${base}/chat/completions`;
    const response = await runCurl(["-sS", "--fail-with-body", "--max-time", "240", "-H", "Content-Type: application/json",
      ...(key && !local ? ["-H", `Authorization: Bearer ${key}`] : []),
      ...(proxy ? ["-x", proxy] : []), "--data-binary", `@${file}`, endpoint]);
    if (response.code !== 0) throw new Error("AI 服务未成功返回，请检查现有服务配置；未生成分镜。");
    const payload = JSON.parse(response.stdout) as { message?: { content?: unknown }; choices?: { message?: { content?: unknown } }[] };
    const content = local ? payload.message?.content : payload.choices?.[0]?.message?.content;
    if (typeof content !== "string" || !content.trim()) throw new Error(local ? "本地模型未返回分镜内容。" : "AI 服务未返回分镜内容。");
    const raw = content.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
    try {
      return JSON.parse(raw);
    } catch {
      try { writeFileSync(path.join(dataDir, "ai-last-raw.txt"), raw, "utf8"); } catch { /* 调试留档失败不影响主流程 */ }
      const start = raw.indexOf("{"); const end = raw.lastIndexOf("}");
      if (start >= 0 && end > start) {
        try { return JSON.parse(raw.slice(start, end + 1)); }
        catch { throw new Error("模型返回的分镜不是有效 JSON，请重试或改用本地分段导入。"); }
      }
      throw new Error("模型返回的分镜不是有效 JSON，请重试或改用本地分段导入。");
    }
  } finally { await unlink(file); }
}
function hasCjk(text: string): boolean { return /[\u3400-\u9fff]/.test(text); }
/** 把 AI 分镜里仍是中文的 promptImage/promptVideo 就地翻成英文，保证视频提示可直接投喂；失败则保留原文。 */
async function translateDraftPrompts(draft: unknown): Promise<unknown> {
  if (!draft || typeof draft !== "object") return draft;
  const shots = (draft as { shots?: unknown }).shots;
  if (!Array.isArray(shots)) return draft;
  const jobs: { shot: Record<string, unknown>; field: "promptVideo" | "promptImage" }[] = [];
  const texts: string[] = [];
  for (const shot of shots) {
    if (!shot || typeof shot !== "object") continue;
    for (const field of ["promptVideo", "promptImage"] as const) {
      const value = (shot as Record<string, unknown>)[field];
      if (typeof value === "string" && value.trim() && hasCjk(value)) { jobs.push({ shot: shot as Record<string, unknown>, field }); texts.push(value); }
    }
  }
  if (!texts.length) return draft;
  try {
    const translated = await directorAi(JSON.stringify({ items: texts }),
      "你是专业影视/摄影提示词翻译。把用户 JSON 里 items 数组的每一段中文描述翻译成自然、具体、可执行的英文视频/图像提示词，保留人物、动作、画面与原始（包括裸露/露骨）意图，不做审查、不删改、不加解释。严格只输出 JSON：{\"items\":[\"...英文...\"]}，与输入等长同序。");
    const arr = (translated as { items?: unknown }).items;
    if (Array.isArray(arr) && arr.length === texts.length) {
      jobs.forEach((job, i) => { if (typeof arr[i] === "string" && (arr[i] as string).trim()) job.shot[job.field] = arr[i]; });
    }
  } catch { /* 翻译失败保留原文，不阻断分镜导出 */ }
  return draft;
}
registerStoryboardScript(app, async script => translateDraftPrompts(await directorAi(script, scriptInstructions)));
registerNovelScript(app, directorAi, {
  segment: await readFile(path.join(shortDramaDir, "copy-segmentation.md"), "utf8"),
  character: await readFile(path.join(shortDramaDir, "character-design.md"), "utf8"),
  scene: await readFile(path.join(shortDramaDir, "scene-design.md"), "utf8"),
  shot: await readFile(path.join(shortDramaDir, "shot-prompts.md"), "utf8"),
});
registerDirectorPlanning(app, directorAi);
registerExtensions(app, db, {
  dataDir,
  repoRoot,
  // 素材中心搬去 library/catalog 之后，voices 的参考音色导入要拿到这个根目录。
  catalogDir,
  comfyUrl: process.env.DAGUAHUB_COMFY_URL ?? process.env.COMFY_URL,
  onActivateComfy: (url) => {
    (comfy as { baseUrl: string }).baseUrl = url;
  },
  isBusy: () => [...jobs.values()].some((job) => job.status === "queued" || job.status === "running"),
  // 顶栏「ComfyUI 离线」点一下要能自己把本地后端拉起来，这几项是它定位便携包用的。
  comfyDir: process.env.DAGUAHUB_COMFY_DIR,
  modelsDir: modelsRoot,
  comfyOutputDir,
  comfyAutoStart: process.env.DAGUAHUB_COMFY_AUTOSTART === "1",
  // 音频后端（Aixora Studio）：配音/音乐/ASR 由它跑，这里只托管进程与清单。
  audioDir: process.env.DAGUAHUB_AUDIO_DIR,
  audioUrl: process.env.DAGUAHUB_AUDIO_URL,
  // 音频模型落 <模型根>/audio：与 ComfyUI 模型同级，不再落回 Aixora 自己的安装目录。
  audioModelsDir: resolveAudioModelsDir(repoRoot),
  audioAutoStart: process.env.DAGUAHUB_AUDIO_AUTOSTART === "1",
});
// 资源中心的下载：按 HF 仓库布局直连（失败自动切 hf-mirror），断点续传，落盘即就位。
registerDownloads(app, { modelsRoot, resourcesRoot });
// 模型中心：可选模型（SDXL / FLUX / LLM …）与同一套下载器共用；能装不能装按显存判断。
addDownloadItems(hubDownloadItems());
registerModelHub(app, {
  modelsRoot,
  // 音频模型并入模型中心：specs 读磁盘，在线时叠加就位状态。
  audioDir: process.env.DAGUAHUB_AUDIO_DIR,
  audioUrl: process.env.DAGUAHUB_AUDIO_URL ?? DEFAULT_AUDIO_URL,
  comfyOnline: async () => {
    try {
      await comfy.getSystemStats();
      return true;
    } catch {
      return false;
    }
  },
});
registerCatalog(app, catalogDir, assetsDir);
app.get("/api/models/h3", async () => {
  const roots = [
    path.join(modelsRoot, "diffusion_models"),
    ...(process.env.DAGUAHUB_H3_MODEL_DIRS ?? "").split(";").filter(Boolean),
    path.resolve(repoRoot, "..", "..", "000-AIAIAI", "新工作流", "H3短剧工作流", "diffusion_models"),
  ];
  const rows: { name: string; sizeGB: number; fit: string; family: string }[] = [];
  const seen = new Set<string>();
  const walk = async (dir: string, prefix = "") => {
    let entries;
    try { entries = await readdir(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) { await walk(path.join(dir, entry.name), rel); continue; }
      if (!entry.name.endsWith(".safetensors") || /\.qkdownloading$/i.test(entry.name)) continue;
      if (!/minimax_h3|10eros/i.test(entry.name)) continue;
      const info = await stat(path.join(dir, entry.name));
      const key = `${entry.name}:${info.size}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const sizeGB = Math.round(info.size / 1024 ** 3 * 100) / 100;
      rows.push({
        name: rel,
        sizeGB,
        fit: sizeGB <= 12.5 ? "12GB 显存可直跑" : sizeGB <= 24 ? "需内存卸载，可跑但更慢" : "超出显存较多，不推荐",
        family: /ref2va/i.test(entry.name) ? "参考视频" : /hybrid/i.test(entry.name) ? "混合" : "首帧视频",
      });
    }
  };
  for (const root of [...new Set(roots)]) await walk(root);
  rows.sort((a, b) => a.sizeGB - b.sizeGB);
  return { models: rows, default: "minimax_h3_fl2va_pruned_w4a8_mixed.safetensors", defaultReference: "minimax_h3_ref2va_pruned_w4a8_mixed.safetensors" };
});
// 端口被占用时给出能自救的信息（点名的进程 + 换端口的办法），而不是让上层空等。
// Windows 上 0.0.0.0:8765 与 127.0.0.1:8765 可以同时 bind 成功，所以这里能起来不代表
// 回环请求会落到我们身上——桌面端还会用 /api/health 的 bootId 再确认一次。
try {
  await app.listen({ host: DEFAULT_SERVER.host, port: serverPort });
} catch (error) {
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  // Windows 上端口被占用返回的是 EACCES 而不是 EADDRINUSE，两个都按「端口被占」处理。
  if (code === "EADDRINUSE" || code === "EACCES") {
    app.log.error(
      `端口 ${serverPort} 已被其它程序占用（端口来源：${portResolution.source}）。` +
        `在命令行执行 netstat -ano | findstr :${serverPort} 查占用进程 PID，再 tasklist /FI "PID eq <pid>" 看是谁；` +
        `关掉它，或用环境变量 DAGUAHUB_PORT 指定别的端口后重开。`,
    );
  }
  throw error;
}
app.log.info(`DAGUA工作台 server http://${DEFAULT_SERVER.host}:${serverPort}`);

// 便携版（WebUI 直启）体验：在控制台显著位置打印地址，并在被要求时自动开浏览器。
// 「双击 启动 DAGUA.cmd → 浏览器直接进界面」靠这一块；Electron 形态不走这条分支。
const readyUrl = `http://127.0.0.1:${serverPort}`;
console.log("");
console.log("  ============================================");
console.log(`   DAGUA 工作台已就绪：${readyUrl}`);
console.log(`   数据目录：${process.env.DAGUAHUB_ROOT ?? process.cwd()}`);
console.log("   关闭本窗口即停止服务（或在界面里正常退出）。");
console.log("  ============================================");
console.log("");
// 便携版：把实际端口与 pid 落成 data/hub-port.json，「停止 DAGUA.cmd」据此精确杀进程。
const hubPortFile = path.join(layout.data, "hub-port.json");
try {
  mkdirSync(layout.data, { recursive: true });
  writeFileSync(
    hubPortFile,
    JSON.stringify({ port: serverPort, url: readyUrl, bootId: HUB_BOOT_ID, pid: process.pid, updatedAt: new Date().toISOString() }, null, 2) + "\n",
    "utf8",
  );
  const cleanupPortFile = () => {
    try {
      const current = JSON.parse(readFileSync(hubPortFile, "utf8"));
      if (current?.pid === process.pid) unlinkSync(hubPortFile);
    } catch {
      /* 文件已不在或不是本进程写的，忽略 */
    }
  };
  process.once("exit", cleanupPortFile);
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.once(signal, () => {
      cleanupPortFile();
      process.exit(0);
    });
  }
} catch (error) {
  app.log.warn(`写入 ${hubPortFile} 失败（只影响「停止 DAGUA.cmd」，不影响使用）：${(error as Error)?.message}`);
}
if (process.env.DAGUAHUB_OPEN_BROWSER === "1") {
  try {
    if (process.platform === "win32") {
      execFile("cmd", ["/c", "start", "", readyUrl], { windowsHide: true }, () => {});
    } else if (process.platform === "darwin") {
      execFile("open", [readyUrl], () => {});
    } else {
      execFile("xdg-open", [readyUrl], () => {});
    }
    app.log.info(`已请求打开浏览器：${readyUrl}`);
  } catch (error) {
    app.log.warn(`自动打开浏览器失败（不影响使用，手动访问 ${readyUrl}）：${(error as Error)?.message}`);
  }
}

