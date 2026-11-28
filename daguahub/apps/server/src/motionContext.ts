import { randomUUID } from "node:crypto";
import { rename, rm } from "node:fs/promises";
import path from "node:path";
import type { JobOutput } from "@daguahub/core";
import { resolveLocalMedia, type MediaStorage } from "./drama/directorMedia.js";
import { probeDeliveryVideo, runMediaTool } from "./videoDelivery.js";

/** The H3 loader reads at most 48 frames: give it the END of the previous shot, not its beginning. */
/** Extract the exact last frame of the prior shot for hard first/last-frame chaining. */
export async function motionLastFrame(output: JobOutput, storage: MediaStorage): Promise<string> {
  const input = await resolveLocalMedia(output.url, storage);
  const name = `motion-last-${randomUUID()}.png`;
  const temporary = path.join(storage.assets, `${name}.partial.png`);
  try {
    await runMediaTool("ffmpeg", ["-v", "error", "-nostdin", "-n", "-sseof", "-0.08", "-i", input,
      "-frames:v", "1", "-vf", "scale=trunc(iw/2)*2:trunc(ih/2)*2", "-pix_fmt", "rgb24", "-update", "1", temporary], 60_000);
    await rename(temporary, path.join(storage.assets, name));
    return `/api/assets/${name}`;
  } finally { await rm(temporary, { force: true }); }
}

export async function motionContext(output: JobOutput, storage: MediaStorage): Promise<string> {
  const input = await resolveLocalMedia(output.url, storage);
  const source = await probeDeliveryVideo(input); const seconds = Math.min(2, source.duration);
  const name = `motion-tail-${randomUUID()}.mp4`; const temporary = path.join(storage.assets, `${name}.partial`);
  try {
    await runMediaTool("ffmpeg", ["-v", "error", "-nostdin", "-n", "-ss", String(Math.max(0, source.duration - seconds)), "-i", input,
      // VHS resolves its audio output even when H3 only consumes images. Supply digital silence,
      // never the prior model's native audio. This internal derivative is not a delivery clip.
      "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo", "-map", "0:v:0", "-map", "1:a:0",
      "-t", String(seconds), "-vf", "fps=24,setpts=PTS-STARTPTS", "-c:a", "aac", "-c:v", "libx264", "-preset", "fast", "-pix_fmt", "yuv420p",
      "-map_metadata", "-1", "-f", "mp4", temporary], 60_000);
    const measured = await probeDeliveryVideo(temporary);
    if (!measured.hasAudio || measured.hasSubtitles || measured.fps !== 24 || Math.abs(measured.duration - seconds) > 1 / 24)
      throw new Error("前镜动作尾段校验未通过。");
    await rename(temporary, path.join(storage.assets, name)); return `/api/assets/${name}`;
  } finally { await rm(temporary, { force: true }); }
}
