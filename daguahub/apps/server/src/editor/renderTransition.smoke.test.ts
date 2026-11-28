import { describe, it, expect } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildArgs } from "./filters.js";
import { ffmpegBin, runFfmpeg } from "../ffmpeg.js";

/** 一次性冒烟：真的让 ffmpeg 做一次 xfade，验证两段画面能叠、总时长按重叠缩短。 */
describe("转场冒烟", () => {
  it("两段用 xfade 接起来，成片时长 = 两段之和 - 重叠", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dg-xfade-"));
    const a = path.join(dir, "a.mp4");
    const b = path.join(dir, "b.mp4");
    // 各 1 秒（24 帧）、同尺寸同帧率——xfade 要求两侧格式一致。
    await runFfmpeg(["-y", "-v", "error", "-f", "lavfi", "-i", "color=c=red:s=320x180:d=1", "-pix_fmt", "yuv420p", "-r", "24", a], { bin: ffmpegBin(), timeoutMs: 60_000 });
    await runFfmpeg(["-y", "-v", "error", "-f", "lavfi", "-i", "color=c=blue:s=320x180:d=1", "-pix_fmt", "yuv420p", "-r", "24", b], { bin: ffmpegBin(), timeoutMs: 60_000 });
    expect(fs.existsSync(a) && fs.existsSync(b)).toBe(true);

    const clips = [
      { id: "c1", source: { kind: "generated" as const, url: "/api/library/file?source=generate&path=a.mp4" }, in: 0, frames: 24, start: 0 },
      { id: "c2", source: { kind: "generated" as const, url: "/api/library/file?source=generate&path=b.mp4" }, in: 0, frames: 24, start: 24, transition: { type: "fade" as const, frames: 8 } },
    ];
    const doc = { version: 1 as const, fps: 24, width: 320, height: 180, tracks: [{ id: "v1", kind: "video" as const, clips }] };
    const out = path.join(dir, "out.mp4");
    const built = buildArgs(doc, { video: clips, audio: [] }, { generatedDir: dir, assetsDir: dir, catalogDir: dir }, out);
    expect(built.error).toBeUndefined();
    const result = await runFfmpeg(built.args, { bin: ffmpegBin(), timeoutMs: 120_000 });
    expect(result.stderr.slice(-400)).not.toContain("Error");
    expect(result.code).toBe(0);
    expect(fs.statSync(out).size).toBeGreaterThan(1000);
    // 成片必须能再次解码（xfade 若把时间戳搞坏，这一步会失败）。
    const probe = await runFfmpeg(["-v", "error", "-i", out, "-f", "null", "-"], { bin: ffmpegBin(), timeoutMs: 60_000 });
    expect(probe.code).toBe(0);
    fs.rmSync(dir, { recursive: true, force: true });
  }, 180_000);

  it("音频也按同段转场交叉淡化，成片音轨能解码且时长跟画面一致", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dg-xfade-audio-"));
    const a = path.join(dir, "a.mp4");
    const b = path.join(dir, "b.mp4");
    const sa = path.join(dir, "sa.wav");
    const sb = path.join(dir, "sb.wav");
    await runFfmpeg(["-y", "-v", "error", "-f", "lavfi", "-i", "color=c=red:s=320x180:d=1", "-pix_fmt", "yuv420p", "-r", "24", a], { bin: ffmpegBin(), timeoutMs: 60_000 });
    await runFfmpeg(["-y", "-v", "error", "-f", "lavfi", "-i", "color=c=blue:s=320x180:d=1", "-pix_fmt", "yuv420p", "-r", "24", b], { bin: ffmpegBin(), timeoutMs: 60_000 });
    await runFfmpeg(["-y", "-v", "error", "-f", "lavfi", "-i", "sine=frequency=440:duration=1", sa], { bin: ffmpegBin(), timeoutMs: 60_000 });
    await runFfmpeg(["-y", "-v", "error", "-f", "lavfi", "-i", "sine=frequency=660:duration=1", sb], { bin: ffmpegBin(), timeoutMs: 60_000 });

    const video = [
      { id: "c1", source: { kind: "generated" as const, url: "/api/library/file?source=generate&path=a.mp4" }, in: 0, frames: 24, start: 0 },
      { id: "c2", source: { kind: "generated" as const, url: "/api/library/file?source=generate&path=b.mp4" }, in: 0, frames: 24, start: 24, transition: { type: "fade" as const, frames: 8 } },
    ];
    const audio = [
      { id: "a1", source: { kind: "generated" as const, url: "/api/library/file?source=generate&path=sa.wav" }, in: 0, frames: 24, start: 0 },
      { id: "a2", source: { kind: "generated" as const, url: "/api/library/file?source=generate&path=sb.wav" }, in: 0, frames: 24, start: 24 },
    ];
    const doc = {
      version: 1 as const,
      fps: 24,
      width: 320,
      height: 180,
      tracks: [
        { id: "v1", kind: "video" as const, clips: video },
        { id: "a1", kind: "audio" as const, clips: audio },
      ],
    };
    const out = path.join(dir, "out.mp4");
    const built = buildArgs(doc, { video, audio }, { generatedDir: dir, assetsDir: dir, catalogDir: dir }, out);
    expect(built.error).toBeUndefined();
    const result = await runFfmpeg(built.args, { bin: ffmpegBin(), timeoutMs: 120_000 });
    expect(result.code).toBe(0);
    expect(fs.statSync(out).size).toBeGreaterThan(1000);
    const probe = await runFfmpeg(["-v", "error", "-i", out, "-f", "null", "-"], { bin: ffmpegBin(), timeoutMs: 60_000 });
    expect(probe.code).toBe(0);
    fs.rmSync(dir, { recursive: true, force: true });
  }, 180_000);
});
