import { DatabaseSync } from "node:sqlite";
import { mkdtemp, mkdir, readFile, rm } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { afterEach, expect, it } from "vitest";
import type { GenerateImageRequest, JobSnapshot } from "@daguahub/core";
import { Director, type DirectorJobs } from "./drama/director.js";
import { DirectorMedia } from "./drama/directorMedia.js";
import { createFilmEnhancement, mediaSha256, planFilmChunks } from "./filmEnhancement.js";
import { probeDeliveryVideo, runMediaTool } from "./videoDelivery.js";

const cleanup: Array<() => Promise<void>> = [];
afterEach(async () => { for (const close of cleanup.splice(0).reverse()) await close(); });
async function until(check: () => boolean) {
  for (let n = 0; n < 600; n++) { if (check()) return; await new Promise(resolve => setTimeout(resolve, 25)); }
  throw new Error("Enhancement test timed out");
}
async function fixture() {
  const root = await mkdtemp(path.join(os.tmpdir(), "daguahub-film-x2-")); const assets = path.join(root, "assets"); await mkdir(assets);
  const db = new DatabaseSync(":memory:"); const snapshots = new Map<string, JobSnapshot>(); const keys = new Map<string, string>();
  const requests: GenerateImageRequest[] = [];
  let hold = false; let failNext = false;
  const jobs: DirectorJobs = {
    submit: async request => {
      requests.push(request); const id = `job-${requests.length}`; keys.set(request.requestId!, id);
      const input = path.join(assets, request.referenceVideoUrls![0].split("/").at(-1)!);
      const name = `enhanced-${id}.mp4`;
      await runMediaTool("ffmpeg", ["-v", "error", "-nostdin", "-n", "-i", input, "-vf", "scale=320:192", "-an", "-c:v", "libx264", path.join(assets, name)], 30_000);
      const media = await probeDeliveryVideo(path.join(assets, name));
      const result: JobSnapshot = { id, promptId: id, status: failNext ? "failed" : hold ? "running" : "succeeded", startedAt: Date.now(),
        outputs: [{ filename: name, subfolder: "", type: "upload", kind: "video", url: `/api/assets/${name}`, ...media }] };
      failNext = false; snapshots.set(id, result); return result;
    },
    read: async id => { const job = snapshots.get(id); if (!job) throw new Error("Unknown actual job"); return job; },
    recover: key => snapshots.get(keys.get(key) || ""),
    cancel: async id => { const job = snapshots.get(id)!; job.status = "canceled"; return job; },
    exists: async () => true, busy: () => false,
  };
  const director = new Director(db, jobs);
  let media = new DirectorMedia(db, director, { assets, output: assets }, jobs);
  cleanup.push(async () => { await media.close(); await director.close(); db.close();
    const relative = path.relative(os.tmpdir(), root); if (!relative.startsWith("daguahub-film-x2-") || relative.includes("..")) throw new Error("Unsafe test cleanup");
    await rm(root, { recursive: true, force: true }); });
  const source = path.join(assets, "film.mp4");
  await runMediaTool("ffmpeg", ["-v", "error", "-nostdin", "-n", "-f", "lavfi", "-i", "testsrc2=size=160x96:rate=24:duration=7",
    "-f", "lavfi", "-i", "sine=frequency=880:sample_rate=48000:duration=7", "-c:v", "libx264", "-c:a", "aac", source], 30_000);
  db.prepare("INSERT INTO director_media VALUES (?,?,?,?)").run("native", "run", JSON.stringify({ id: "native", runId: "run", createdAt: 1, kind: "export", status: "ready",
    output: { filename: "film.mp4", subfolder: "", type: "upload", kind: "video", url: "/api/assets/film.mp4" } }), 1);
  return { get media() { return media; }, assets, source, requests, snapshots,
    hold: (value: boolean) => { hold = value; }, fail: () => { failNext = true; },
    restart: async () => { await media.close(); media = new DirectorMedia(db, director, { assets, output: assets }, jobs); },
  };
}

