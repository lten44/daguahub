import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { JobOutput } from "@daguahub/core";
import { assertEnhancementInput, finalizeEnhancement, prepareEnhancement } from "./videoEnhancement.js";
import { probeDeliveryVideo } from "./videoDelivery.js";
import { JobStateStore } from "./jobState.js";

let root: string;
let assets: string;
let output: string;
const descriptor: JobOutput = { filename: "enhanced.mp4", subfolder: "", type: "output", kind: "video", url: "/unused" };
const sourceUrl = "/api/assets/source.mp4";
function ffmpeg(args: string[]) { execFileSync("ffmpeg", ["-v", "error", "-nostdin", "-n", ...args], { windowsHide: true }); }
function hash(file: string) { return createHash("sha256").update(readFileSync(file)).digest("hex"); }
beforeAll(() => {
  root = mkdtempSync(path.join(os.tmpdir(), "daguahub-enhancement-test-"));
  assets = path.join(root, "assets"); output = path.join(root, "output"); mkdirSync(assets); mkdirSync(output);
  ffmpeg(["-f", "lavfi", "-i", "testsrc2=size=160x96:rate=24:duration=1", "-f", "lavfi", "-i", "sine=frequency=880:sample_rate=48000:duration=1",
    "-c:v", "libx264", "-preset", "ultrafast", "-c:a", "aac", path.join(assets, "source.mp4")]);
  ffmpeg(["-i", path.join(assets, "source.mp4"), "-vf", "scale=320:192", "-c:v", "libx264", "-c:a", "copy", path.join(output, descriptor.filename)]);
}, 20_000);
afterAll(() => {
  const relative = path.relative(path.resolve(os.tmpdir()), path.resolve(root));
  if (relative.startsWith("..") || path.isAbsolute(relative) || !relative.startsWith("daguahub-enhancement-test-")) throw new Error("Unsafe test cleanup");
  rmSync(root, { recursive: true, force: true });
});

describe("enhancement delivery with real decoded media", () => {
  it("keeps original bytes, publishes a separate measured derivative and provenance, and reloads an active job", async () => {
    const sourceHash = hash(path.join(assets, "source.mp4"));
    const { plan } = await prepareEnhancement(sourceUrl, { assets, output });
    const result = await finalizeEnhancement(descriptor, plan, "real-qa-prompt", { assets, output });
    expect(await probeDeliveryVideo(path.join(assets, result.filename))).toMatchObject({
      width: 320, height: 192, frameCount: 24, duration: 1, hasAudio: true, hasSubtitles: false,
    });
    expect(hash(path.join(assets, "source.mp4"))).toBe(sourceHash);
    const sidecar = JSON.parse(readFileSync(path.join(assets, result.filename + ".json"), "utf8"));
    expect(sidecar).toMatchObject({ sourceUrl, sourceSha256: sourceHash, promptId: "real-qa-prompt", factor: 2 });
    expect(sidecar.outputSha256).toBe(hash(path.join(assets, result.filename)));
    expect(readdirSync(assets).some(name => name.endsWith(".partial"))).toBe(false);
    const store = new JobStateStore(path.join(root, "jobs.json"));
    store.save([{ id: "restore-me", promptId: "real-qa-prompt", status: "running", outputs: [], mode: "upscale", enhancement: plan,
      request: { prompt: "提升画质", mode: "upscale", requestId: "stable-request" }, startedAt: 1 }]);
    expect(new JobStateStore(path.join(root, "jobs.json")).load()[0]).toMatchObject({ enhancement: plan, status: "running", promptId: "real-qa-prompt" });
  });
  it("rejects wrong output scale, missing sound and altered source without publishing success", async () => {
    const { plan } = await prepareEnhancement(sourceUrl, { assets, output });
    await expect(finalizeEnhancement(descriptor, { ...plan, width: plan.width + 1 }, "wrong-scale", { assets, output })).rejects.toThrow("validation failed");
    ffmpeg(["-i", path.join(output, descriptor.filename), "-c:v", "copy", "-an", path.join(output, "silent.mp4")]);
    await expect(finalizeEnhancement({ ...descriptor, filename: "silent.mp4" }, plan, "missing-audio", { assets, output })).rejects.toThrow("validation failed");
    await expect(finalizeEnhancement(descriptor, { ...plan, sourceSha256: "0".repeat(64) }, "changed-input", { assets, output })).rejects.toThrow("source changed");
    expect(readdirSync(assets).filter(name => name.startsWith("relayvsr-x2-"))).toHaveLength(2);
  });
  it("blocks external, traversal and corrupt local inputs and output escapes", async () => {
    await expect(prepareEnhancement("https://example.org/video.mp4", { assets, output })).rejects.toThrow("本机原片");
    await expect(prepareEnhancement("/api/preview?filename=source.mp4&subfolder=../assets&type=output", { assets, output })).rejects.toThrow("本机原片");
    writeFileSync(path.join(assets, "broken.mp4"), "invalid media");
    await expect(prepareEnhancement("/api/assets/broken.mp4", { assets, output })).rejects.toThrow();
    const { plan } = await prepareEnhancement(sourceUrl, { assets, output });
    await expect(finalizeEnhancement({ ...descriptor, subfolder: "../assets", filename: "source.mp4" }, plan, "escape", { assets, output })).rejects.toThrow("escapes storage");
  });
  it("rejects unvalidated lengths, sizes, rates and subtitles instead of quietly downscaling or trimming", async () => {
    const measured = await probeDeliveryVideo(path.join(assets, "source.mp4"));
    for (const value of [{ frameCount: 121 }, { width: 2048 }, { fps: 30 }, { duration: 6 }, { hasSubtitles: true }])
      expect(() => assertEnhancementInput({ ...measured, ...value })).toThrow();
    expect(() => assertEnhancementInput(measured)).not.toThrow();
  });
});
