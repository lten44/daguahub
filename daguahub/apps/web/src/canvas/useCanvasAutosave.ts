import { useCallback, useEffect, useRef, useState } from "react";

export type CanvasSaveState = "idle" | "saving" | "saved" | "error";

export interface CanvasAutosaveOptions {
  /** 是否允许自动保存（通常是「画布已成功加载」）。 */
  enabled: boolean;
  /** 保存前的守卫：切画布/未加载时返回 false，防止把空画布写到别的画布上。 */
  canSave: () => boolean;
  /** 任一值变化就触发一次防抖保存（节点、连线、画布名、画布 id 等）。 */
  watch: unknown;
  /** 真正落盘的函数；抛错视为保存失败。 */
  save: () => Promise<void>;
  debounceMs?: number;
}

export interface CanvasAutosave {
  saveState: CanvasSaveState;
  savedAt: number | null;
  /** 读取成功后外部把状态标成已保存（附带服务端的 updatedAt）。 */
  markSaved: (at?: number | null) => void;
  markError: () => void;
  /** 立刻保存一次（切画布前用），失败会抛出。 */
  saveNow: () => Promise<void>;
}

/**
 * 画布防抖自动保存：watch 变化 → 600ms 后落盘，期间任何新变化重置计时；
 * 变化一发生就先置 saving，保证状态栏不会停在「已保存」误导用户。
 * 用 ref 持有 save/canSave，避免每次渲染换函数把计时器打断。
 */
export function useCanvasAutosave({ enabled, canSave, watch, save, debounceMs = 600 }: CanvasAutosaveOptions): CanvasAutosave {
  const [saveState, setSaveState] = useState<CanvasSaveState>("idle");
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const saveRef = useRef(save);
  const canSaveRef = useRef(canSave);
  saveRef.current = save;
  canSaveRef.current = canSave;

  const markSaved = useCallback((at?: number | null) => {
    setSaveState("saved");
    if (at !== undefined) setSavedAt(at);
  }, []);

  const markError = useCallback(() => setSaveState("error"), []);

  const saveNow = useCallback(async () => {
    if (!canSaveRef.current()) throw new Error("当前画布尚未成功加载，不能保存。");
    await saveRef.current();
  }, []);

  useEffect(() => {
    if (!enabled || !canSaveRef.current()) return;
    let cancelled = false;
    setSaveState("saving");
    const timer = window.setTimeout(() => {
      saveRef
        .current()
        .then(() => {
          if (cancelled) return;
          setSaveState("saved");
          setSavedAt(Date.now());
        })
        .catch(() => {
          if (!cancelled) setSaveState("error");
        });
    }, debounceMs);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [enabled, watch, debounceMs]);

  return { saveState, savedAt, markSaved, markError, saveNow };
}
