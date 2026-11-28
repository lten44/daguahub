export type ShortcutAction =
  | "escape"
  | "delete"
  | "selectAll"
  | "duplicate"
  | "copy"
  | "paste"
  | "undo"
  | "redo"
  | "fit"
  | "tidy"
  | "group"
  | "ungroup"
  | null;

export interface ShortcutEventLike {
  key: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  shiftKey?: boolean;
}

/** 画布快捷键的唯一判定表（纯函数，便于单测）。 */
export function resolveShortcut(event: ShortcutEventLike): ShortcutAction {
  const mod = Boolean(event.ctrlKey || event.metaKey);
  const key = event.key.toLowerCase();
  if (event.key === "Escape") return "escape";
  if (event.key === "Delete" || event.key === "Backspace") return "delete";
  if (mod && key === "a") return "selectAll";
  if (mod && key === "d") return "duplicate";
  if (mod && key === "c") return "copy";
  if (mod && key === "v") return "paste";
  if (mod && key === "z") return event.shiftKey ? "redo" : "undo";
  if (!mod && key === "f") return "fit";
  if (!mod && key === "t") return "tidy";
  if (!mod && key === "g") return event.shiftKey ? "ungroup" : "group";
  return null;
}

/** 焦点在输入控件里时不响应快捷键。 */
export function isEditableTarget(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    Boolean(target.closest('input, textarea, select, [contenteditable="true"]'))
  );
}
