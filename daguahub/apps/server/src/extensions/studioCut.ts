import type { CutClip } from "@daguahub/core";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import type { FastifyInstance } from "fastify";
import { breezeTts, BREEZE_BASE_DEFAULT } from "./voices.js";
import { ffmpegBin } from "../ffmpeg.js";

/**
 * 成片台：把分镜已经生成出来的图/视频按镜序拼成一条成片（对齐导演大师的「成片」页）。
 *
 * - 素材来自 studio_shots.render_outputs 里的第一个 image/video 输出；
 * - 图片按镜头 duration_sec 定长（缺省 3 秒），视频保留自身时长；
 * - 统一缩放留边到目标画幅（默认 1024×1024 / 25fps），再无损拼接到 data/cuts/。
 *
 * 自用不加付费墙：只要 ffmpeg 可用就直接出片。
 */

interface ClipRow {
  id: string;
  shot_index: number;
  shot_size: string;
  duration_sec: number;
  dialogue: string;
  character_id: string;
  voice_id: string;
  render_status: string;
  render_outputs: string | null;
}

export type { CutClip };

interface VoiceRef {
  file: string;
  refText: string;
  instruction: string;
  name: string;
}

const IMAGE_EXT = new Set([".png", ".jpg", ".jpeg", ".webp", ".bmp"]);
const VIDEO_EXT = new Set([".mp4", ".webm", ".mov", ".mkv"]);

function runFfmpeg(bin: string, args: string[]): Promise<{ code: number; stderr: string }> {
  return new Promise(resolve => {
    const child = spawn(bin, args, { windowsHide: true });
    let stderr = "";
    child.stderr.on("data", chunk => {
      stderr += String(chunk);
      if (stderr.length > 20000) stderr = stderr.slice(-20000);
    });
    child.on("error", error => resolve({ code: -1, stderr: `${stderr}\n${String(error)}` }));
    child.on("close", code => resolve({ code: code ?? -1, stderr }));
  });
}

/** 从 render_outputs 里挑第一个可用的图/视频输出。 */
export function pickOutput(raw: string | null): { kind: "image" | "video"; filename: string; subfolder: string } | null {
  if (!raw) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!Array.isArray(parsed)) return null;
  for (const entry of parsed) {
    if (!entry || typeof entry !== "object") continue;
    const item = entry as { filename?: unknown; subfolder?: unknown; kind?: unknown };
    const filename = typeof item.filename === "string" ? item.filename : "";
    if (!filename) continue;
    const ext = path.extname(filename).toLowerCase();
    const kind = IMAGE_EXT.has(ext) ? "image" : VIDEO_EXT.has(ext) ? "video" : null;
    if (!kind) continue;
    return { kind, filename, subfolder: typeof item.subfolder === "string" ? item.subfolder : "" };
  }
  return null;
}

export interface CutAudioTrack {
  id: string;
  kind: "bgm" | "sfx";
  name: string;
  file: string;
  gainDb: number;
  startSec: number;
  loop: boolean;
  fadeIn: number;
  fadeOut: number;
}

/** 拼好的片子再过一遍混音：画面拷流，声音按增益/起点/淡入淡出叠加。抽出来便于单测。 */
export function buildMixArgs(input: {
  source: string;
  target: string;
  totalSeconds: number;
  hasVoice: boolean;
  tracks: Pick<CutAudioTrack, "kind" | "file" | "gainDb" | "startSec" | "loop" | "fadeIn" | "fadeOut">[];
}): string[] {
  const args = ["-y", "-i", input.source];
  for (const track of input.tracks) {
    if (track.loop || track.kind === "bgm") args.push("-stream_loop", "-1");
    args.push("-i", track.file);
  }
  const filters: string[] = [];
  let voiceLabel = input.hasVoice ? "0:a" : "";
  if (!voiceLabel) {
    // 没有台词时补一条静音当底，混音链路才统一。
    args.push("-f", "lavfi", "-t", String(input.totalSeconds), "-i", "anullsrc=channel_layout=stereo:sample_rate=48000");
    voiceLabel = `${input.tracks.length + 1}:a`;
  }
  filters.push(`[${voiceLabel}]aresample=48000,asetpts=PTS-STARTPTS,apad,atrim=duration=${input.totalSeconds}[voice]`);
  const labels = ["voice"];
  input.tracks.forEach((track, index) => {
    const span = Math.max(0.2, input.totalSeconds - Math.max(0, track.startSec));
    const fadeIn = Math.max(0, Math.min(track.fadeIn, span));
    const fadeOut = Math.max(0, Math.min(track.fadeOut, span));
    const gain = Number.isFinite(track.gainDb) ? track.gainDb : -12;
    let chain = `[${index + 1}:a]aresample=48000,atrim=duration=${span},asetpts=PTS-STARTPTS,volume=${gain}dB`;
    if (fadeIn > 0) chain += `,afade=t=in:d=${fadeIn}`;
    if (fadeOut > 0) chain += `,afade=t=out:st=${Math.max(0, span - fadeOut)}:d=${fadeOut}`;
    chain += `,adelay=${Math.round(Math.max(0, track.startSec) * 1000)}:all=1,apad,atrim=duration=${input.totalSeconds}[t${index}]`;
    filters.push(chain);
    labels.push(`t${index}`);
  });
  filters.push(`${labels.map(label => `[${label}]`).join("")}amix=inputs=${labels.length}:normalize=0,alimiter=limit=0.95:level=false[aout]`);
  args.push(
    "-filter_complex", filters.join(";"),
    "-map", "0:v", "-map", "[aout]",
    "-c:v", "copy",
    "-c:a", "aac", "-ar", "48000", "-ac", "2",
    "-shortest", "-movflags", "+faststart",
    input.target,
  );
  return args;
}

