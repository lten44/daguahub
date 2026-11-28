import { createHash } from "node:crypto";
import { rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { FilmEnhancementChunk, FilmEnhancementState, JobOutput } from "@daguahub/core";
import { relayVsrX2 } from "@daguahub/core";
import { z } from "zod";
import { probeDeliveryVideo, runMediaTool } from "./videoDelivery.js";

export class FilmEnhancementError extends Error {}

const output = z.object({ filename: z.string(), subfolder: z.string(), type: z.string(), url: z.string(),
  kind: z.enum(["image", "video", "audio"]).optional(), width: z.number().optional(), height: z.number().optional(),
  duration: z.number().optional(), fps: z.number().optional(), frameCount: z.number().optional() });
export const filmEnhancementSchema = z.object({ sourceId: z.string(), sourceUrl: z.string(), sourceSha256: z.string().regex(/^[a-f0-9]{64}$/),
  width: z.number().int().positive(), height: z.number().int().positive(), fps: z.literal(24), frameCount: z.number().int().positive(), duration: z.number().positive(), hasAudio: z.boolean(),
  chunks: z.array(z.object({ start: z.number().int().nonnegative(), end: z.number().int().positive(), inputStart: z.number().int().nonnegative(), inputEnd: z.number().int().positive(),
    requestId: z.string(), phase: z.enum(["pending", "submitting", "waiting", "ready"]), inputUrl: z.string().optional(), jobId: z.string().optional(), output: output.optional(),
    attempts: z.array(z.object({ requestId: z.string(), jobId: z.string(), status: z.string() })).optional() })) });

export async function mediaSha256(file: string): Promise<string> {
  // Stream the final film instead of loading the whole file into Hub memory.
  const { createReadStream } = await import("node:fs");
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest("hex");
}

/** 60 output frames, 45 preceding context frames and the next keyframe, <=106 input frames. */
export function planFilmChunks(frameCount: number, id: string): FilmEnhancementChunk[] {
  if (!Number.isSafeInteger(frameCount) || frameCount < 1 || !/^[a-zA-Z0-9-]+$/.test(id)) throw new Error("Invalid film chunk plan");
  const chunks: FilmEnhancementChunk[] = [];
  for (let start = 0; start < frameCount; start += 60) {
    const end = Math.min(start + 60, frameCount);
    chunks.push({ start, end, inputStart: Math.max(0, start - 45), inputEnd: Math.min(end + 1, frameCount),
      requestId: `film-x2-${id}-${start}`, phase: "pending" });
  }
  return chunks;
}

export async function createFilmEnhancement(sourceId: string, sourceUrl: string, file: string, id: string): Promise<FilmEnhancementState> {
  const media = await probeDeliveryVideo(file);
  if (media.hasSubtitles || media.width * media.height > 576 * 1024 || Math.max(media.width, media.height) > 1024 ||
      media.fps !== 24 || Math.abs(media.duration - media.frameCount / media.fps) > .001 || media.frameCount > 24 * 90)
    throw new FilmEnhancementError("当前成片增强范围为90秒以内、24fps、最大576×1024（横屏同面积）的无字幕成片；不会缩小原片。");
  if (media.hasAudio && (!Number.isFinite(media.audioDuration) || Math.abs(media.audioDuration - media.duration) > .05))
    throw new FilmEnhancementError("原始成片的声音与画面时长不一致，请先重新导出成片。");
  return { sourceId, sourceUrl, sourceSha256: await mediaSha256(file), width: media.width, height: media.height,
    fps: 24, frameCount: media.frameCount, duration: media.duration, hasAudio: media.hasAudio, chunks: planFilmChunks(media.frameCount, id) };
}

export async function extractFilmChunk(file: string, assets: string, id: string, chunk: FilmEnhancementChunk): Promise<string> {
  const name = `film-x2-input-${id}-${chunk.start}.mp4`; const target = path.join(assets, name); const partial = `${target}.partial`;
  try {
    // Only this operation's unfinished file; a process crash can leave it behind.
    await rm(partial, { force: true });
    await runMediaTool("ffmpeg", ["-v", "error", "-nostdin", "-n", "-i", file, "-vf",
      `trim=start_frame=${chunk.inputStart}:end_frame=${chunk.inputEnd},setpts=PTS-STARTPTS`, "-an", "-c:v", "libx264", "-crf", "0", "-map_metadata", "-1", "-f", "mp4", partial], 180_000);
    const measured = await probeDeliveryVideo(partial);
    if (measured.frameCount !== chunk.inputEnd - chunk.inputStart || measured.fps !== 24 || measured.hasAudio) throw new Error("Chunk extraction validation failed");
    await rename(partial, target);
    return `/api/assets/${name}`;
  } finally { await rm(partial, { force: true }); }
}

export async function joinEnhancedFilm(state: FilmEnhancementState, source: string, assets: string, id: string,
  resolve: (url: string) => Promise<string>, shouldCancel: () => boolean): Promise<JobOutput> {
  const pieces: string[] = []; const intermediates: string[] = [];
  const name = `film-x2-${id}.mp4`; const final = path.join(assets, name); const temporary = `${final}.partial`;
  const listFile = path.join(assets, `film-x2-${id}-concat.txt`);
  try {
    await rm(temporary, { force: true });
    for (const chunk of state.chunks) {
      if (shouldCancel()) throw new Error("成片增强已取消，原始成片保留。");
      if (chunk.phase !== "ready" || !chunk.output) throw new Error("Enhanced chunk missing");
      const input = await resolve(chunk.output.url);
      const piece = path.join(assets, `film-x2-${id}-part-${chunk.start}.mp4`);
      const pending = `${piece}.partial`; intermediates.push(piece, pending);
      await rm(pending, { force: true });
      await runMediaTool("ffmpeg", ["-v", "error", "-nostdin", "-n", "-i", input, "-vf",
        `trim=start_frame=${chunk.start - chunk.inputStart}:end_frame=${chunk.end - chunk.inputStart},setpts=PTS-STARTPTS`,
        "-an", "-c:v", "libx264", "-preset", "fast", "-crf", "18", "-map_metadata", "-1", "-f", "mp4", pending], 180_000);
      const media = await probeDeliveryVideo(pending);
      if (media.frameCount !== chunk.end - chunk.start || media.fps !== state.fps || media.width !== state.width * 2 || media.height !== state.height * 2)
        throw new Error("Trimmed chunk validation failed");
      await rename(pending, piece); pieces.push(piece);
    }
    if (await mediaSha256(source) !== state.sourceSha256) throw new Error("Original film changed during enhancement");
    await writeFile(listFile, pieces.map(piece => `file '${piece.replace(/\\/g, "/").replace(/'/g, "'\\''")}'`).join("\n"), "utf8");
    await runMediaTool("ffmpeg", ["-v", "error", "-nostdin", "-n", "-f", "concat", "-safe", "0", "-i", listFile, "-i", source,
      "-map", "0:v:0", ...(state.hasAudio ? ["-map", "1:a:0", "-c:a", "copy"] : ["-an"]), "-c:v", "copy", "-map_metadata", "-1", "-map_chapters", "-1", "-movflags", "+faststart", "-f", "mp4", temporary], 10 * 60_000);
    const media = await probeDeliveryVideo(temporary);
    if (media.frameCount !== state.frameCount || media.fps !== state.fps || Math.abs(media.duration - state.duration) > .001 ||
        media.width !== state.width * 2 || media.height !== state.height * 2 || media.hasAudio !== state.hasAudio || media.hasSubtitles ||
        !Number.isFinite(media.containerDuration) || Math.abs(media.containerDuration - state.duration) > .05 ||
        state.hasAudio && (!Number.isFinite(media.audioDuration) || Math.abs(media.audioDuration - state.duration) > .05))
      throw new Error("Enhanced final film failed media validation");
    if (shouldCancel()) throw new Error("成片增强已取消，原始成片保留。");
    await writeFile(`${final}.json.partial`, JSON.stringify({ ...state, factor: 2, models: relayVsrX2,
      context: { outputFrames: 60, precedingFrames: 45, followingFrames: 1 },
      outputSha256: await mediaSha256(temporary), measured: media }, null, 2));
    await rename(temporary, final); await rename(`${final}.json.partial`, `${final}.json`);
    return { filename: name, subfolder: "", type: "upload", url: `/api/assets/${name}`, kind: "video", width: media.width,
      height: media.height, fps: media.fps, frameCount: media.frameCount, duration: media.duration };
  } finally {
    for (const file of [...intermediates, listFile, temporary, `${final}.json.partial`]) await rm(file, { force: true });
  }
}
