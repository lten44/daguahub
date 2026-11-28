import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { resolveH3VideoTiming, type JobOutput } from "@daguahub/core";
import { finalizeVideoOutput, probeDeliveryVideo, VIDEO_DELIVERY_SUBFOLDER } from "./videoDelivery.js";

let root: string;
let source: string;
let sourceHash: string;
const output: JobOutput = { filename: "native.mp4", subfolder: "", type: "output", url: "/original", kind: "video" };
function storage() { return { comfyOutputDir: path.join(root, "native") }; }
function deliveredFile(result: JobOutput) { return path.join(storage().comfyOutputDir, result.subfolder, result.filename); }
function hash(file: string) { return createHash("sha256").update(readFileSync(file)).digest("hex"); }

beforeAll(() => {
  root = mkdtempSync(path.join(os.tmpdir(), "daguahub-video-test-"));
  mkdirSync(storage().comfyOutputDir);
  source = path.join(storage().comfyOutputDir, output.filename);
  execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-nostdin", "-n",
    "-f", "lavfi", "-i", "color=c=black:size=160x96:rate=24:duration=5.166666667",
    "-f", "lavfi", "-i", "sine=frequency=880:sample_rate=32000:duration=5.166666667",
    "-vf", "drawbox=color=white:t=fill:enable='gte(t,1)'",
    "-af", "volume='if(between(t,1,1.2),1,0)':eval=frame",
    "-t", "5.166666667", "-c:v", "libx264", "-preset", "ultrafast", "-c:a", "aac", source], { windowsHide: true });
  sourceHash = hash(source);
}, 20_000);

afterAll(() => {
  if (!root) return;
  const relative = path.relative(path.resolve(os.tmpdir()), path.resolve(root));
  if (relative.startsWith("..") || path.isAbsolute(relative) || !relative.startsWith("daguahub-video-test-")) throw new Error("Unsafe test cleanup");
  rmSync(root, { recursive: true, force: true });
});

describe("real FFmpeg video delivery without GPU or models", () => {
  it.each([12, 24, 48])("produces five measured seconds at %ifps, with aligned audio and untouched originals", async fps => {
    const result = await finalizeVideoOutput(output, resolveH3VideoTiming(5, fps), false, storage());
    const measured = await probeDeliveryVideo(deliveredFile(result));
    expect(result).toMatchObject({ duration: 5, fps, frameCount: fps * 5, width: 160, height: 96 });
    expect(measured).toMatchObject({ hasAudio: true, hasSubtitles: false, duration: 5, frameCount: fps * 5 });
    expect(Math.abs(measured.containerDuration - 5)).toBeLessThanOrEqual(.05);
    expect(Math.abs(measured.audioDuration - 5)).toBeLessThanOrEqual(.05);
    const file = deliveredFile(result);
    const pixels = execFileSync("ffmpeg", ["-v", "error", "-i", file, "-vf", "scale=1:1,format=gray", "-an", "-f", "rawvideo", "pipe:1"], { windowsHide: true });
    const visualOnset = pixels.findIndex(value => value > 200) / fps;
    const pcm = execFileSync("ffmpeg", ["-v", "error", "-i", file, "-vn", "-ac", "1", "-ar", "8000", "-f", "s16le", "pipe:1"], { windowsHide: true });
    let firstSound = -1;
    for (let sample = 0; sample < pcm.length / 2; sample++) {
      if (Math.abs(pcm.readInt16LE(sample * 2)) > 400) { firstSound = sample / 8000; break; }
    }
    expect(Math.abs(visualOnset - 1)).toBeLessThanOrEqual(1 / fps);
    expect(Math.abs(firstSound - 1)).toBeLessThan(.05);
    expect(Math.abs(firstSound - visualOnset)).toBeLessThan(.05 + 1 / fps);
    expect(hash(source)).toBe(sourceHash);
    expect(readdirSync(path.join(storage().comfyOutputDir, VIDEO_DELIVERY_SUBFOLDER, ".pending"))).toEqual([]);
  }, 20_000);

  it("quantizes fractional shots by delivery frames and strips all audio for storyboard footage", async () => {
    const timing = resolveH3VideoTiming(2.37, 30);
    const result = await finalizeVideoOutput(output, timing, true, storage());
    expect(result).toMatchObject({ fps: 30, frameCount: 71 });
    expect(Math.abs(result.duration! - 71 / 30)).toBeLessThan(1e-4);
    expect(await probeDeliveryVideo(deliveredFile(result)))
      .toMatchObject({ hasAudio: false, hasSubtitles: false, frameCount: 71 });
  }, 20_000);

  it("rejects missing/corrupt/too-short inputs and storage faults without returning fake success", async () => {
    await expect(finalizeVideoOutput({ ...output, filename: "missing.mp4" }, resolveH3VideoTiming(), true, storage())).rejects.toThrow();
    writeFileSync(path.join(storage().comfyOutputDir, "corrupt.mp4"), "not a video");
    await expect(finalizeVideoOutput({ ...output, filename: "corrupt.mp4" }, resolveH3VideoTiming(), true, storage())).rejects.toThrow();
    await expect(finalizeVideoOutput(output, resolveH3VideoTiming(15), true, storage())).rejects.toThrow("does not match");
    const blockedRoot = path.join(root, "blocked-native");
    mkdirSync(path.join(blockedRoot, "daguahub"), { recursive: true });
    copyFileSync(source, path.join(blockedRoot, output.filename));
    const blocked = path.join(blockedRoot, "daguahub", "delivery");
    writeFileSync(blocked, "preserve me");
    await expect(finalizeVideoOutput(output, resolveH3VideoTiming(), true, { comfyOutputDir: blockedRoot })).rejects.toThrow();
    expect(readFileSync(blocked, "utf8")).toBe("preserve me");
    expect(hash(source)).toBe(sourceHash);
  }, 20_000);

  it("does not read files outside the configured native output directory", async () => {
    copyFileSync(source, path.join(root, "native.mp4"));
    await expect(finalizeVideoOutput({ ...output, subfolder: ".." }, resolveH3VideoTiming(), true, storage()))
      .rejects.toThrow("escapes allowed directory");
    await expect(finalizeVideoOutput({ ...output, filename: "../native.mp4" }, resolveH3VideoTiming(), true, storage()))
      .rejects.toThrow("Unsupported video output location");
  });
});
