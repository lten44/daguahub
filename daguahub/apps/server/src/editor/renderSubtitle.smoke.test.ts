import { describe, it, expect } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildArgs } from "./filters.js";
import { resolveFontFile } from "./text.js";
import { ffmpegBin, runFfmpeg } from "../ffmpeg.js";

/** 一次性冒烟：真的让 ffmpeg 出一段带字幕的片子，验证滤镜链与转义。 */
describe("字幕烧录冒烟", () => {
  it("拼出来的滤镜链能被 ffmpeg 接受并产出文件", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dg-text-"));
    const src = path.join(dir, "clip.mp4");
    await runFfmpeg(["-y", "-v", "error", "-f", "lavfi", "-i", "color=c=navy:s=320x180:d=2", "-pix_fmt", "yuv420p", src], { bin: ffmpegBin(), timeoutMs: 60_000 });
    expect(fs.existsSync(src)).toBe(true);

    const doc = {
      version: 1 as const,
      fps: 24,
      width: 320,
      height: 180,
      tracks: [
        { id: "v1", kind: "video" as const, clips: [{ id: "c1", source: { kind: "generated" as const, url: "/api/library/file?source=generate&path=clip.mp4" }, in: 0, frames: 36, start: 0 }] },
        { id: "s1", kind: "subtitle" as const, clips: [{ id: "s1c", source: { kind: "generated" as const }, in: 0, frames: 36, start: 0, text: "字幕冒烟测试" }] },
      ],
    };
    const out = path.join(dir, "out.mp4");
    const built = buildArgs(
      doc,
      { video: doc.tracks[0].clips, audio: [] },
      { generatedDir: dir, assetsDir: dir, catalogDir: dir },
      out,
      { tempDir: dir, fontFile: resolveFontFile() ?? "", writeText: (file, text) => fs.writeFileSync(file, text, "utf8") },
    );
    expect(built.error).toBeUndefined();
    const result = await runFfmpeg(built.args, { bin: ffmpegBin(), timeoutMs: 120_000 });
    expect(result.stderr.slice(-400)).not.toContain("Error");
    expect(result.code).toBe(0);
    expect(fs.statSync(out).size).toBeGreaterThan(1000);
    fs.rmSync(dir, { recursive: true, force: true });
  }, 180_000);

  it("长句折行后叠多条 drawtext，ffmpeg 依然接受", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dg-text-wrap-"));
    const src = path.join(dir, "clip.mp4");
    await runFfmpeg(["-y", "-v", "error", "-f", "lavfi", "-i", "color=c=black:s=320x180:d=2", "-pix_fmt", "yuv420p", src], { bin: ffmpegBin(), timeoutMs: 60_000 });

    const longText = "这一句字幕特意写得很长，用来验证折行以后每一行都落在画面安全区里，而不是被右边框裁掉";
    const doc = {
      version: 1 as const,
      fps: 24,
      width: 320,
      height: 180,
      tracks: [
        { id: "v1", kind: "video" as const, clips: [{ id: "c1", source: { kind: "generated" as const, url: "/api/library/file?source=generate&path=clip.mp4" }, in: 0, frames: 36, start: 0 }] },
        { id: "s1", kind: "subtitle" as const, clips: [{ id: "s1c", source: { kind: "generated" as const }, in: 0, frames: 36, start: 0, text: longText }] },
      ],
    };
    const out = path.join(dir, "out.mp4");
    const written: string[] = [];
    const built = buildArgs(
      doc,
      { video: doc.tracks[0].clips, audio: [] },
      { generatedDir: dir, assetsDir: dir, catalogDir: dir },
      out,
      {
        tempDir: dir,
        fontFile: resolveFontFile() ?? "",
        writeText: (file, text) => {
          written.push(text);
          fs.writeFileSync(file, text, "utf8");
        },
      },
    );
    expect(built.error).toBeUndefined();
    // 320 宽 × 88% ≈ 281 px，字号 8（180×4.5%）→ 一行约 35 em，这句必然折行。
    expect(written.length).toBeGreaterThan(1);
    const result = await runFfmpeg(built.args, { bin: ffmpegBin(), timeoutMs: 120_000 });
    expect(result.code).toBe(0);
    expect(result.stderr.slice(-400)).not.toContain("Error");
    expect(fs.statSync(out).size).toBeGreaterThan(1000);
    fs.rmSync(dir, { recursive: true, force: true });
  }, 180_000);
});