export function registerStudioCut(
  app: FastifyInstance,
  db: DatabaseSync,
  options: { dataDir: string; comfyUrl?: string; audioTracks?: (projectId: string) => CutAudioTrack[] },
): void {
  const cutsDir = path.join(options.dataDir, "cuts");
  mkdirSync(cutsDir, { recursive: true });
  const comfyBase = (options.comfyUrl ?? process.env.DAGUAHUB_COMFY_URL ?? process.env.COMFY_URL ?? "http://127.0.0.1:8188").replace(/\/+$/, "");
  const breezeBase = (process.env.DAGUAHUB_BREEZE_URL ?? BREEZE_BASE_DEFAULT).replace(/\/+$/, "");

  const projectExists = (id: string): boolean => Boolean(db.prepare("SELECT id FROM studio_projects WHERE id = ?").get(id));

  const loadClips = (projectId: string, episodeId: string): CutClip[] => {
    const rows = db
      .prepare(
        "SELECT id, shot_index, shot_size, duration_sec, dialogue, character_id, voice_id, render_status, render_outputs FROM studio_shots WHERE project_id = ? AND episode_id = ? ORDER BY shot_index ASC",
      )
      .all(projectId, episodeId) as unknown as ClipRow[];
    const clips: CutClip[] = [];
    for (const row of rows) {
      const picked = pickOutput(row.render_outputs ?? null);
      if (!picked) continue;
      const duration = Number(row.duration_sec ?? 0);
      clips.push({
        shotId: String(row.id),
        index: Number(row.shot_index ?? 0),
        shotSize: String(row.shot_size ?? ""),
        kind: picked.kind,
        filename: picked.filename,
        subfolder: picked.subfolder,
        seconds: picked.kind === "image" ? (duration > 0 ? duration : 3) : Math.max(0, duration),
        dialogue: String(row.dialogue ?? ""),
        characterId: String(row.character_id ?? ""),
        voiceId: String(row.voice_id ?? ""),
      });
    }
    return clips;
  };

  /** 这一镜该用哪条音色：先看钉选，再退到该角色最新一条。 */
  const voiceForShot = (clip: CutClip): VoiceRef | null => {
    const picked = clip.voiceId.trim();
    const characterId = clip.characterId.trim();
    if (!picked && !characterId) return null;
    const sql = picked
      ? "SELECT file_path, ref_text, design_text, name FROM character_voices WHERE id = ? LIMIT 1"
      : "SELECT file_path, ref_text, design_text, name FROM character_voices WHERE character_id = ? ORDER BY created_at DESC LIMIT 1";
    const row = db.prepare(sql).get(picked || characterId) as
      | { file_path?: string; ref_text?: string; design_text?: string; name?: string }
      | undefined;
    if (!row?.file_path || !existsSync(row.file_path)) return null;
    return {
      file: row.file_path,
      refText: String(row.ref_text ?? ""),
      instruction: String(row.design_text ?? ""),
      name: String(row.name ?? ""),
    };
  };

  app.get<{ Params: { id: string }; Querystring: { episodeId?: string } }>(
    "/api/studio/projects/:id/cut",
    async (request, reply) => {
      const projectId = request.params.id;
      if (!projectExists(projectId)) return reply.code(404).send({ error: "项目不存在" });
      const episodeId = typeof request.query?.episodeId === "string" ? request.query.episodeId : "";
      const total = Number(
        (db
          .prepare("SELECT COUNT(*) AS n FROM studio_shots WHERE project_id = ? AND episode_id = ?")
          .get(projectId, episodeId) as { n?: number } | undefined)?.n ?? 0,
      );
      const clips = loadClips(projectId, episodeId);
      const seconds = clips.reduce((sum, clip) => sum + clip.seconds, 0);
      const existing = existsSync(path.join(cutsDir, `${projectId}${episodeId ? `-${episodeId}` : ""}.mp4`))
        ? `/api/cuts/${projectId}${episodeId ? `-${episodeId}` : ""}.mp4`
        : "";
      return {
        episodeId,
        total,
        ready: clips.length,
        missing: Math.max(0, total - clips.length),
        seconds: Math.round(seconds * 10) / 10,
        clips,
        existing,
        ffmpeg: ffmpegBin(),
      };
    },
  );

  app.post<{
    Params: { id: string };
    Body: { episodeId?: unknown; width?: unknown; height?: unknown; fps?: unknown; withAudio?: unknown };
  }>("/api/studio/projects/:id/cut", async (request, reply) => {
    const projectId = request.params.id;
    if (!projectExists(projectId)) return reply.code(404).send({ error: "项目不存在" });
    const body = request.body ?? {};
    const episodeId = typeof body.episodeId === "string" ? body.episodeId : "";
    const withAudio = body.withAudio !== false;
    const clips = loadClips(projectId, episodeId);
    if (clips.length === 0) return reply.code(400).send({ error: "这些镜头还没有生成任何图或视频，先在分镜板逐镜生成" });

    const width = Math.max(256, Math.min(2048, Math.round(Number(body.width ?? 1024)) || 1024));
    const height = Math.max(256, Math.min(2048, Math.round(Number(body.height ?? 1024)) || 1024));
    const fps = Math.max(12, Math.min(60, Math.round(Number(body.fps ?? 25)) || 25));

    const bin = ffmpegBin();
    const tmp = path.join(cutsDir, `.tmp-${Date.now()}`);
    mkdirSync(tmp, { recursive: true });
    const warnings: string[] = [];
    let voiced = 0;
    try {
      const normalized: string[] = [];
      for (const clip of clips) {
        const ext = path.extname(clip.filename).toLowerCase() || ".bin";
        const source = path.join(tmp, `src-${clip.index}${ext}`);
        const query = new URLSearchParams({ filename: clip.filename, subfolder: clip.subfolder, type: "output" });
        const response = await fetch(`${comfyBase}/view?${query.toString()}`, { signal: AbortSignal.timeout(60_000) });
        if (!response.ok) return reply.code(502).send({ error: `取回素材失败：${clip.filename}（HTTP ${response.status}）` });
        writeFileSync(source, Buffer.from(await response.arrayBuffer()));

        // 有台词又有音色时，顺手把这一句合成出来贴到该镜上。
        let wavPath = "";
        if (withAudio && clip.dialogue.trim()) {
          const voice = voiceForShot(clip);
          if (voice) {
            try {
              const { buffer } = await breezeTts(breezeBase, {
                text: clip.dialogue.trim(),
                instruction: voice.instruction || undefined,
                seed: 42,
                refAudio: voice.refText ? voice.file : undefined,
                refText: voice.refText || undefined,
              });
              wavPath = path.join(tmp, `line-${clip.index}.wav`);
              writeFileSync(wavPath, buffer);
              voiced += 1;
            } catch (cause) {
              warnings.push(`第 ${clip.index + 1} 镜配音失败：${(cause as Error).message}`);
            }
          }
        }

        const target = path.join(tmp, `norm-${clip.index}.mp4`);
        const scale = `scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2,setsar=1`;
        const videoArgs = clip.kind === "image" ? ["-loop", "1", "-t", String(clip.seconds), "-i", source] : ["-i", source];
        const args = wavPath
          ? [
              "-y",
              ...videoArgs,
              "-i",
              wavPath,
              "-vf",
              scale,
              "-r",
              String(fps),
              "-c:v",
              "libx264",
              "-preset",
              "veryfast",
              "-pix_fmt",
              "yuv420p",
              "-af",
              "apad",
              "-c:a",
              "aac",
              "-ar",
              "48000",
              "-ac",
              "2",
              "-shortest",
              target,
            ]
          : [
              "-y",
              ...videoArgs,
              "-vf",
              scale,
              "-r",
              String(fps),
              "-c:v",
              "libx264",
              "-preset",
              "veryfast",
              "-pix_fmt",
              "yuv420p",
              "-an",
              target,
            ];
        const result = await runFfmpeg(bin, args);
        if (result.code !== 0 || !existsSync(target)) {
          return reply.code(500).send({ error: `规范化第 ${clip.index + 1} 镜失败`, detail: result.stderr.slice(-1200) });
        }
        normalized.push(target);
      }

      const listFile = path.join(tmp, "list.txt");
      writeFileSync(listFile, normalized.map(file => `file '${file.replace(/\\/g, "/")}'`).join("\n"), "utf8");
      const name = `${projectId}${episodeId ? `-${episodeId}` : ""}.mp4`;
      const output = path.join(cutsDir, name);
      const concat = await runFfmpeg(bin, ["-y", "-f", "concat", "-safe", "0", "-i", listFile, "-c", "copy", output]);
      if (concat.code !== 0) {
        const reencode = await runFfmpeg(bin, ["-y", "-f", "concat", "-safe", "0", "-i", listFile, "-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p", "-an", output]);
        if (reencode.code !== 0) return reply.code(500).send({ error: "拼接失败", detail: reencode.stderr.slice(-1200) });
      }

      const bytes0 = statSync(output).size;
      const totalSeconds = clips.reduce((sum, clip) => sum + clip.seconds, 0);

      // 项目音轨（BGM / 音效）：拼好的片子再过一遍混音，画面直接拷流不重编码。
      const tracks = options.audioTracks ? options.audioTracks(projectId) : [];
      let mixedTracks = 0;
      if (tracks.length) {
        const mixedFile = path.join(tmp, "mixed.mp4");
        const args = buildMixArgs({ source: output, target: mixedFile, totalSeconds, hasVoice: voiced > 0, tracks });
        const mix = await runFfmpeg(bin, args);
        if (mix.code === 0 && existsSync(mixedFile)) {
          writeFileSync(output, readFileSync(mixedFile));
          mixedTracks = tracks.length;
        } else {
          warnings.push(`音轨混音失败，已保留原声成片：${mix.stderr.slice(-300)}`);
        }
      }

      const bytes = statSync(output).size || bytes0;
      const seconds = Math.round(totalSeconds * 10) / 10;
      return { ok: true, file: name, url: `/api/cuts/${name}`, clips: clips.length, bytes, seconds, width, height, fps, ffmpeg: bin, voiced, mixedTracks, warnings };
    } finally {
      try {
        rmSync(tmp, { recursive: true, force: true });
      } catch {
        /* 临时目录清不掉也不影响成片 */
      }
    }
  });

  app.get<{ Params: { name: string } }>("/api/cuts/:name", async (request, reply) => {
    const name = path.basename(decodeURIComponent(request.params.name));
    const file = path.join(cutsDir, name);
    if (!file.startsWith(cutsDir) || !existsSync(file)) return reply.code(404).send({ error: "成片不存在" });
    const size = statSync(file).size;
    // 支持 Range：<video> 拖动进度条、Safari/Edge 的媒体栈都靠 206 才知道能不能 seek。
    const range = String(request.headers.range ?? "");
    const match = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
    if (match) {
      const startRaw = match[1];
      const endRaw = match[2];
      let start = startRaw ? Number(startRaw) : 0;
      let end = endRaw ? Number(endRaw) : size - 1;
      if (!startRaw && endRaw) {
        // "bytes=-500" 表示最后 500 字节
        start = Math.max(0, size - Number(endRaw));
        end = size - 1;
      }
      if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= size) {
        return reply.code(416).header("content-range", `bytes */${size}`).send({ error: "Range 越界" });
      }
      end = Math.min(end, size - 1);
      const length = end - start + 1;
      return reply
        .code(206)
        .header("content-type", "video/mp4")
        .header("accept-ranges", "bytes")
        .header("content-range", `bytes ${start}-${end}/${size}`)
        .header("content-length", String(length))
        .header("cache-control", "no-store")
        .send(readFileSync(file).subarray(start, end + 1));
    }
    return reply
      .header("content-type", "video/mp4")
      .header("accept-ranges", "bytes")
      .header("content-length", String(size))
      .header("cache-control", "no-store")
      .send(readFileSync(file));
  });
}
