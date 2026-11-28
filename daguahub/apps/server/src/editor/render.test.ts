import { describe, it, expect } from "vitest";
import type { EditorClip, EditorDoc } from "@daguahub/core";
import { buildArgs } from "./filters.js";

const options = { generatedDir: "E:/gen", assetsDir: "E:/assets", catalogDir: "E:/catalog" };

function docWith(clips: EditorDoc["tracks"][number]["clips"], extraTrack?: EditorDoc["tracks"][number]): EditorDoc {
  return {
    version: 1,
    fps: 24,
    width: 1344,
    height: 768,
    tracks: [
      { id: "v1", kind: "video", clips },
      ...(extraTrack ? [extraTrack] : []),
    ],
  };
}

const videoUrl = "/api/library/file?source=generate&path=clips/a.mp4";
const audioUrl = "/api/library/file?source=generate&path=clips/a.wav";

describe("成片渲染参数", () => {
  it("普通片段按 in/frames 取源，不加变速滤镜", () => {
    const doc = docWith([{ id: "c1", source: { kind: "generated", url: videoUrl }, in: 24, frames: 48, start: 0 }]);
    const built = buildArgs(doc, { video: doc.tracks[0].clips, audio: [] }, options, "out.mp4");
    expect(built.error).toBeUndefined();
    const args = built.args.join(" ");
    expect(args).toContain("-ss 1.000");
    expect(args).toContain("-t 2.000");
    expect(args).not.toContain("setpts");
    expect(args).not.toContain("reverse");
  });

  it("倍速片段多取源、用 setpts 拉回输出时长", () => {
    const doc = docWith([{ id: "c1", source: { kind: "generated", url: videoUrl }, in: 0, frames: 48, start: 0, speed: 2 }]);
    const built = buildArgs(doc, { video: doc.tracks[0].clips, audio: [] }, options, "out.mp4");
    const args = built.args.join(" ");
    expect(args).toContain("-t 4.000"); // 2 秒输出 × 2 倍速 = 4 秒源
    expect(args).toContain("setpts=0.50000*PTS");
  });

  it("倒放走 reverse，慢放走 atempo 串级", () => {
    const video: EditorClip[] = [{ id: "c1", source: { kind: "generated", url: videoUrl }, in: 0, frames: 48, start: 0, reverse: true, speed: 0.25 }];
    const audio: EditorClip[] = [{ id: "a1", source: { kind: "generated", url: audioUrl }, in: 0, frames: 48, start: 0, speed: 0.25, volume: 0.5, reverse: true }];
    const doc = docWith(video, { id: "a1", kind: "audio", clips: audio });
    const built = buildArgs(doc, { video, audio }, options, "out.mp4");
    const filter = built.args[built.args.indexOf("-filter_complex") + 1];
    expect(filter).toContain("reverse");
    expect(filter).toContain("setpts=4.00000*PTS");
    expect(filter).toContain("areverse");
    expect(filter).toContain("volume=0.5");
    expect(filter).toContain("atempo=0.5");
  });

  it("越界倍速夹到 0.25–4，不让 ffmpeg 收到非法值", () => {
    const doc = docWith([{ id: "c1", source: { kind: "generated", url: videoUrl }, in: 0, frames: 48, start: 0, speed: 99 }]);
    const built = buildArgs(doc, { video: doc.tracks[0].clips, audio: [] }, options, "out.mp4");
    expect(built.args.join(" ")).toContain("setpts=0.25000*PTS");
  });

  it("图片片段忽略倍速，按定格时长铺帧", () => {
    const doc = docWith([{ id: "c1", source: { kind: "generated", url: "/api/library/file?source=generate&path=still.png" }, in: 0, frames: 24, start: 0, speed: 2 }]);
    const built = buildArgs(doc, { video: doc.tracks[0].clips, audio: [] }, options, "out.mp4");
    const args = built.args.join(" ");
    expect(args).toContain("-loop 1");
    expect(args).toContain("-t 1.000");
    expect(args).not.toContain("setpts");
  });

  it("视频轨为空时给出明确错误而不是静默出空片", () => {
    const doc = docWith([]);
    const built = buildArgs(doc, { video: [], audio: [] }, options, "out.mp4");
    expect(built.error).toContain("视频轨");
  });

  it("带 transition 的接缝用 xfade 重叠，offset 从累计时长扣掉重叠", () => {
    const clips: EditorClip[] = [
      { id: "c1", source: { kind: "generated", url: videoUrl }, in: 0, frames: 48, start: 0 },
      { id: "c2", source: { kind: "generated", url: videoUrl }, in: 0, frames: 48, start: 48, transition: { type: "fade", frames: 12 } },
    ];
    const doc = docWith(clips);
    const built = buildArgs(doc, { video: clips, audio: [] }, options, "out.mp4");
    const filter = built.args[built.args.indexOf("-filter_complex") + 1];
    // 12 帧 / 24fps = 0.5 秒重叠；前面累计 2 秒，所以 offset = 1.5
    expect(filter).toContain("xfade=transition=fade:duration=0.500:offset=1.500");
    expect(filter).not.toContain("concat=n=2");
  });

  it("没有 transition 的接缝仍用 concat，两者可以混在一条链里", () => {
    const clips: EditorClip[] = [
      { id: "c1", source: { kind: "generated", url: videoUrl }, in: 0, frames: 48, start: 0 },
      { id: "c2", source: { kind: "generated", url: videoUrl }, in: 0, frames: 48, start: 48 },
      { id: "c3", source: { kind: "generated", url: videoUrl }, in: 0, frames: 24, start: 96, transition: { type: "fadeblack", frames: 6 } },
    ];
    const doc = docWith(clips);
    const built = buildArgs(doc, { video: clips, audio: [] }, options, "out.mp4");
    const filter = built.args[built.args.indexOf("-filter_complex") + 1];
    expect(filter).toContain("concat=n=2:v=1:a=0");
    // 前两段硬接累计 4 秒，第三段 6 帧 = 0.25 秒重叠 → offset 3.75
    expect(filter).toContain("xfade=transition=fadeblack:duration=0.250:offset=3.750");
  });

  it("转场时长超过相邻片段时夹到较短的一段，不越界", () => {
    const clips: EditorClip[] = [
      { id: "c1", source: { kind: "generated", url: videoUrl }, in: 0, frames: 12, start: 0 },
      { id: "c2", source: { kind: "generated", url: videoUrl }, in: 0, frames: 48, start: 12, transition: { type: "fade", frames: 48 } },
    ];
    const doc = docWith(clips);
    const built = buildArgs(doc, { video: clips, audio: [] }, options, "out.mp4");
    const filter = built.args[built.args.indexOf("-filter_complex") + 1];
    // 前一段只有 12 帧 = 0.5 秒，转场被夹到 0.5 秒
    expect(filter).toContain("duration=0.500:offset=0.000");
  });

  it("音频按同一段的转场做交叉淡化，避免声音比画面早 overlap 秒", () => {
    const video: EditorClip[] = [
      { id: "c1", source: { kind: "generated", url: videoUrl }, in: 0, frames: 48, start: 0 },
      { id: "c2", source: { kind: "generated", url: videoUrl }, in: 0, frames: 48, start: 48, transition: { type: "fade", frames: 12 } },
    ];
    const audio: EditorClip[] = [
      { id: "a1", source: { kind: "generated", url: audioUrl }, in: 0, frames: 48, start: 0 },
      { id: "a2", source: { kind: "generated", url: audioUrl }, in: 0, frames: 48, start: 48 },
    ];
    const doc = docWith(video, { id: "a1", kind: "audio", clips: audio });
    const built = buildArgs(doc, { video, audio }, options, "out.mp4");
    const filter = built.args[built.args.indexOf("-filter_complex") + 1];
    expect(filter).toContain("acrossfade=d=0.500");
    expect(filter).not.toContain("concat=n=2:v=0:a=1");
  });

  it("音频起点对不上任何视频片段时硬接，不错位淡化", () => {
    const video: EditorClip[] = [
      { id: "c1", source: { kind: "generated", url: videoUrl }, in: 0, frames: 48, start: 0 },
      { id: "c2", source: { kind: "generated", url: videoUrl }, in: 0, frames: 48, start: 48, transition: { type: "fade", frames: 12 } },
    ];
    const audio: EditorClip[] = [
      { id: "a1", source: { kind: "generated", url: audioUrl }, in: 0, frames: 48, start: 0 },
      { id: "a2", source: { kind: "generated", url: audioUrl }, in: 0, frames: 48, start: 72 },
    ];
    const doc = docWith(video, { id: "a1", kind: "audio", clips: audio });
    const built = buildArgs(doc, { video, audio }, options, "out.mp4");
    const filter = built.args[built.args.indexOf("-filter_complex") + 1];
    expect(filter).toContain("concat=n=2:v=0:a=1");
    expect(filter).not.toContain("acrossfade");
  });
});
