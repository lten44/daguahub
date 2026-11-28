import { describe, expect, it } from "vitest";
import { referenceIssue } from "./referenceValidation";

describe("generation reference contract", () => {
  it("accepts the second real output of a single source node", () => {
    expect(referenceIssue("i2i", "qwen21-edit", "参考 @图片 2", { images: ["a", "b"], videos: [], audios: [] })).toBeUndefined();
  });
  it("catches stale mentions after a reference is removed", () => {
    expect(referenceIssue("ref2v", "h3-ref2v", "<Picture 2> @音频 1", { images: ["a"], videos: [], audios: ["voice"] })).toContain("Picture 2");
    expect(referenceIssue("ref2v", "h3-ref2v", "@音频 0", { images: [], videos: [], audios: ["voice"] })).toContain("Audio 0");
  });
  it("rejects an overfull connected set rather than silently selecting nine", () => {
    expect(referenceIssue("ref2v", "h3-ref2v", "", { images: Array.from({ length: 10 }, (_, i) => String(i)), videos: [], audios: [] })).toContain("已选 10");
  });
  it("requires a dialogue track for the audio-driven H3 workflow", () => {
    expect(referenceIssue("ref2v", "h3-audio-drive", "<Audio 1>", { images: ["face"], videos: [], audios: [] })).toContain("参考音频");
    expect(referenceIssue("ref2v", "h3-audio-drive", "<Audio 1>", { images: ["face"], videos: [], audios: ["line"] })).toBeUndefined();
  });
  it("limits inputs to those consumed by the selected workflow", () => {
    const two = { images: ["a", "b"], videos: [], audios: [] };
    expect(referenceIssue("i2v", "h3-t2v", "", two)).toContain("最多使用 1");
    expect(referenceIssue("i2i", "moss-edit", "", two)).toContain("最多使用 1");
    expect(referenceIssue("i2i", "qwen21-edit", "", two)).toBeUndefined();
    expect(referenceIssue("t2i", "qwen21-pro", "", two)).toContain("不使用图片参考");
  });
});
