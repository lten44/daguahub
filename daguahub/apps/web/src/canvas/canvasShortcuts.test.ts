import { describe, expect, it } from "vitest";
import { resolveShortcut } from "./canvasShortcuts";

describe("resolveShortcut", () => {
  it("Escape / Delete / Backspace", () => {
    expect(resolveShortcut({ key: "Escape" })).toBe("escape");
    expect(resolveShortcut({ key: "Delete" })).toBe("delete");
    expect(resolveShortcut({ key: "Backspace" })).toBe("delete");
  });

  it("Ctrl 组合：全选/副本/复制/粘贴", () => {
    expect(resolveShortcut({ key: "a", ctrlKey: true })).toBe("selectAll");
    expect(resolveShortcut({ key: "D", ctrlKey: true })).toBe("duplicate");
    expect(resolveShortcut({ key: "c", metaKey: true })).toBe("copy");
    expect(resolveShortcut({ key: "v", ctrlKey: true })).toBe("paste");
  });

  it("撤销/重做按 shift 区分", () => {
    expect(resolveShortcut({ key: "z", ctrlKey: true })).toBe("undo");
    expect(resolveShortcut({ key: "z", ctrlKey: true, shiftKey: true })).toBe("redo");
  });

  it("无修饰键：F 适配 / T 整理 / G 分组 / Shift+G 解组", () => {
    expect(resolveShortcut({ key: "f" })).toBe("fit");
    expect(resolveShortcut({ key: "t" })).toBe("tidy");
    expect(resolveShortcut({ key: "g" })).toBe("group");
    expect(resolveShortcut({ key: "G", shiftKey: true })).toBe("ungroup");
  });

  it("Ctrl+G 不触发分组、无关按键返回 null", () => {
    expect(resolveShortcut({ key: "g", ctrlKey: true })).toBeNull();
    expect(resolveShortcut({ key: "k" })).toBeNull();
  });
});
