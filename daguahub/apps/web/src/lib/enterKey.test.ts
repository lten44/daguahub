import { describe, expect, it } from "vitest";
import { isImeComposing, isPlainEnter } from "./enterKey";

/**
 * 这两条判定是中文输入体验的护栏：漏判一次，用户选字时按的那下 Enter
 * 就会把半截话发出去 / 把素材选走。
 *
 * 事件形状按真实浏览器给：React 合成事件把原生属性挂在 nativeEvent 上，
 * 原生监听器则直接用事件本身 —— 两种都要覆盖。
 */
describe("isImeComposing", () => {
  it("把组字中的 Enter 当作输入法确认", () => {
    expect(isImeComposing({ key: "Enter", isComposing: true })).toBe(true);
  });

  it("兜住 Safari 的 keyCode 229（组字确认的 Enter 不带 isComposing）", () => {
    expect(isImeComposing({ key: "Enter", isComposing: false, keyCode: 229 })).toBe(true);
  });

  it("读取 React 合成事件上的 nativeEvent", () => {
    expect(isImeComposing({ key: "Enter", nativeEvent: { isComposing: true } })).toBe(true);
    expect(isImeComposing({ key: "Enter", nativeEvent: { keyCode: 229 } })).toBe(true);
  });

  it("普通 Enter 不算组字", () => {
    expect(isImeComposing({ key: "Enter" })).toBe(false);
    expect(isImeComposing({ key: "Enter", isComposing: false, keyCode: 13 })).toBe(false);
    expect(isImeComposing({ key: "Enter", nativeEvent: { isComposing: false, keyCode: 13 } })).toBe(false);
  });

  it("对非 Enter 键同样只看组字状态", () => {
    expect(isImeComposing({ key: "a", isComposing: true })).toBe(true);
  });
});

describe("isPlainEnter", () => {
  it("裸 Enter 可以提交", () => {
    expect(isPlainEnter({ key: "Enter" })).toBe(true);
  });

  it("带修饰键的组合键交给各自的快捷键处理", () => {
    expect(isPlainEnter({ key: "Enter", shiftKey: true })).toBe(false);
    expect(isPlainEnter({ key: "Enter", ctrlKey: true })).toBe(false);
    expect(isPlainEnter({ key: "Enter", metaKey: true })).toBe(false);
    expect(isPlainEnter({ key: "Enter", altKey: true })).toBe(false);
  });

  it("组字中的 Enter 一律不提交（含 229 兜底）", () => {
    expect(isPlainEnter({ key: "Enter", isComposing: true })).toBe(false);
    expect(isPlainEnter({ key: "Enter", keyCode: 229 })).toBe(false);
  });

  it("其它键不触发", () => {
    expect(isPlainEnter({ key: "Escape" })).toBe(false);
    expect(isPlainEnter({ key: " " })).toBe(false);
  });
});
