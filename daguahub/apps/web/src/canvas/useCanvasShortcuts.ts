import { useEffect, useRef } from "react";
import { isEditableTarget, resolveShortcut } from "./canvasShortcuts";

export interface CanvasShortcutHandlers {
  escape: () => void;
  delete: () => void;
  selectAll: () => void;
  duplicate: () => void;
  copy: () => void;
  paste: () => void;
  undo: () => void;
  redo: () => void;
  fit: () => void;
  tidy: () => void;
  group: () => void;
  ungroup: () => void;
}

export interface CanvasShortcutOptions {
  enabled: boolean;
  handlers: CanvasShortcutHandlers;
}

/** 画布快捷键绑定：判定逻辑在 canvasShortcuts.ts，这里只做事件接线。 */
export function useCanvasShortcuts({ enabled, handlers }: CanvasShortcutOptions): void {
  const ref = useRef({ enabled, handlers });
  ref.current = { enabled, handlers };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!ref.current.enabled) return;
      if (isEditableTarget(event.target)) return;
      const action = resolveShortcut(event);
      if (!action) return;
      event.preventDefault();
      ref.current.handlers[action]();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);
}
