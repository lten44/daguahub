import { describe, it, expect } from "vitest";
import type { EditorDoc } from "@daguahub/core";
import {
  beatCandidates,
  canSplit,
  docDuration,
  moveClip,
  removeClip,
  rippleDeleteRange,
  snapCandidates,
  snapFrame,
  splitClip,
  trimClip,
  trackDuration,
} from "./timelineMath";

function doc(): EditorDoc {
  return {
    version: 1,
    fps: 24,
    width: 1344,
    height: 768,
    tracks: [
      {
        id: "v1",
        kind: "video",
        clips: [
          { id: "c1", source: { kind: "import", url: "/api/assets/a.mp4" }, in: 0, frames: 48, start: 0 },
          { id: "c2", source: { kind: "import", url: "/api/assets/b.mp4" }, in: 0, frames: 24, start: 48 },
        ],
      },
      { id: "a1", kind: "audio", clips: [] },
    ],
  };
}

describe("timelineMath", () => {
  it("吸附命中容差内的最近点", () => {
    expect(snapFrame(45, [0, 48, 72], 4)).toBe(48);
    expect(snapFrame(40, [0, 48, 72], 4)).toBe(40);
  });

  it("移动片段只改 start 且不为负", () => {
    const next = moveClip(doc(), "v1", "c2", -10);
    expect(next.tracks[0].clips[1].start).toBe(0);
    expect(next.tracks[0].clips[1].frames).toBe(24);
  });

  it("裁剪左边缘同步改 in 与 frames", () => {
    const next = trimClip(doc(), "v1", "c1", "start", 12);
    const clip = next.tracks[0].clips[0];
    expect(clip.start).toBe(12);
    expect(clip.in).toBe(12);
    expect(clip.frames).toBe(36);
  });

  it("裁剪右边缘不低于 1 帧", () => {
    const next = trimClip(doc(), "v1", "c1", "end", 0);
    expect(next.tracks[0].clips[0].frames).toBe(1);
  });

  it("裁剪不越过源起点（in 不小于 0）", () => {
    const next = trimClip(doc(), "v1", "c1", "start", -20);
    expect(next.tracks[0].clips[0].in).toBe(0);
    expect(next.tracks[0].clips[0].start).toBe(0);
  });

  it("拆分生成两段，长度相加不变", () => {
    const next = splitClip(doc(), "v1", "c1", 20);
    const clips = next.tracks[0].clips;
    expect(clips).toHaveLength(3);
    expect(clips[0].frames).toBe(20);
    expect(clips[1].start).toBe(20);
    expect(clips[1].in).toBe(20);
    expect(clips[0].frames + clips[1].frames).toBe(48);
  });

  it("拆分点贴边则原样返回", () => {
    const next = splitClip(doc(), "v1", "c1", 0);
    expect(next.tracks[0].clips).toHaveLength(2);
    expect(canSplit(doc(), "v1", "c1", 0)).toBe(false);
    expect(canSplit(doc(), "v1", "c1", 24)).toBe(true);
  });

  it("区间删除挖空并左移后续片段", () => {
    const next = rippleDeleteRange(doc(), "v1", 24, 24);
    const clips = next.tracks[0].clips;
    expect(clips[0].frames).toBe(24);
    expect(clips[1].start).toBe(24);
  });

  it("区间删除覆盖整个片段时该片段消失", () => {
    const next = rippleDeleteRange(doc(), "v1", 0, 48);
    const clips = next.tracks[0].clips;
    expect(clips).toHaveLength(1);
    expect(clips[0].start).toBe(0);
    expect(clips[0].frames).toBe(24);
  });

  it("删除片段", () => {
    const next = removeClip(doc(), "v1", "c1");
    expect(next.tracks[0].clips).toHaveLength(1);
  });

  it("轨道与全片时长", () => {
    const d = doc();
    expect(trackDuration(d.tracks[0])).toBe(72);
    expect(docDuration(d)).toBe(72);
  });
});

describe("????", () => {
  it("??????null ?????????", () => {
    expect(beatCandidates({ bpm: 120, grid: [0, 0.5, 1.25], hits: [] }, 24)).toEqual([0, 12, 30]);
    expect(beatCandidates(null, 24)).toEqual([]);
    expect(beatCandidates({ bpm: null, grid: [], hits: [] }, 24)).toEqual([]);
  });

  it("??????????????", () => {
    const base = snapCandidates(doc());
    const withBeats = snapCandidates(doc(), undefined, beatCandidates({ bpm: 120, grid: [0.5], hits: [] }, 24));
    expect(base).not.toContain(12);
    expect(withBeats).toContain(12);
    // ??????? snapFrame ????
    expect([...withBeats].sort((a, b) => a - b)).toEqual(withBeats);
  });
});
