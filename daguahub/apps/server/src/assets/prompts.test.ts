import { describe, expect, it } from "vitest";
import { buildSlotPrompt, pickAnchorSlot } from "./prompts.js";

describe("buildSlotPrompt", () => {
  it("人物正面：主体、全身、一致性锚与背景齐全", () => {
    const prompt = buildSlotPrompt({ name: "沈青禾", note: "民国女学生", kind: "character", slotKey: "front", label: "正面" });
    expect(prompt).toContain("「沈青禾」");
    expect(prompt).toContain("（民国女学生）");
    expect(prompt).toContain("正面全身照");
    expect(prompt).toContain("保持一致");
    expect(prompt).toContain("浅灰背景");
  });

  it("场景上帝视角：强调俯视布局且不出现人物", () => {
    const prompt = buildSlotPrompt({ name: "老宅正厅", kind: "scene", slotKey: "god", label: "上帝视角" });
    expect(prompt).toContain("上帝视角");
    expect(prompt).toContain("不出现人物");
    expect(prompt).not.toContain("（");
  });

  it("道具细节：突出材质与做工", () => {
    const prompt = buildSlotPrompt({ name: "玉佩", kind: "prop", slotKey: "detail", label: "细节" });
    expect(prompt).toContain("局部特写");
    expect(prompt).toContain("材质与做工");
  });

  it("未知槽位回退到 label，未知类型回退到 other 文案", () => {
    const prompt = buildSlotPrompt({ name: "X", kind: "other", slotKey: "weird", label: "自定义视角" });
    expect(prompt).toContain("自定义视角");
    expect(prompt).toContain("同一主体");
  });
});

describe("pickAnchorSlot", () => {
  const slots = [
    { key: "front", label: "正面", url: "" },
    { key: "face", label: "面部特写", url: "/a.png" },
    { key: "side", label: "侧面", url: "/b.png" },
  ] as never;

  it("优先按锚点顺序取第一个有图的槽", () => {
    expect(pickAnchorSlot({ kind: "character", slots }, ["front", "face"] as never)?.key).toBe("face");
  });

  it("锚点都为空时退首个有图槽，全空返回 undefined", () => {
    expect(pickAnchorSlot({ kind: "character", slots }, ["three_quarter"] as never)?.key).toBe("face");
    const empty = [{ key: "front", label: "正面", url: "" }] as never;
    expect(pickAnchorSlot({ kind: "character", slots: empty }, ["front"] as never)).toBeUndefined();
  });
});
