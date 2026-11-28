import { createHash } from "node:crypto";
import { copyFile, readFile, realpath, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { relayVsrX2, type JobOutput, type VideoEnhancementPlan } from "@daguahub/core";
import { resolveLocalMedia, type MediaStorage } from "./drama/directorMedia.js";
import { probeDeliveryVideo } from "./videoDelivery.js";

export class EnhancementInputError extends Error {}
function sha256(data: Uint8Array): string { return createHash("sha256").update(data).digest("hex"); }

export function assertEnhancementInput(media: Awaited<ReturnType<typeof probeDeliveryVideo>>): void {
  if (media.hasSubtitles) throw new EnhancementInputError("请先使用无字幕的镜头视频，字幕不会随画质增强处理。");
  if (media.width * media.height > 576 * 1024 || Math.max(media.width, media.height) > 1024 ||
      media.frameCount > 120 || Math.abs(media.fps - 24) > 1e-6 || media.duration > 5.0001 ||
      Math.abs(media.duration - media.frameCount / media.fps) > .001) {
    throw new EnhancementInputError("当前已验证范围为最长 5 秒、24fps、最大 576×1024（或横屏等面积）的镜头。请先剪成短镜头，不会自动缩小画面。");
  }
}

export async function checkEnhancementModels(modelsRoot: string): Promise<void> {
  for (const [folder, file, bytes] of [["diffusion_models", relayVsrX2.model, relayVsrX2.modelBytes],
    ["vae", relayVsrX2.vae, relayVsrX2.vaeBytes]] as const) {
    const info = await stat(path.join(modelsRoot, folder, file));
    if (!info.isFile() || info.size !== bytes) throw new Error("RelayVSR model pair missing or incomplete");
  }
}

export async function prepareEnhancement(sourceUrl: string, storage: MediaStorage) {
  const file = await resolveLocalMedia(sourceUrl, storage).catch(error => {
    throw new EnhancementInputError("无法读取本机原片，请从工作台素材中重新选择视频。", { cause: error });
  });
  const media = await probeDeliveryVideo(file);
  assertEnhancementInput(media);
  if ((await stat(file)).size > 200 * 1024 * 1024)
    throw new EnhancementInputError("原片文件超过本机短镜头处理上限（200MB），请先剪出需要增强的短镜头。");
  if (media.hasAudio && (!Number.isFinite(media.audioDuration) || Math.abs(media.audioDuration - media.duration) > .05))
    throw new EnhancementInputError("原片声音与画面时长不一致，请先整理声画同步后再增强。");
  const data = await readFile(file);
  const plan: VideoEnhancementPlan = { sourceUrl, sourceSha256: sha256(data), width: media.width, height: media.height,
    fps: media.fps, frameCount: media.frameCount, duration: media.duration, hasAudio: media.hasAudio,
    factor: 2, model: relayVsrX2.model, vae: relayVsrX2.vae, revision: relayVsrX2.revision };
  return { data, plan };
}

/** Publish a distinct derivative only after full decode and source provenance checks. */
export async function finalizeEnhancement(output: JobOutput, plan: VideoEnhancementPlan, promptId: string,
  storage: MediaStorage): Promise<JobOutput> {
  if (!/^[a-zA-Z0-9-]+$/.test(promptId) || output.type !== "output" || path.basename(output.filename) !== output.filename)
    throw new Error("Invalid enhancement output descriptor");
  const source = await resolveLocalMedia(plan.sourceUrl, storage);
  if (sha256(await readFile(source)) !== plan.sourceSha256) throw new Error("Enhancement source changed");
  const root = await realpath(storage.output);
  const file = await realpath(path.resolve(root, output.subfolder, output.filename));
  const relative = path.relative(root, file);
  if (relative.startsWith("..") || path.isAbsolute(relative)) throw new Error("Enhancement output escapes storage");
  const measured = await probeDeliveryVideo(file);
  if (measured.width !== plan.width * 2 || measured.height !== plan.height * 2 ||
      measured.frameCount !== plan.frameCount || Math.abs(measured.fps - plan.fps) > 1e-6 ||
      Math.abs(measured.duration - plan.duration) > .001 || measured.hasAudio !== plan.hasAudio || measured.hasSubtitles ||
      !Number.isFinite(measured.containerDuration) || Math.abs(measured.containerDuration - plan.duration) > .05 ||
      (plan.hasAudio && (!Number.isFinite(measured.audioDuration) || Math.abs(measured.audioDuration - plan.duration) > .05))) {
    throw new Error("Enhancement dimensions, timing or audio validation failed");
  }
  // Hub-owned derivatives live with existing managed assets, not in the ComfyUI runtime.
  const directory = await realpath(storage.assets);
  const filename = `relayvsr-x2-${promptId}.mp4`;
  const target = path.join(directory, filename);
  const temporary = `${target}.partial`;
  const sidecar = `${target}.json`;
  try {
    await copyFile(file, temporary);
    const outputSha256 = sha256(await readFile(temporary));
    await writeFile(`${sidecar}.partial`, JSON.stringify({ ...plan, promptId, sourceOutput: output,
      outputSha256, modelSha256: relayVsrX2.modelSha256, vaeSha256: relayVsrX2.vaeSha256, measured }, null, 2));
    await rename(temporary, target);
    await rename(`${sidecar}.partial`, sidecar);
    return { filename, subfolder: "", type: "upload", url: `/api/assets/${filename}`, kind: "video",
      width: measured.width, height: measured.height, fps: measured.fps, duration: measured.duration, frameCount: measured.frameCount };
  } finally {
    await rm(temporary, { force: true });
    await rm(`${sidecar}.partial`, { force: true });
  }
}
