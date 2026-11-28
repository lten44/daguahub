import { describe, expect, it } from "vitest";
import { localScript, parseAiScript } from "./drama/storyboardScript.js";

describe("script import", () => {
  it("creates editable shots and stable roles, keeping dialogue out of visual prompts", () => {
    const board = localScript("[3.5s] 场景：家门口\n画面：橘猫走到门前停下\n女孩：回家啦。\n\n[2秒] 场景：家门口\n画面：女孩蹲下抚摸猫\n女孩：乖猫猫。", "猫");
    expect(board.shots).toMatchObject([{ start: 0, end: 3.5, duration: 3.5, characters: ["character-1"] }, { start: 3.5, end: 5.5, duration: 2, characters: ["character-1"] }]);
    expect(board.shots[0].promptImage).not.toContain("回家啦"); expect(board.shots[0].dialogue).toBe("女孩：回家啦。");
    expect(board.shots[1].continuity).toBe("家门口"); expect(board.analyzer).toBe("local-paragraph-draft");
  });
  it("rejects impossible durations and invalid AI cast rather than fabricating success", () => {
    expect(() => localScript("[18s] action", "x")).toThrow("1–15");
    expect(() => parseAiScript({ title: "x", cast: [], shots: [{ duration: 2, action: "x", promptImage: "x", promptVideo: "x", characters: ["missing"] }] }, "x")).toThrow("未定义");
    const ai = parseAiScript({ title: "x", cast: [], shots: [{ duration: 2.5, action: "x", promptImage: "x", promptVideo: "x" }] }, "source");
    expect(ai.shots[0]).toMatchObject({ start: 0, end: 2.5 }); expect(ai.script).toBe("source");
  });
  it("preserves an explicit still and its subsequent motion without merging incompatible states", () => {
    const board = localScript("[3s] 场景：办公室\n画面：巨猫前爪触碰窗玻璃\n图片：肉垫竖起抵住尚未破裂的玻璃\n视频：从抵住玻璃开始，裂纹扩散，碎片向室内落下\n旁白：它来接我了。", "破窗");
    expect(board.shots[0].promptImage).toBe("肉垫竖起抵住尚未破裂的玻璃");
    expect(board.shots[0].promptVideo).toBe("从抵住玻璃开始，裂纹扩散，碎片向室内落下");
    expect(board.shots[0].action).not.toContain("碎片");
    expect(board.shots[0].promptImage).not.toContain("它来接我了");
    const onlyPrompts = localScript("图片：女主坐在朝上的肉垫上\n视频：猫爪保持水平缓缓抬升", "承托");
    expect(onlyPrompts.shots[0].action).toBe("女主坐在朝上的肉垫上");
    expect(onlyPrompts.shots[0].promptVideo).toBe("猫爪保持水平缓缓抬升");
  });
});
