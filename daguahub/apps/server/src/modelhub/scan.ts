import { createHash } from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import type { HubModel } from "../modelHubCatalog.js";
import type { ModelFileStatus } from "@daguahub/core";

/** 只认模型权重扩展名，扫描时不碰图片/日志/脚本。 */
export const MODEL_EXTENSIONS = [".safetensors", ".ckpt", ".pt", ".pth", ".bin", ".gguf", ".onnx"] as const;

const SKIP_DIRS = new Set(["node_modules", "__pycache__", ".git", ".cache", "temp", "tmp"]);

/** 目录递归上限，防止用户把整个盘加进来时扫到天荒地老。 */
export const MAX_SCAN_FILES = 20000;
const MAX_DEPTH = 8;
const SAFETENSORS_HEAD_LIMIT = 2 * 1024 * 1024;
const SIZE_TOLERANCE = 0.06;

export interface CandidateFile {
  path: string;
  fileName: string;
  sizeBytes: number;
}

export interface WalkResult {
  files: CandidateFile[];
  truncated: boolean;
  skipped: string | null;
}

/** 按深度优先遍历，返回候选权重文件。只看扩展名与大小，不读内容。 */
export async function walkModelFiles(
  rootDir: string,
  options: { depth?: number; limit?: number } = {},
): Promise<WalkResult> {
  const depthLimit = Math.min(options.depth ?? 3, MAX_DEPTH);
  const limit = options.limit ?? MAX_SCAN_FILES;
  const files: CandidateFile[] = [];
  let truncated = false;
  let skipped: string | null = null;

  async function visit(dir: string, depth: number): Promise<void> {
    if (truncated) return;
    let entries: fs.Dirent[];
    try {
      entries = await fsp.readdir(dir, { withFileTypes: true });
    } catch (err) {
      skipped = `无法读取 ${dir}：${err instanceof Error ? err.message : String(err)}`;
      return;
    }
    for (const entry of entries) {
      if (truncated) return;
      const abs = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name.toLowerCase())) continue;
        if (entry.name.startsWith(".")) continue;
        if (depth + 1 > depthLimit) continue;
        await visit(abs, depth + 1);
        continue;
      }
      if (!entry.isFile()) continue;
      const ext = path.extname(entry.name).toLowerCase();
      if (!(MODEL_EXTENSIONS as readonly string[]).includes(ext)) continue;
      let size = 0;
      try {
        size = (await fsp.stat(abs)).size;
      } catch {
        continue;
      }
      if (size <= 0) continue;
      files.push({ path: abs, fileName: entry.name, sizeBytes: size });
      if (files.length >= limit) {
        truncated = true;
        return;
      }
    }
  }

  const stat = await fsp.stat(rootDir).catch(() => null);
  if (!stat || !stat.isDirectory()) {
    return { files: [], truncated: false, skipped: "目录不存在或不可读" };
  }
  await visit(rootDir, 0);
  return { files, truncated, skipped };
}

/** 文件名里常见的架构标记。判不出就 unknown，不猜。 */
export function guessArch(fileName: string): string {
  const name = fileName.toLowerCase();
  if (/(^|[^a-z])(flux)/.test(name)) return "flux";
  if (/(sdxl|xl_base|xl_refiner)/.test(name)) return "sdxl";
  if (/(sd_?1[-_.]?5|v1-5|sd15)/.test(name)) return "sd15";
  if (/(h3|vdn|minimax)/.test(name)) return "h3";
  if (/(qwen)/.test(name)) return "qwen";
  if (/(yue|cosyvoice|index[-_]?tts)/.test(name)) return "audio";
  if (/(vae)/.test(name)) return "vae";
  if (/(lora)/.test(name)) return "lora";
  return "unknown";
}

export interface SafetensorsHead {
  tensorCount: number;
  metadataKeys: string[];
}

/**
 * 读 safetensors 头部：前 8 字节是小端 header 长度，后面是 JSON。
 * 只读前 2MB，既能判真伪又不会把 20GB 文件读进内存。
 */
