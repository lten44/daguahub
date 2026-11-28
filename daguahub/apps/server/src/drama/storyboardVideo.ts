import type { FastifyInstance } from "fastify";
import { createWriteStream, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { rm, unlink } from "node:fs/promises";
import { pipeline } from "node:stream/promises";
import path from "node:path";
import { directorWritingGuidance } from "@daguahub/core";
import { runCapture, runCurl } from "../exec.js";
import { readRewriteSettings, type StoredRewriteSettings as RewriteSettings } from "../extensions/rewrite.js";

/**
 * 分镜拉片域：上传视频 → ffmpeg 场景切分抽帧 → （可选）DeepSeek 视觉逐镜描述。
 * 路由前缀保持原样：/api/storyboard/reference、/api/storyboard/analyze、/api/storyboard/vision。
 * 静态目录（ref-frames / files）仍由 index.ts 挂，这里只搬路由与分析逻辑。
 */

export interface StoryboardVideoOptions {
  /** data 根：视觉临时帧目录放它下面的 tmp/ */
  dataDir: string;
  /** data/storyboard：上传视频与分镜 JSON 的落地根 */
  storyboardDir: string;
  /** data/ref-cat-office：内置参考分镜 */
  referenceStoryboardDir: string;
  /** data/rewrite-settings.json：视觉模型沿用当前生效的文本模型配置 */
  settingsPath: string;
}

interface StoryboardShotResult {
  index: number;
  start: number;
  end: number;
  duration: number;
  frameUrl: string;
  shotSize: string;
  camera: string;
  action: string;
  promptImage: string;
  promptVideo: string;
}

interface VisionShotInput {
  index: number;
  start?: number;
  end?: number;
  frameUrl?: string;
  action?: string;
  shotSize?: string;
}

interface VisionShotResult {
  index: number;
  description?: string;
  shot_size?: string;
  camera_angle?: string;
  camera_move?: string;
  transition?: string;
  characters?: string | string[];
  scene?: string;
  props?: string | string[];
  lighting?: string;
  color?: string;
  narrative_role?: string;
  image_prompt?: string;
  video_prompt?: string;
  confidence?: number;
}

export function registerStoryboardVideo(app: FastifyInstance, options: StoryboardVideoOptions): void {
  const dataDir = options.dataDir;
  const storyboardDir = options.storyboardDir;
  const referenceStoryboardDir = options.referenceStoryboardDir;

  async function probeVideo(file: string) {
    const { stdout } = await runCapture("ffprobe", [
      "-v",
      "error",
      "-print_format",
      "json",
      "-show_format",
      "-show_streams",
      file,
    ]);
    const parsed = JSON.parse(stdout) as {
      format?: { duration?: string };
      streams?: { codec_type?: string; width?: number; height?: number; r_frame_rate?: string }[];
    };
    const stream = parsed.streams?.find((item) => item.codec_type === "video");
    const [num, den] = (stream?.r_frame_rate ?? "24/1").split("/").map(Number);
    return {
      duration: Number(parsed.format?.duration ?? 0),
      width: stream?.width ?? 1080,
      height: stream?.height ?? 1920,
      fps: den ? num / den : 24,
    };
  }

  function cutTimesFromStderr(stderr: string, duration: number): number[] {
    const raw: number[] = [];
    for (const match of stderr.matchAll(/pts_time:([0-9]+(?:\.[0-9]+)?)/g)) {
      raw.push(Number(match[1]));
    }
    const cleaned = [0];
    for (const time of raw.sort((a, b) => a - b)) {
      if (time > 0 && time < duration && time - cleaned[cleaned.length - 1] >= 0.45) {
        cleaned.push(time);
      }
    }
    if (duration - cleaned[cleaned.length - 1] < 0.12) cleaned.pop();
    cleaned.push(duration);
    return cleaned;
  }

  function fallbackCutTimes(duration: number): number[] {
    const times = [0];
    for (let time = 2; time < duration; time += 2) times.push(time);
    times.push(duration);
    return times;
  }

  async function analyzeStoryboardVideo(file: string, id: string) {
    const info = await probeVideo(file);
    let stderr = "";
    try {
      const captured = await runCapture("ffmpeg", [
        "-hide_banner",
        "-loglevel",
        "info",
        "-i",
        file,
        "-an",
        "-vf",
        "select='gt(scene,0.30)',showinfo",
        "-f",
        "null",
        "-",
      ]);
      stderr = captured.stderr;
    } catch {
      stderr = "";
    }
    let cuts = cutTimesFromStderr(stderr, info.duration);
    if (cuts.length < 3) cuts = fallbackCutTimes(info.duration);
    const maxShots = 40;
    if (cuts.length > maxShots + 1) {
      const step = (cuts.length - 1) / maxShots;
      cuts = Array.from({ length: maxShots + 1 }, (_, index) =>
        cuts[Math.min(cuts.length - 1, Math.round(index * step))],
      );
    }
    const framesDir = path.join(storyboardDir, id, "frames");
    mkdirSync(framesDir, { recursive: true });
    const shots: StoryboardShotResult[] = [];
    for (let index = 0; index < cuts.length - 1; index += 1) {
      const start = cuts[index];
      const end = cuts[index + 1];
      const duration = Math.max(0.2, end - start);
      const midpoint = start + duration / 2;
      const frameName = `shot-${String(index + 1).padStart(3, "0")}.jpg`;
      try {
        await runCapture("ffmpeg", [
          "-hide_banner",
          "-loglevel",
          "error",
          "-ss",
          midpoint.toFixed(3),
          "-i",
          file,
          "-frames:v",
          "1",
          "-vf",
          "scale=360:-2",
          "-q:v",
          "4",
          "-y",
          path.join(framesDir, frameName),
        ]);
      } catch {
        // Skip a frame that cannot be extracted; the shot still keeps timing.
      }
      shots.push({
        index: index + 1,
        start,
        end,
        duration,
        frameUrl: `/api/storyboard/files/${id}/frames/${frameName}`,
        shotSize: "待分析",
        camera: "待分析",
        action: "自动切镜结果，请补充画面描述。",
        promptImage: "",
        promptVideo: "",
      });
    }
    const storyboard = {
      id,
      title: path.basename(file),
      source: {
        file,
        duration: info.duration,
        width: info.width,
        height: info.height,
        fps: info.fps,
      },
      format: { aspect: info.width > info.height ? "16:9" : "9:16", fps: info.fps },
      shots,
      createdAt: Date.now(),
      analyzer: "ffmpeg-scene-detect",
    };
    writeFileSync(
      path.join(storyboardDir, id, "storyboard.json"),
      JSON.stringify(storyboard, null, 2),
      "utf8",
    );
    return storyboard;
  }

  function storyboardFrameSource(url: string): string | null {
    if (url.startsWith("data:image/")) return url;
    const refPrefix = "/api/storyboard/ref-frames/";
    if (url.startsWith(refPrefix)) {
      const name = path.basename(url.slice(refPrefix.length));
      return path.join(referenceStoryboardDir, "frames", name);
    }
    const filePrefix = "/api/storyboard/files/";
    if (url.startsWith(filePrefix)) {
      const relative = decodeURIComponent(url.slice(filePrefix.length)).replace(/\\/g, "/");
      const root = path.resolve(storyboardDir);
      const target = path.resolve(root, relative);
      if (target !== root && !target.startsWith(`${root}${path.sep}`)) return null;
      return target;
    }
    return null;
  }

  function imageDataUrl(file: string): string | null {
    try {
      if (!existsSync(file)) return null;
      const info = statSync(file);
      if (info.size > 8 * 1024 * 1024) return null;
      const ext = path.extname(file).toLowerCase();
      const mime =
        ext === ".png" ? "image/png" : ext === ".webp" ? "image/webp" : "image/jpeg";
      return `data:${mime};base64,${readFileSync(file).toString("base64")}`;
    } catch {
      return null;
    }
  }

  function storyboardSourceFile(storyboardId: string | undefined): string | null {
    if (!storyboardId) return null;
    try {
      let manifestPath: string;
      if (storyboardId === "reference") {
        manifestPath = path.join(referenceStoryboardDir, "storyboard.json");
      } else {
        if (!/^[a-zA-Z0-9-]+$/.test(storyboardId)) return null;
        manifestPath = path.join(storyboardDir, storyboardId, "storyboard.json");
      }
      if (!existsSync(manifestPath)) return null;
      const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as {
        source?: { file?: string };
      };
      const file = manifest.source?.file;
      if (file && existsSync(file)) return file;
      // Uploaded analyzer stores source next to the manifest when file metadata is absent.
      const dir = path.dirname(manifestPath);
      for (const ext of [".mp4", ".mov", ".webm", ".mkv"]) {
        const candidate = path.join(dir, `source${ext}`);
        if (existsSync(candidate)) return candidate;
      }
    } catch {
      return null;
    }
    return null;
  }

  async function frameDataAt(
    source: string,
    time: number,
    target: string,
  ): Promise<string | null> {
    try {
      await runCapture("ffmpeg", [
        "-hide_banner",
        "-loglevel",
        "error",
        "-ss",
        Math.max(0, time).toFixed(3),
        "-i",
        source,
        "-frames:v",
        "1",
        "-vf",
        "scale=720:-2",
        "-q:v",
        "4",
        "-y",
        target,
      ]);
      const info = statSync(target);
      if (info.size > 8 * 1024 * 1024) return null;
      return `data:image/jpeg;base64,${readFileSync(target).toString("base64")}`;
    } catch {
      return null;
    }
  }

  async function deepSeekVisionBatch(
    batch: VisionShotInput[],
    settings: Required<Pick<RewriteSettings, "apiKey">> & RewriteSettings,
    sourceFile?: string | null,
  ): Promise<{ results: VisionShotResult[]; usage: unknown }> {
    const content: Record<string, unknown>[] = [];
    const instructions =
      "你是短视频拉片导演。输入是按顺序排列的镜头截图，每张图前有镜号和时间。\n" +
      "请逐镜输出一个 JSON 数组，不要 markdown，不要解释。每项字段：\n" +
      "index, description, shot_size, camera_angle, camera_move, transition, characters, scene, props, lighting, color, narrative_role, image_prompt, video_prompt, confidence。\n" +
      "description 用中文；characters/props 可以是字符串数组；image_prompt/video_prompt 用英文；confidence 0-1。\n" +
      "只描述看得到的，不要编造。如果只能看到一张静帧，无法确定的运镜写“无法判断”。\n" + directorWritingGuidance("analysis");
    content.push({ type: "text", text: instructions });
    const frameDir = path.join(dataDir, "tmp", `vision-frames-${crypto.randomUUID()}`);
    mkdirSync(frameDir, { recursive: true });
    try {
      for (const shot of batch) {
        content.push({
          type: "text",
          text: `镜头 ${shot.index} | ${Number(shot.start ?? 0).toFixed(2)}-${Number(shot.end ?? 0).toFixed(2)}s${shot.shotSize ? ` | ${shot.shotSize}` : ""}`,
        });
        const start = Number(shot.start ?? 0);
        const end = Number(shot.end ?? start + 1);
        const duration = Math.max(0.2, end - start);
        const moments = [start + duration * 0.18, start + duration * 0.5, end - duration * 0.18];
        const frames: string[] = [];
        if (sourceFile) {
          for (let index = 0; index < moments.length; index += 1) {
            const dataUrl = await frameDataAt(
              sourceFile,
              moments[index],
              path.join(frameDir, `shot-${shot.index}-${index}.jpg`),
            );
            if (dataUrl) frames.push(dataUrl);
          }
        }
        if (!frames.length && shot.frameUrl) {
          const source = storyboardFrameSource(shot.frameUrl);
          const dataUrl = source?.startsWith("data:image/")
            ? source
            : source
              ? imageDataUrl(source)
              : null;
          if (dataUrl) frames.push(dataUrl);
        }
        for (const dataUrl of frames) {
          content.push({ type: "image_url", image_url: { url: dataUrl } });
        }
      }
    } finally {
      await rm(frameDir, { recursive: true, force: true }).catch(() => undefined);
    }
    const body = {
      model: settings.model ?? "deepseek-flash",
      messages: [{ role: "user", content }],
      temperature: 0.2,
      max_tokens: 8000,
    };
    const tmpDir = path.join(dataDir, "tmp");
    mkdirSync(tmpDir, { recursive: true });
    const bodyFile = path.join(tmpDir, `vision-${crypto.randomUUID()}.json`);
    writeFileSync(bodyFile, JSON.stringify(body), "utf8");
    const baseUrl = (settings.baseUrl ?? "https://api.deepseek.com/v1").replace(/\/+$/, "");
    const proxy = settings.proxy ?? process.env.DEEPSEEK_PROXY ?? process.env.HTTPS_PROXY ?? "";
    const args = [
      "-sS",
      "--max-time",
      "240",
      "-H",
      "Content-Type: application/json",
      "-H",
      `Authorization: Bearer ${settings.apiKey}`,
    ];
    if (proxy) args.push("-x", proxy);
    args.push("--data-binary", `@${bodyFile}`, `${baseUrl}/chat/completions`);
    try {
      const response = await runCurl(args);
      if (response.code !== 0) {
        throw new Error(response.stderr.slice(0, 1000) || `curl exit ${response.code}`);
      }
      let payload: {
        choices?: { message?: { content?: string } }[];
        usage?: unknown;
        error?: { message?: string };
      };
      try {
        payload = JSON.parse(response.stdout);
      } catch {
        throw new Error(`DeepSeek returned non-JSON: ${response.stdout.slice(0, 500)}`);
      }
      if (payload.error?.message) throw new Error(payload.error.message);
      const text = payload.choices?.[0]?.message?.content?.trim() ?? "";
      if (!text) {
        throw new Error("DeepSeek returned empty content; try a larger max_tokens.");
      }
      const cleaned = text.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
      const start = cleaned.indexOf("[");
      const end = cleaned.lastIndexOf("]");
      if (start < 0 || end < start) throw new Error(`DeepSeek did not return JSON: ${cleaned.slice(0, 300)}`);
      const results = JSON.parse(cleaned.slice(start, end + 1)) as VisionShotResult[];
      return { results, usage: payload.usage };
    } finally {
      await unlink(bodyFile).catch(() => undefined);
    }
  }

  app.get("/api/storyboard/reference", async (_request, reply) => {
    const file = path.join(referenceStoryboardDir, "storyboard.json");
    if (!existsSync(file)) {
      return reply.code(404).send({ error: "reference storyboard not found" });
    }
    const storyboard = JSON.parse(readFileSync(file, "utf8")) as {
      shots?: { index: number; start: number; frameUrl?: string }[];
    };
    const frameTimes = [0.7, 2.1, 4.2, 6.9, 9.0, 11.3, 13.3, 14.4, 15.2, 16.2, 17.2, 18.4, 20.0];
    (storyboard as { id?: string }).id = "reference";
    storyboard.shots = (storyboard.shots ?? []).map((shot, index) => ({
      ...shot,
      frameUrl:
        shot.frameUrl ??
        `/api/storyboard/ref-frames/shot-${frameTimes[index]?.toFixed(1).padStart(4, "0") ?? "00.7"}.jpg`,
    }));
    return storyboard;
  });

  app.post("/api/storyboard/analyze", async (request, reply) => {
    const file = await request.file();
    if (!file) return reply.code(400).send({ error: "video is required" });
    const ext = path.extname(file.filename).toLowerCase();
    if (![".mp4", ".mov", ".webm", ".mkv"].includes(ext)) {
      file.file.resume();
      return reply.code(415).send({ error: "unsupported video type" });
    }
    const id = crypto.randomUUID();
    const dir = path.join(storyboardDir, id);
    mkdirSync(dir, { recursive: true });
    const target = path.join(dir, `source${ext}`);
    try {
      await pipeline(file.file, createWriteStream(target));
      if (file.file.truncated) {
        await unlink(target).catch(() => undefined);
        return reply.code(413).send({ error: "video is too large" });
      }
      const storyboard = await analyzeStoryboardVideo(target, id);
      storyboard.title = file.filename;
      return storyboard;
    } catch (error) {
      return reply.code(500).send({ error: String(error) });
    }
  });

  app.post<{ Body: { shots?: VisionShotInput[]; storyboardId?: string } }>(
    "/api/storyboard/vision",
    async (request, reply) => {
      const shots = Array.isArray(request.body?.shots) ? request.body.shots : [];
      const sourceFile = storyboardSourceFile(request.body?.storyboardId);
      if (!shots.length) return reply.code(400).send({ error: "shots are required" });
      if (shots.length > 30) return reply.code(400).send({ error: "too many shots" });
      const settings = readRewriteSettings(options.settingsPath);
      const apiKey = settings.apiKey ?? process.env.DEEPSEEK_API_KEY;
      if (!apiKey) {
        return reply.code(501).send({ error: "DeepSeek API Key 未设置，请先在 AI 扩写设置里填写。" });
      }
      const results: VisionShotResult[] = [];
      let usage: unknown = null;
      try {
        const batchSize = sourceFile ? 2 : 3;
        for (let offset = 0; offset < shots.length; offset += batchSize) {
          const batch = shots.slice(offset, offset + batchSize);
          const response = await deepSeekVisionBatch(
            batch,
            { ...settings, apiKey },
            sourceFile,
          );
          results.push(...response.results);
          usage = response.usage;
        }
        return { shots: results, usage };
      } catch (error) {
        return reply.code(502).send({ error: String(error) });
      }
    },
  );
}
