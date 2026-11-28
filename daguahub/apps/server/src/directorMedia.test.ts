import Fastify from "fastify";
import { DatabaseSync } from "node:sqlite";
import { mkdtemp, mkdir, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import type { DirectorRun, JobSnapshot } from "@daguahub/core";
import { Director, directorConfig } from "./drama/director.js";
import { DirectorMedia, audioDuration, resolveLocalMedia, timeline } from "./drama/directorMedia.js";
import { listLocalVoices } from "./localVoice.js";
import { probeDeliveryVideo, runMediaTool } from "./videoDelivery.js";
import { registerStoryboardProjects } from "./drama/storyboardProjects.js";
import { motionContext, motionLastFrame } from "./motionContext.js";

const cleanup: Array<() => Promise<void>> = [];
afterEach(async () => { for (const close of cleanup.splice(0).reverse()) await close(); });
async function fixture() {
  const root = await mkdtemp(path.join(os.tmpdir(), "daguahub-director-media-"));
  const assets = path.join(root, "assets"); await mkdir(assets);
  const db = new DatabaseSync(":memory:"); const app = Fastify(); registerStoryboardProjects(app, db);
  const director = new Director(db, { submit: async () => { throw new Error("No model calls"); }, read: async () => { throw new Error("No model calls"); },
    recover: () => undefined, cancel: async () => { throw new Error("No model calls"); }, busy: () => false, exists: async () => true });
  cleanup.push(async () => { await director.close(); await app.close(); db.close();
    const rel = path.relative(os.tmpdir(), root); if (rel.startsWith("..") || path.isAbsolute(rel) || !rel.startsWith("daguahub-director-media-")) throw new Error("Unsafe cleanup");
    await rm(root, { recursive: true, force: true }); });
  const project = (await app.inject({ method: "POST", url: "/api/storyboard/projects", payload: { shots: [1, 2].map(index => ({
    index, start: 100 + index * 4, end: 104 + index * 4, duration: 3.5, action: `shot ${index}` })) } })).json<{ id: string }>();
  const run = director.create(project.id, 1, [1, 2], directorConfig.parse({ width: 256, height: 256 }));
  await runMediaTool("ffmpeg", ["-v", "error", "-nostdin", "-n", "-f", "lavfi", "-i", "color=c=red:s=160x96:r=24:d=3.5", "-c:v", "libx264", path.join(assets, "clip.mp4")], 30_000);
  await runMediaTool("ffmpeg", ["-v", "error", "-nostdin", "-n", "-f", "lavfi", "-i", "sine=frequency=880:sample_rate=48000:duration=0.2", path.join(assets, "sfx.wav")], 30_000);
  const output = { filename: "clip.mp4", subfolder: "", type: "upload", url: "/api/assets/clip.mp4", kind: "video" as const,
    duration: 3.5, fps: 24, frameCount: 84, width: 160, height: 96 };
  const ready: DirectorRun = { ...run, status: "ready", steps: run.steps.map(step => ({ ...step, status: "succeeded", output: step.kind === "video" ? output : { ...output, kind: "image" } })) };
  db.prepare("UPDATE director_runs SET state = ? WHERE id = ?").run(JSON.stringify(ready), run.id);
  const media = new DirectorMedia(db, director, { assets, output: assets }); cleanup.push(() => media.close());
  return { media, director, run: ready, assets, db };
}
async function finish(media: DirectorMedia, id: string) {
  for (let i = 0; i < 600; i++) { const job = media.get(id); if (job.status !== "running") return job; await new Promise(resolve => setTimeout(resolve, 50)); }
  throw new Error("Media processing timeout");
}
describe("director audio and final film", () => {
  it("places automatic dialogue lines sequentially while retaining explicit manual offsets", async () => {
    const { media, run } = await fixture();
    const prepared = await finish(media, media.prepare(run.id, [
      { id: "script-1-0", kind: "dialogue", shot: 1, offset: 0, gain: .9, speaker: "girl", text: "第一句", url: "/api/assets/sfx.wav", autoSequence: true },
      { id: "script-1-1", kind: "dialogue", shot: 1, offset: 0, gain: .9, speaker: "cat", text: "第二句", url: "/api/assets/sfx.wav", autoSequence: true },
      { id: "manual", kind: "dialogue", shot: 1, offset: 2, gain: .9, speaker: "girl", text: "手动安排", url: "/api/assets/sfx.wav" },
    ], {}, false).id);
    expect(prepared.status, prepared.error).toBe("ready");
    expect(prepared.tracks?.map(track => track.start)).toEqual([0, .28, 2]);
    expect(prepared.tracks?.[1].start).toBeGreaterThan((prepared.tracks?.[0].start ?? 0) + (prepared.tracks?.[0].duration ?? 0));
  });
  it("can replace or remove legacy dialogue without resurrecting the frozen old lines", async () => {
    const { media, run, db } = await fixture();
    run.shots[0].dialogue = "不存在的旧角色：旧台词";
    db.prepare("UPDATE director_runs SET state=? WHERE id=?").run(JSON.stringify(run), run.id);
    const updated = await finish(media, media.prepare(run.id, [{ id: "new", kind: "dialogue", shot: 1, offset: 0, gain: .9, speaker: "new", text: "新台词", url: "/api/assets/sfx.wav" }], {}, false).id);
    expect(updated.status, updated.error).toBe("ready"); expect(updated.tracks).toHaveLength(1); expect(updated.tracks?.[0].text).toBe("新台词");
    const removed = await finish(media, media.prepare(run.id, [], {}, false).id);
    expect(removed.status, removed.error).toBe("ready"); expect(removed.tracks).toEqual([]);
  });
  it("retains completed media on storage failure and recovers without reprocessing", async () => {
    const { media, run, db } = await fixture();
    db.exec(`CREATE TRIGGER reject_ready BEFORE UPDATE ON director_media WHEN NEW.state LIKE '%"status":"ready"%' BEGIN SELECT RAISE(FAIL, 'disk unavailable'); END`);
    const job = media.prepare(run.id, []); await media.close();
    const stalled = media.get(job.id);
    expect(stalled.status).toBe("failed"); expect(stalled.error).toContain("内存保留");
    expect(() => media.prepare(run.id, [])).toThrow("尚未保存");
    db.exec("DROP TRIGGER reject_ready");
    expect(media.get(job.id)).toMatchObject({ id: job.id, status: "ready", tracks: [] });
    expect(media.list(run.id)).toHaveLength(1);
    // 60s 超时：fixture 里要跑真 ffmpeg，全量并行时机器一挤就超默认 5s（同款偶发见
    // 「keeps action SFX…」与「blocks missing voices…」两条，均已放宽）。
  }, 60_000);
  it("extracts the actual end of a prior shot at 24fps for the 48-frame H3 reference loader", async () => {
    const { assets } = await fixture(); const input = path.join(assets, "black-then-white.mp4");
    await runMediaTool("ffmpeg", ["-v", "error", "-nostdin", "-n", "-f", "lavfi", "-i", "color=c=black:s=160x96:r=24:d=2",
      "-f", "lavfi", "-i", "color=c=white:s=160x96:r=24:d=2", "-filter_complex", "[0:v][1:v]concat=n=2:v=1:a=0[out]", "-map", "[out]", "-c:v", "libx264", input], 30_000);
    const url = await motionContext({ filename: "black-then-white.mp4", subfolder: "", type: "upload", url: "/api/assets/black-then-white.mp4", kind: "video" }, { assets, output: assets });
    const file = await resolveLocalMedia(url, { assets, output: assets });
    expect(await probeDeliveryVideo(file)).toMatchObject({ duration: 2, fps: 24, frameCount: 48, hasAudio: true });
    const silence = await runMediaTool("ffmpeg", ["-v", "error", "-i", file, "-af", "astats=metadata=1,ametadata=print:key=lavfi.astats.Overall.Peak_level:file=-", "-f", "null", "-"], 30_000);
    expect(silence).toContain("lavfi.astats.Overall.Peak_level=-inf");
    const metadata = await runMediaTool("ffmpeg", ["-v", "error", "-i", file, "-vf", "signalstats,metadata=print:key=lavfi.signalstats.YAVG:file=-", "-frames:v", "1", "-f", "null", "-"], 30_000);
    expect(metadata).toContain("lavfi.signalstats.YAVG=235");
  });
  // 要在并行跑满 75 个 worker 时跑两条 ffmpeg，默认 5s 会偶发超时；给足余量。
  it("extracts the exact last frame as a still image for first/last-frame chaining", { timeout: 60_000 }, async () => {
    const { assets } = await fixture(); const input = path.join(assets, "black-then-white.mp4");
    await runMediaTool("ffmpeg", ["-v", "error", "-nostdin", "-n", "-f", "lavfi", "-i", "color=c=black:s=160x96:r=24:d=2",
      "-f", "lavfi", "-i", "color=c=white:s=160x96:r=24:d=2", "-filter_complex", "[0:v][1:v]concat=n=2:v=1:a=0[out]", "-map", "[out]", "-c:v", "libx264", input], 30_000);
    const url = await motionLastFrame({ filename: "black-then-white.mp4", subfolder: "", type: "upload", url: "/api/assets/black-then-white.mp4", kind: "video" }, { assets, output: assets });
    expect(url).toMatch(/^\/api\/assets\/motion-last-[a-f0-9-]+\.png$/);
    const file = await resolveLocalMedia(url, { assets, output: assets });
    const metadata = await runMediaTool("ffmpeg", ["-v", "error", "-i", file, "-vf", "signalstats,metadata=print:key=lavfi.signalstats.YAVG:file=-", "-frames:v", "1", "-f", "null", "-"], 30_000);
    expect(metadata).toContain("lavfi.signalstats.YAVG=235");
  });
  it("uses actual edited timing, rejects unapproved exports and confines paths", async () => {
    const { media, run, assets } = await fixture();
    expect(timeline(run)).toMatchObject({ duration: 7, shots: [{ start: 0 }, { start: 3.5 }] });
    const job = await finish(media, media.prepare(run.id, []).id); expect(job.status).toBe("ready");
    expect(() => media.export(run.id, job.id)).toThrow("逐镜查看");
    await expect(resolveLocalMedia("/api/preview?filename=clip.mp4&subfolder=../&type=output", { assets, output: assets })).rejects.toThrow();
    await expect(resolveLocalMedia("https://example.com/a.wav", { assets, output: assets })).rejects.toThrow("本机资产");
  });
  it("keeps action SFX and ambience separate and measures a real two-clip export", async () => {
    const { media, director, run, assets } = await fixture();
    const prepared = await finish(media, media.prepare(run.id, [
      { id: "action", kind: "sfx", shot: 2, offset: .5, gain: .8, url: "/api/assets/sfx.wav" },
      { id: "room", kind: "ambience", shot: 1, offset: 0, duration: 7, gain: .15, url: "/api/assets/sfx.wav" },
    ]).id);
    expect(prepared.status).toBe("ready"); expect(prepared.tracks).toMatchObject([{ kind: "sfx", start: 4, duration: .2 }, { kind: "ambience", start: 0, duration: 7 }]);
    for (const shot of run.shots) director.review(run.id, shot.index, true);
    expect(() => media.export(run.id, prepared.id)).toThrow("试听");
    media.review(prepared.id, true);
    expect(prepared.finishedAt).toBeGreaterThanOrEqual(prepared.createdAt);
    expect(media.get(prepared.id).finishedAt).toBe(prepared.finishedAt);
    const film = await finish(media, media.export(run.id, prepared.id).id);
    expect(film.finishedAt).toBeGreaterThanOrEqual(film.createdAt);
    expect(film.status, film.error).toBe("ready"); expect(film.output).toMatchObject({ duration: 7, fps: 24, frameCount: 168 });
    const measured = await probeDeliveryVideo(path.join(assets, film.output?.filename || "missing"));
    expect(measured).toMatchObject({ hasAudio: true, hasSubtitles: false, width: 256, height: 256 });
  }, 60_000);
  it("blocks missing voices and overflowing cues without publishing an export", async () => {
    const { media, run } = await fixture();
    const noVoice = await finish(media, media.prepare(run.id, [{ id: "say", kind: "dialogue", shot: 1, offset: 0, gain: 1, text: "Hi", speaker: "missing" }]).id);
    expect(noVoice.status).toBe("failed"); expect(noVoice.error).toContain("音色");
    const overflow = await finish(media, media.prepare(run.id, [{ id: "fx", kind: "sfx", shot: 1, offset: 3.45, gain: 1, url: "/api/assets/sfx.wav" }]).id);
    expect(overflow.status).toBe("failed"); expect(overflow.error).toContain("超过"); expect(overflow.output).toBeUndefined();
  });
  // 本地配音走 Windows SAPI，Linux/macOS 上必然失败（其余用例与平台无关），故按平台跳过。
it.skipIf(process.platform !== "win32")("synthesizes two installed Chinese voices without shell interpolation and mixes dialogue with ducked music", async () => {
    const { media, director, run, assets } = await fixture();
    const installed = await listLocalVoices(assets);
    const female = installed.find(voice => voice.language === "zh-CN" && voice.gender === "Female");
    const male = installed.find(voice => voice.language === "zh-CN" && voice.gender === "Male");
    if (!female || !male) throw new Error("This Windows acceptance requires installed male and female Chinese voices");
    const prepared = await finish(media, media.prepare(run.id, [
      { id: "a", kind: "dialogue", shot: 1, offset: 0, gain: .9, text: "回家啦。", speaker: "a" },
      { id: "b", kind: "dialogue", shot: 2, offset: 0, gain: .9, text: "回家啦。", speaker: "b" },
      { id: "music", kind: "music", shot: 1, offset: 0, duration: 7, gain: .1, url: "/api/assets/sfx.wav" },
    ], { a: female.id, b: male.id }).id);
    expect(prepared.status, prepared.error).toBe("ready");
    expect(prepared.tracks?.slice(0, 2).map(track => track.voice)).toEqual([female.id, male.id]);
    const hashes = await Promise.all((prepared.tracks || []).slice(0, 2).map(async track => createHash("sha256").update(await readFile(path.join(assets, track.url.split("/").at(-1) || ""))).digest("hex")));
    expect(hashes[0]).not.toBe(hashes[1]);
    for (const shot of run.shots) director.review(run.id, shot.index, true);
    media.review(prepared.id, true);
    const film = await finish(media, media.export(run.id, prepared.id).id);
    expect(film.status, film.error).toBe("ready");
    expect(await audioDuration(path.join(assets, film.output?.filename || "missing"))).toBeCloseTo(7, 1);
  }, 60_000);
});
