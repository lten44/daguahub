import type { FastifyInstance } from "fastify";
import path from "node:path";
import type { EditorCapabilities, EditorBeats, EditorWaveform } from "@daguahub/core";
import { detectHardware, hardwareTier, tierLabel } from "../extensions/modelHub.js";
import { ffmpegBin, runFfmpeg } from "../ffmpeg.js";
import { analyzeBeats } from "./beats.js";

export { ffmpegBin };

/**
 * 解码成单声道 8k s16le PCM：波形与拍点分析共用一次解码逻辑，
 * 避免两条路由各写一遍 ffmpeg 参数、以后改采样率漏改一处。
 */
export async function decodePcm(local: string): Promise<{ samples: Int16Array } | null> {
  const result = await runFfmpegCapture(
    ffmpegBin(),
    ["-v", "error", "-i", local, "-ac", "1", "-ar", "8000", "-f", "s16le", "-"],
    true,
    120_000,
  );
  if (result.code !== 0 || result.stdout.length < 2) return null;
  const samples = new Int16Array(result.stdout.buffer, result.stdout.byteOffset, Math.floor(result.stdout.length / 2));
  return { samples };
}

export interface EditorMediaOptions {
  generatedDir: string;
  assetsDir: string;
  catalogDir: string;
  ffmpeg?: string;
}

/** 兼容旧的调用形状：内部统一转给 ../ffmpeg.ts。 */
export function runFfmpegCapture(bin: string, args: string[], collectStdout: boolean, timeoutMs = 120_000): Promise<{ code: number; stdout: Buffer; stderr: string }> {
  return runFfmpeg(args, { bin, collectStdout, timeoutMs });
}

/** 把前端 URL 反解成本地文件；只允许落在三个受控目录里，防目录穿越。 */
export function resolveUrlToFile(url: string, options: EditorMediaOptions): string | null {
  try {
    if (url.startsWith("/api/assets/")) {
      const rel = decodeURIComponent(url.slice("/api/assets/".length).split("?")[0]);
      return safeJoin(options.assetsDir, rel);
    }
    const parsed = new URL(url, "http://local");
    if (parsed.pathname === "/api/library/file") {
      const rel = parsed.searchParams.get("path") ?? "";
      return safeJoin(options.generatedDir, rel);
    }
    if (parsed.pathname === "/api/catalog/file") {
      const rel = parsed.searchParams.get("path") ?? "";
      return safeJoin(options.catalogDir, rel);
    }
  } catch {
    return null;
  }
  return null;
}

function safeJoin(root: string, rel: string): string | null {
  if (!rel || rel.includes("\0")) return null;
  const resolved = path.resolve(root, rel);
  const normalizedRoot = path.resolve(root);
  return resolved === normalizedRoot || resolved.startsWith(normalizedRoot + path.sep) ? resolved : null;
}

export function registerEditorMedia(app: FastifyInstance, options: EditorMediaOptions): void {
  // 能力面板：这台机器能剪多大/多长，和模型中心同一套硬件探测，不另起一份。
  app.get("/api/editor/capabilities", async () => {
    const hardware = detectHardware();
    const vram = hardware.vramMiB ?? null;
    const tier = hardwareTier(vram ?? 0);
    const maxSeconds = tier === "cpu" ? 8 : tier === "basic" ? 10 : tier === "standard" ? 15 : 30;
    const capabilities: EditorCapabilities = {
      fps: 24,
      maxSeconds,
      maxTracks: 7,
      resolutions: [
        { width: 1344, height: 768, label: "16:9 标准" },
        { width: 768, height: 1344, label: "9:16 竖屏" },
        { width: 1024, height: 1024, label: "1:1 方图" },
      ],
      vramMiB: vram,
      tier,
      note: `${tierLabel(tier)}：单段最长约 ${maxSeconds} 秒；多段按帧拼接不受此限`,
    };
    return capabilities;
  });

  // 拍点分析：解码成 8k 单声道 PCM，交给 beats.ts 的纯函数估 BPM；量不出就明说。
  app.get("/api/editor/beats", async request => {
    const { file } = request.query as { file?: string };
    if (!file) return { bpm: null, grid: [], hits: [], note: "缺少 file 参数" } satisfies EditorBeats;
    const local = resolveUrlToFile(file, options);
    if (!local) return { bpm: null, grid: [], hits: [], note: "file 参数无法解析成工作台内的文件" } satisfies EditorBeats;
    const decoded = await decodePcm(local);
    if (!decoded) return { bpm: null, grid: [], hits: [], note: "音频解码失败，可能是无音轨的视频" } satisfies EditorBeats;
    return analyzeBeats(decoded.samples, 8000, decoded.samples.length / 8000);
  });

  // 波形：ffmpeg 解码成单声道 8k PCM，再降采样成 0..1 峰值。
  app.get("/api/editor/waveform", async (request, reply) => {
    const { file, points } = request.query as { file?: string; points?: string };
    if (!file) return reply.code(400).send({ error: "file is required" });
    const local = resolveUrlToFile(file, options);
    if (!local) return reply.code(400).send({ error: "file url not resolvable" });
    const goal = Math.min(2000, Math.max(64, Number(points) || 400));
    const decoded = await decodePcm(local);
    if (!decoded) return reply.code(422).send({ error: "decode failed" });
    const samples = decoded.samples;
    const bucket = Math.max(1, Math.floor(samples.length / goal));
    const peaks: number[] = [];
    for (let i = 0; i < samples.length; i += bucket) {
      let peak = 0;
      const end = Math.min(samples.length, i + bucket);
      for (let j = i; j < end; j++) peak = Math.max(peak, Math.abs(samples[j]));
      peaks.push(Math.min(1, peak / 32768));
    }
    const waveform: EditorWaveform = { peaks, duration: samples.length / 8000 };
    return waveform;
  });
}
