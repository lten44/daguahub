// 云端模型的协议实现。一个协议一个函数，新增厂商优先复用已有协议，不要一家写一套。
//
// 共同约定：
//   - 产物一律落到 library/generated，返回相对路径，URL 交给调用方拼
//     `/api/library/file?source=generate&path=...`（与本地 ComfyUI 产物同一个出口）。
//   - 任何远端错误都抛 CloudError，带厂商原文（截断），让用户看得懂是 key 错还是模型名错。
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { CloudModelConfig, CloudProviderConfig } from "./types.js";

export class CloudError extends Error {
  constructor(
    message: string,
    readonly status = 0,
    readonly detail = "",
  ) {
    super(message);
    this.name = "CloudError";
  }
}

export interface CloudRunInput {
  provider: CloudProviderConfig;
  model: CloudModelConfig;
  prompt: string;
  width?: number;
  height?: number;
  n?: number;
  /** 参考图：本地可读的 URL（/api/library/file... 或 data URL），图生图/首帧用。 */
  referenceImages?: string[];
  /** 产物目录（library/generated 的绝对路径）。 */
  outputDir: string;
  onProgress?: (progress: number, note?: string) => void;
  signal?: AbortSignal;
}

export interface CloudRunOutput {
  /** 相对 outputDir 的文件名。 */
  filename: string;
  kind: "image" | "video";
  width?: number;
  height?: number;
  duration?: number;
}

const UA = "DAGUA-Workbench/cloud";

function joinUrl(base: string, suffix: string): string {
  return `${base.replace(/\/+$/, "")}/${suffix.replace(/^\/+/, "")}`;
}

function authHeaders(provider: CloudProviderConfig): Record<string, string> {
  const key = (provider.apiKey ?? "").trim();
  if (!key) throw new CloudError("这个云端 provider 还没填 API Key", 401);
  return { Authorization: `Bearer ${key}`, "User-Agent": UA };
}

async function readError(res: Response): Promise<string> {
  const text = await res.text().catch(() => "");
  try {
    const parsed = JSON.parse(text) as { error?: { message?: string } | string; message?: string };
    const message =
      typeof parsed.error === "string" ? parsed.error : parsed.error?.message ?? parsed.message;
    if (message) return String(message).slice(0, 400);
  } catch {
    /* 不是 JSON 就用原文 */
  }
  return text.slice(0, 400);
}

function extFromMime(mime: string, fallback: string): string {
  const map: Record<string, string> = {
    "image/png": "png",
    "image/jpeg": "jpg",
    "image/webp": "webp",
    "video/mp4": "mp4",
    "video/quicktime": "mov",
  };
  return map[mime.split(";")[0].trim().toLowerCase()] ?? fallback;
}

