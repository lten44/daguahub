import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, realpath, rename, rm } from "node:fs/promises";
import path from "node:path";
import type { H3VideoTiming, JobOutput } from "@daguahub/core";
import { z } from "zod";

const probeResult = z.object({
  streams: z.array(z.object({ codec_type: z.string(), width: z.number().optional(), height: z.number().optional(),
    avg_frame_rate: z.string().optional(), nb_read_frames: z.string().optional(), duration: z.string().optional() })),
  format: z.object({ duration: z.string().optional() }),
});

function run(file: string, args: string[], timeout: number): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(file, args, { windowsHide: true, timeout, maxBuffer: 4 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (error) reject(new Error(`${file} failed: ${stderr || error.message}`, { cause: error }));
      else resolve(stdout);
    });
  });
}
export { run as runMediaTool };

export async function checkVideoDeliveryTools(): Promise<void> {
  await Promise.all([run("ffmpeg", ["-version"], 10_000), run("ffprobe", ["-version"], 10_000)]);
}

export async function probeDeliveryVideo(file: string) {
  const parsed = probeResult.parse(JSON.parse(await run("ffprobe", ["-v", "error", "-count_frames",
    "-show_entries", "stream=codec_type,width,height,avg_frame_rate,nb_read_frames,duration:format=duration",
    "-of", "json", file], 30_000)));
  const video = parsed.streams.find(stream => stream.codec_type === "video");
  if (!video) throw new Error("Video stream missing");
  const [num, den] = (video.avg_frame_rate ?? "0/0").split("/").map(Number);
  const fps = num / den;
  const frameCount = Number(video.nb_read_frames);
  const duration = Number(video.duration ?? parsed.format.duration);
  if (!Number.isFinite(fps) || fps <= 0 || !Number.isSafeInteger(frameCount) || frameCount <= 0 ||
      !Number.isFinite(duration) || duration <= 0 || !video.width || !video.height) {
    throw new Error("Video timing metadata invalid");
  }
  return { width: video.width, height: video.height, fps, frameCount, duration,
    containerDuration: Number(parsed.format.duration),
    audioDuration: Number(parsed.streams.find(stream => stream.codec_type === "audio")?.duration),
    hasAudio: parsed.streams.some(stream => stream.codec_type === "audio"),
    hasSubtitles: parsed.streams.some(stream => stream.codec_type === "subtitle") };
}

export interface VideoDeliveryStorage {
  comfyOutputDir: string;
}

export const VIDEO_DELIVERY_SUBFOLDER = "daguahub/delivery";

/** Keep originals intact. Publish only a fully encoded and measured delivery file. */
export async function finalizeVideoOutput(output: JobOutput, timing: H3VideoTiming,
  silent: boolean, storage: VideoDeliveryStorage): Promise<JobOutput> {
  if (output.type !== "output" || path.basename(output.filename) !== output.filename) {
    throw new Error("Unsupported video output location");
  }
  const root = await realpath(storage.comfyOutputDir);
  const input = await realpath(path.resolve(root, output.subfolder, output.filename));
  const relative = path.relative(root, input);
  if (relative.startsWith("..") || path.isAbsolute(relative)) throw new Error("Video output escapes allowed directory");
  const source = await probeDeliveryVideo(input);
  if (Math.abs(source.fps - timing.nativeFps) > 1e-6 ||
      source.frameCount < Math.ceil(timing.outputDuration * timing.nativeFps)) {
    throw new Error("Native video frame rate or length does not match the timing plan");
  }
  if (!silent && !source.hasAudio) throw new Error("Expected model audio stream missing");
  if (!silent && (!Number.isFinite(source.audioDuration) || source.audioDuration < timing.outputDuration - .05)) {
    throw new Error("Model audio is shorter than the timing plan");
  }
  const destination = path.join(root, VIDEO_DELIVERY_SUBFOLDER);
  const temporaryRoot = path.join(destination, ".pending");
  await mkdir(temporaryRoot, { recursive: true });
  const temporary = await mkdtemp(path.join(temporaryRoot, "video-delivery-"));
  // Same output filesystem for atomic rename; non-media suffix hides partial files from the library.
  const encoded = path.join(temporary, "delivery.partial");
  try {
    await run("ffmpeg", ["-hide_banner", "-loglevel", "error", "-nostdin", "-n", "-i", input,
      "-map", "0:v:0", ...(silent ? ["-an"] : ["-map", "0:a:0", "-af",
        `atrim=duration=${timing.outputDuration},asetpts=PTS-STARTPTS`, "-c:a", "aac"]),
      "-vf", `setpts=PTS-STARTPTS,fps=${timing.fps},trim=end_frame=${timing.outputFrames},setpts=N/(${timing.fps}*TB)`,
      "-c:v", "libx264", "-preset", "fast", "-crf", "18", "-pix_fmt", "yuv420p",
      "-map_metadata", "-1", "-map_chapters", "-1", "-movflags", "+faststart", "-f", "mp4", encoded], 180_000);
    const measured = await probeDeliveryVideo(encoded);
    if (measured.frameCount !== timing.outputFrames || Math.abs(measured.fps - timing.fps) > 1e-6 ||
        Math.abs(measured.duration - timing.outputDuration) > 1e-4 ||
        !Number.isFinite(measured.containerDuration) ||
        Math.abs(measured.containerDuration - timing.outputDuration) > .05 ||
        measured.hasAudio !== !silent || measured.hasSubtitles) {
      throw new Error("Encoded video failed delivery timing or stream validation");
    }
    if (!silent && (!Number.isFinite(measured.audioDuration) || Math.abs(measured.audioDuration - timing.outputDuration) > .05)) {
      throw new Error("Encoded audio duration does not match the delivery video");
    }
    const filename = `video-${randomUUID()}.mp4`;
    await rename(encoded, path.join(destination, filename));
    const query = new URLSearchParams({ filename, subfolder: VIDEO_DELIVERY_SUBFOLDER, type: "output" });
    return { filename, subfolder: VIDEO_DELIVERY_SUBFOLDER, type: "output", url: `/api/preview?${query}`, kind: "video",
      width: measured.width, height: measured.height, duration: measured.duration,
      fps: measured.fps, frameCount: measured.frameCount };
  } finally {
    // Only this function's mkdtemp directory is removed; never an input or asset.
    const relativeTemporary = path.relative(temporaryRoot, temporary);
    if (relativeTemporary.startsWith("..") || path.isAbsolute(relativeTemporary)) throw new Error("Unsafe delivery cleanup path");
    await rm(temporary, { recursive: true, force: true });
  }
}