export async function readSafetensorsHead(absPath: string): Promise<SafetensorsHead | null> {
  let handle: fsp.FileHandle | null = null;
  try {
    handle = await fsp.open(absPath, "r");
    const sizeBuf = Buffer.alloc(8);
    const { bytesRead } = await handle.read(sizeBuf, 0, 8, 0);
    if (bytesRead < 8) return null;
    const headerLen = Number(sizeBuf.readBigUInt64LE(0));
    if (!Number.isFinite(headerLen) || headerLen <= 1 || headerLen > SAFETENSORS_HEAD_LIMIT) return null;
    const headBuf = Buffer.alloc(headerLen);
    const head = await handle.read(headBuf, 0, headerLen, 8);
    if (head.bytesRead < headerLen) return null;
    const parsed = JSON.parse(headBuf.toString("utf8")) as Record<string, unknown>;
    const metadata = parsed.__metadata__;
    const metadataKeys =
      metadata && typeof metadata === "object" ? Object.keys(metadata as Record<string, unknown>) : [];
    const tensorCount = Object.keys(parsed).filter((key) => key !== "__metadata__").length;
    return { tensorCount, metadataKeys };
  } catch {
    return null;
  } finally {
    await handle?.close().catch(() => undefined);
  }
}

export async function sha256Of(absPath: string): Promise<string> {
  const hash = createHash("sha256");
  await new Promise<void>((resolve, reject) => {
    const stream = fs.createReadStream(absPath);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("end", () => resolve());
    stream.on("error", reject);
  });
  return hash.digest("hex");
}

export interface CatalogMatch {
  modelId: string;
  sizeMatches: boolean;
  expectedBytes: number;
}

/** 先按文件名对 HUB_MODELS 的 fileInRepo/relativePath 基名匹配，再核大小。 */
export function matchCatalog(fileName: string, sizeBytes: number, models: HubModel[]): CatalogMatch | null {
  const base = path.basename(fileName).toLowerCase();
  for (const model of models) {
    const candidates = [model.fileInRepo, model.relativePath]
      .filter((value): value is string => typeof value === "string" && value.length > 0)
      .map((value) => path.basename(value).toLowerCase());
    if (!candidates.includes(base)) continue;
    const gib = typeof model.sizeGiB === "number" && model.sizeGiB > 0 ? model.sizeGiB : 0;
    const expectedBytes = Math.round(gib * 1024 * 1024 * 1024);
    const sizeMatches = expectedBytes === 0 ? true : Math.abs(sizeBytes - expectedBytes) / expectedBytes <= SIZE_TOLERANCE;
    return { modelId: model.id, sizeMatches, expectedBytes };
  }
  return null;
}

export interface ClassifyInput {
  fileName: string;
  sizeBytes: number;
  models: HubModel[];
  head?: SafetensorsHead | null;
  hasHead: boolean;
}

export interface ClassifyResult {
  status: ModelFileStatus;
  matchedModelId: string | null;
  note?: string;
  arch: string;
}

/** 判定文件状态：坏文件（.safetensors 头读不出）> 大小不符 > 未命中目录。 */
export function classifyFile(input: ClassifyInput): ClassifyResult {
  const arch = guessArch(input.fileName);
  const match = matchCatalog(input.fileName, input.sizeBytes, input.models);
  const isSafetensors = input.fileName.toLowerCase().endsWith(".safetensors");
  if (isSafetensors && !input.hasHead) {
    return { status: "bad", matchedModelId: match?.modelId ?? null, note: "safetensors 头部无法解析，可能下载不完整", arch };
  }
  if (!match) {
    return { status: "ok", matchedModelId: null, note: "未在模型目录中登记，仅作为本地文件列出", arch };
  }
  if (!match.sizeMatches) {
    const expectedGib = (match.expectedBytes / 1024 ** 3).toFixed(2);
    return {
      status: "suspect",
      matchedModelId: match.modelId,
      note: `大小与目录登记不符（期望约 ${expectedGib} GiB）`,
      arch,
    };
  }
  return { status: "ok", matchedModelId: match.modelId, arch };
}
