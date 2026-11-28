import { describe, expect, it } from "vitest";
import { fillFrameFor, fillModelFor } from "./useAssetFill";

describe("fillFrameFor", () => {
  it("人物竖构图、场景横构图、道具方图", () => {
    expect(fillFrameFor("character")).toEqual({ width: 832, height: 1216 });
    expect(fillFrameFor("scene")).toEqual({ width: 1216, height: 832 });
    expect(fillFrameFor("prop")).toEqual({ width: 1024, height: 1024 });
    expect(fillFrameFor("other")).toEqual({ width: 1024, height: 1024 });
  });
});

describe("fillModelFor", () => {
  it("有参考图走图生图，没有走文生图", () => {
    const base = { slotKey: "front" as const, label: "正面", prompt: "p" };
    expect(fillModelFor({ ...base, referenceUrl: "/x.png" })).toEqual({ modelId: "qwen21-edit", mode: "i2i" });
    expect(fillModelFor(base)).toEqual({ modelId: "qwen21-pro", mode: "t2i" });
  });
});
