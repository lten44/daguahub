/**
 * 输入法（IME）安全的 Enter 判定。
 *
 * 中文/日文/韩文输入法在**确认候选词**时也会触发 `keydown` 的 Enter：
 * 此时 `event.isComposing` 为 true（Safari 上有事件乱序 bug，还会退化成 `keyCode === 229`）。
 * 如果直接用 `event.key === "Enter"` 提交/选中，用户正在选字时就会被提前提交，
 * 发出一句没输入完的半截话 —— 这在中文场景下几乎必现。
 *
 * 另外 Safari 在 `compositionend` 与确认 Enter 的投递顺序上和 Chrome 相反，
 * 所以按现代 Web 指南的建议，把 `isComposing` 与 `keyCode === 229` 一起判。
 *
 * 只处理「裸 Enter」：带修饰键（Ctrl/⌘/Shift/Alt）的组合键不会被输入法占用，无需判断。
 */

type KeyLike = {
  key: string;
  shiftKey?: boolean;
  metaKey?: boolean;
  ctrlKey?: boolean;
  altKey?: boolean;
  isComposing?: boolean;
  keyCode?: number;
  nativeEvent?: { isComposing?: boolean; keyCode?: number };
};

/** 事件是否正处于输入法候选态（含 Safari 的 229 兜底）。 */
export function isImeComposing(event: KeyLike): boolean {
  const native = event.nativeEvent ?? event;
  return Boolean(native.isComposing) || native.keyCode === 229;
}

/** 是否是一个可以直接触发提交/选中的裸 Enter（已排除修饰键与输入法候选）。 */
export function isPlainEnter(event: KeyLike): boolean {
  return (
    event.key === "Enter" &&
    !event.shiftKey &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.altKey &&
    !isImeComposing(event)
  );
}