function stamp(): string {
  const d = new Date();
  const pad = (v: number) => String(v).padStart(2, "0");
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

function uniqueName(prefix: string, index: number, ext: string): string {
  return `${prefix}-${stamp()}-${index + 1}.${ext}`;
}

async function saveBinary(bytes: Buffer, outputDir: string, filename: string): Promise<string> {
  mkdirSync(outputDir, { recursive: true });
  writeFileSync(path.join(outputDir, filename), bytes);
  return filename;
}

async function saveFromUrl(url: string, outputDir: string, filename: string, signal?: AbortSignal): Promise<string> {
  const res = await fetch(url, { signal, headers: { "User-Agent": UA } });
  if (!res.ok) throw new CloudError(`下载产物失败 HTTP ${res.status}`, res.status, await readError(res));
  const bytes = Buffer.from(await res.arrayBuffer());
  return saveBinary(bytes, outputDir, filename);
}

function sizeOf(input: CloudRunInput, fallback = "1024x1024"): string {
  const raw = input.model.params?.size;
  if (typeof raw === "string" && /^\d+x\d+$/.test(raw)) return raw;
  if (input.width && input.height) return `${input.width}x${input.height}`;
  return fallback;
}

// ---------------------------------------------------------------- openai-images
// 同步接口：一次请求拿回图，返回 b64_json 或 url 两种形态，都要能接。
async function runOpenAiImages(input: CloudRunInput): Promise<CloudRunOutput[]> {
  const { provider, model, prompt } = input;
  const body: Record<string, unknown> = {
    model: model.id,
    prompt,
    n: Math.max(1, Math.min(4, input.n ?? 1)),
    size: sizeOf(input),
  };
  // gpt-image-1 只认 b64_json，dall-e-3 两种都认：统一要 b64，省一次下载。
  body.response_format = "b64_json";
  const res = await fetch(joinUrl(provider.baseUrl, "images/generations"), {
    method: "POST",
    headers: { ...authHeaders(provider), "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: input.signal,
  });
  if (!res.ok) {
    const detail = await readError(res);
    // 有些兼容实现不认 response_format，去掉再试一次（国内中转很常见）。
    if (res.status === 400 && /response_format|unknown|invalid/i.test(detail)) {
      delete body.response_format;
      const retry = await fetch(joinUrl(provider.baseUrl, "images/generations"), {
        method: "POST",
        headers: { ...authHeaders(provider), "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: input.signal,
      });
      if (!retry.ok) throw new CloudError(`云端出图失败 HTTP ${retry.status}`, retry.status, await readError(retry));
      return collectOpenAiImages(await retry.json(), input);
    }
    throw new CloudError(`云端出图失败 HTTP ${res.status}`, res.status, detail);
  }
  return collectOpenAiImages(await res.json(), input);
}

async function collectOpenAiImages(payload: unknown, input: CloudRunInput): Promise<CloudRunOutput[]> {
  const data = (payload as { data?: { b64_json?: string; url?: string; revised_prompt?: string }[] }).data;
  if (!Array.isArray(data) || !data.length) {
    throw new CloudError("云端返回里没有图片数据", 502, JSON.stringify(payload).slice(0, 300));
  }
  const outputs: CloudRunOutput[] = [];
  for (let i = 0; i < data.length; i += 1) {
    const item = data[i];
    if (item.b64_json) {
      const bytes = Buffer.from(item.b64_json, "base64");
      const ext = bytes.subarray(0, 4).toString("hex") === "89504e47" ? "png" : "jpg";
      const filename = await saveBinary(bytes, input.outputDir, uniqueName("cloud", i, ext));
      outputs.push({ filename, kind: "image", width: input.width, height: input.height });
    } else if (item.url) {
      const filename = await saveFromUrl(item.url, input.outputDir, uniqueName("cloud", i, "png"), input.signal);
      outputs.push({ filename, kind: "image", width: input.width, height: input.height });
    }
    input.onProgress?.(Math.round(((i + 1) / data.length) * 90));
  }
  return outputs;
}

// ---------------------------------------------------------------- openai-images-edit
// multipart 改图：把参考图当 image 字段发过去（只支持单图，多家兼容实现的共同子集）。
async function runOpenAiImagesEdit(input: CloudRunInput): Promise<CloudRunOutput[]> {
  const { provider, model, prompt } = input;
  const refs = input.referenceImages ?? [];
  if (!refs.length) throw new CloudError("这个模型需要一张参考图（图生图）", 400);
  const form = new FormData();
  form.set("model", model.id);
  form.set("prompt", prompt);
  form.set("size", sizeOf(input));
  form.set("n", String(Math.max(1, Math.min(4, input.n ?? 1))));
  for (let i = 0; i < refs.length; i += 1) {
    const bytes = await loadLocalImage(refs[i]);
    // Buffer 的底层可能是 SharedArrayBuffer，Blob 只收 ArrayBuffer 视图，拷一份 Uint8Array。
    form.append("image", new Blob([new Uint8Array(bytes.data)], { type: bytes.mime }), bytes.name);
  }
  const res = await fetch(joinUrl(provider.baseUrl, "images/edits"), {
    method: "POST",
    headers: authHeaders(provider),
    body: form,
    signal: input.signal,
  });
  if (!res.ok) throw new CloudError(`云端改图失败 HTTP ${res.status}`, res.status, await readError(res));
  return collectOpenAiImages(await res.json(), input);
}

/** 参考图从本地 URL / data URL 取字节：云端要原始文件，不能给它一个 127.0.0.1 链接。 */
async function loadLocalImage(url: string): Promise<{ data: Buffer; mime: string; name: string }> {
  if (url.startsWith("data:")) {
    const match = /^data:([^;]+);base64,(.*)$/s.exec(url);
    if (!match) throw new CloudError("参考图 data URL 格式不对", 400);
    return { data: Buffer.from(match[2], "base64"), mime: match[1], name: `ref.${extFromMime(match[1], "png")}` };
  }
  const res = await fetch(url.startsWith("http") ? url : `http://127.0.0.1:${process.env.DAGUAHUB_PORT || 8765}${url}`);
  if (!res.ok) throw new CloudError(`读取参考图失败 HTTP ${res.status}`, res.status);
  const mime = res.headers.get("content-type") ?? "image/png";
  return { data: Buffer.from(await res.arrayBuffer()), mime, name: `ref.${extFromMime(mime, "png")}` };
}

// ---------------------------------------------------------------- ark-video
// 火山方舟视频：提交任务拿 id，然后轮询到 succeeded，再下载 video_url。
async function runArkVideo(input: CloudRunInput): Promise<CloudRunOutput[]> {
  const { provider, model, prompt } = input;
  const params = (model.params ?? {}) as { duration?: number; ratio?: string; fps?: number };
  // 方舟把比例/时长写成 prompt 后缀最稳（不同版本接口参数名换过几次）。
  const suffix: string[] = [];
  if (params.ratio) suffix.push(`--ratio ${params.ratio}`);
  if (params.duration) suffix.push(`--duration ${params.duration}`);
  if (params.fps) suffix.push(`--fps ${params.fps}`);
  if (input.referenceImages?.length) suffix.push(`--image_url ${input.referenceImages[0]}`);
  const text = suffix.length ? `${prompt} ${suffix.join(" ")}` : prompt;

  const submit = await fetch(joinUrl(provider.baseUrl, "contents/generations/tasks"), {
    method: "POST",
    headers: { ...authHeaders(provider), "Content-Type": "application/json" },
    body: JSON.stringify({ model: model.id, content: [{ type: "text", text }] }),
    signal: input.signal,
  });
  if (!submit.ok) throw new CloudError(`云端视频提交失败 HTTP ${submit.status}`, submit.status, await readError(submit));
  const created = (await submit.json()) as { id?: string };
  if (!created.id) throw new CloudError("云端视频没有返回任务 id", 502, JSON.stringify(created).slice(0, 300));
  input.onProgress?.(10, "已提交，等待出片");

  const deadline = Date.now() + 15 * 60 * 1000;
  let lastStatus = "";
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 5000));
    const poll = await fetch(joinUrl(provider.baseUrl, `contents/generations/tasks/${created.id}`), {
      headers: authHeaders(provider),
      signal: input.signal,
    });
    if (!poll.ok) throw new CloudError(`云端视频查询失败 HTTP ${poll.status}`, poll.status, await readError(poll));
    const task = (await poll.json()) as {
      status?: string;
      content?: { video_url?: string };
      error?: { message?: string };
    };
    lastStatus = task.status ?? "";
    if (lastStatus === "succeeded") {
      const videoUrl = task.content?.video_url;
      if (!videoUrl) throw new CloudError("云端视频成功但没有 video_url", 502, JSON.stringify(task).slice(0, 300));
      input.onProgress?.(85, "下载成片");
      const filename = await saveFromUrl(videoUrl, input.outputDir, uniqueName("cloud", 0, "mp4"), input.signal);
      input.onProgress?.(95);
      return [{ filename, kind: "video", width: input.width, height: input.height, duration: params.duration }];
    }
    if (lastStatus === "failed" || lastStatus === "cancelled") {
      throw new CloudError(`云端视频失败：${task.error?.message ?? lastStatus}`, 502, JSON.stringify(task).slice(0, 300));
    }
    input.onProgress?.(Math.min(80, 10 + Math.round((Date.now() - (deadline - 15 * 60 * 1000)) / 1000 / 3)), lastStatus || "排队中");
  }
  throw new CloudError(`云端视频超时（最后状态 ${lastStatus || "未知"}）`, 504);
}

/** 按模型协议分发。 */
export async function runCloudModel(input: CloudRunInput): Promise<CloudRunOutput[]> {
  switch (input.model.protocol) {
    case "openai-images":
      return runOpenAiImages(input);
    case "openai-images-edit":
      return runOpenAiImagesEdit(input);
    case "ark-video":
      return runArkVideo(input);
    default:
      throw new CloudError(`暂不支持的云端协议 ${String(input.model.protocol)}`, 400);
  }
}