it("covers every output frame exactly once while bounding input memory and context", () => {
  for (const frames of [1, 59, 60, 61, 239, 240, 2160]) {
    const chunks = planFilmChunks(frames, "qa");
    expect(chunks.flatMap(chunk => Array.from({ length: chunk.end - chunk.start }, (_, n) => chunk.start + n)))
      .toEqual(Array.from({ length: frames }, (_, n) => n));
    expect(chunks.every(chunk => chunk.inputEnd - chunk.inputStart <= 106 && chunk.inputStart <= chunk.start && chunk.inputEnd >= chunk.end)).toBe(true);
  }
});

// 60s 超时：这条用例要做真 ffmpeg 分段与音频哈希，全量并行跑时机器一挤就超
// vitest 默认 5s（与 directorMedia.test.ts 那两条同款偶发），单跑只要 8s 左右。
it("enhances only an exported film, deduplicates, retries the failed chunk and preserves exact original audio and bytes", async () => {
  const f = await fixture(); const original = await mediaSha256(f.source); f.fail();
  await expect(f.media.enhance("missing")).rejects.toThrow("不存在");
  const started = await f.media.enhance("native");
  expect((await f.media.enhance("native")).id).toBe(started.id);
  await until(() => f.media.get(started.id).status === "failed"); expect(f.requests).toHaveLength(1);
  await f.media.enhancementAction(started.id, "retry");
  await until(() => f.media.get(started.id).status !== "running");
  const done = f.media.get(started.id); expect(done.status, done.error).toBe("ready"); expect(f.requests).toHaveLength(4);
  expect(done.enhancement?.chunks[0].attempts).toMatchObject([{ jobId: "job-1", status: "failed" }]);
  const target = path.join(f.assets, done.output!.filename);
  expect(await probeDeliveryVideo(target)).toMatchObject({ width: 320, height: 192, fps: 24, frameCount: 168, duration: 7, hasAudio: true, hasSubtitles: false });
  const audioHash = (file: string) => runMediaTool("ffmpeg", ["-v", "error", "-i", file, "-map", "0:a:0", "-c:a", "pcm_s16le", "-f", "hash", "-hash", "sha256", "-"], 30_000);
  expect(await audioHash(target)).toBe(await audioHash(f.source));
  expect(await mediaSha256(f.source)).toBe(original);
  expect(JSON.parse(await readFile(`${target}.json`, "utf8"))).toMatchObject({ sourceId: "native", sourceSha256: original, outputSha256: await mediaSha256(target) });
  expect((await f.media.enhance("native")).output?.url).toBe(done.output?.url);
}, 60_000);

it("reconciles the same real job after restart and confirms cancellation before a user-triggered retry", async () => {
  const f = await fixture(); f.hold(true); const started = await f.media.enhance("native");
  await until(() => !!f.media.get(started.id).enhancement?.chunks[0].jobId);
  await f.restart(); expect(f.media.get(started.id).status).toBe("failed");
  await f.media.enhancementAction(started.id, "resume");
  await f.media.enhancementAction(started.id, "cancel");
  await until(() => f.media.get(started.id).status !== "running");
  expect(f.media.get(started.id).status).toBe("canceled"); expect(f.requests).toHaveLength(1);
  expect(f.snapshots.get("job-1")?.status).toBe("canceled");
  f.hold(false); await f.media.enhancementAction(started.id, "retry");
  await until(() => f.media.get(started.id).status !== "running");
  expect(f.media.get(started.id).status, f.media.get(started.id).error).toBe("ready"); expect(f.requests).toHaveLength(4);
}, 60_000);

it("blocks changed original films before resuming", async () => {
  const f = await fixture();
  const state = await createFilmEnhancement("native", "/api/assets/film.mp4", f.source, "qa");
  expect(state).toMatchObject({ duration: 7, frameCount: 168, hasAudio: true });
  f.hold(true); const job = await f.media.enhance("native"); await until(() => !!f.media.get(job.id).enhancement?.chunks[0].jobId);
  await f.restart();
  await runMediaTool("ffmpeg", ["-v", "error", "-nostdin", "-y", "-f", "lavfi", "-i", "color=c=blue:s=160x96:r=24:d=7", "-c:v", "libx264", f.source], 30_000);
  await expect(f.media.enhancementAction(job.id, "resume")).rejects.toThrow("原始成片已改变");
  expect(f.requests).toHaveLength(1);
}, 60_000);
