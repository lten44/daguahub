import { useCallback, useRef, useState, type MutableRefObject } from "react";
import type { CanvasInfo } from "../api";
import type { ConfirmOptions } from "../ui/ConfirmDialog";

export interface CanvasActionsApi {
  create: (name: string) => Promise<CanvasInfo>;
  rename: (id: string, name: string) => Promise<unknown>;
  remove: (id: string) => Promise<unknown>;
}

export interface CanvasActionsOptions {
  canvasId: string;
  canvasName: string;
  canvases: CanvasInfo[];
  /** 当前画布允许保存（加载未完成/已失败时为 false）。 */
  canSave: (id: string) => boolean;
  /** 切走前先封住旧画布的写入。 */
  beginGuard: () => void;
  persist: () => Promise<void>;
  markSaveError: () => void;
  setCanvases: (updater: (current: CanvasInfo[]) => CanvasInfo[]) => void;
  setLoaded: (value: boolean) => void;
  resetFit: () => void;
  closeMenu: () => void;
  toast: (message: string) => void;
  /** 切到某画布（只改 id/name，加载由 useCanvasLoad 负责）。 */
  activate: (id: string, name: string) => void;
  api: CanvasActionsApi;
  /** 可共享外部的「正在切换」标记（组件别处也要判断）。 */
  switchingRef?: MutableRefObject<boolean>;
  promptName?: (title: string, initial: string) => string | null;
  confirm?: (options: ConfirmOptions) => Promise<boolean>;
}

const defaultPrompt = (title: string, initial: string) => window.prompt(title, initial)?.trim() ?? null;

export function useCanvasActions(options: CanvasActionsOptions) {
  const ref = useRef(options);
  ref.current = options;
  const internalSwitching = useRef(false);
  const switching = options.switchingRef ?? internalSwitching;
  const [savingBeforeSwitch, setSavingBeforeSwitch] = useState(false);

  /** 切换画布：先保存当前画布，失败则留在原画布；成功后封旧写入并改指针。 */
  const switchCanvas = useCallback(async (next: CanvasInfo): Promise<boolean> => {
    if (switching.current) return false;
    const cur = ref.current;
    if (next.id === cur.canvasId) {
      cur.closeMenu();
      return true;
    }
    switching.current = true;
    setSavingBeforeSwitch(true);
    try {
      if (cur.canSave(cur.canvasId)) await cur.persist();
    } catch {
      cur.markSaveError();
      cur.toast("保存失败，已保留当前画布并停止切换；恢复连接后再试。");
      return false;
    } finally {
      switching.current = false;
      setSavingBeforeSwitch(false);
    }
    cur.beginGuard();
    cur.setLoaded(false);
    cur.resetFit();
    cur.closeMenu();
    cur.activate(next.id, next.name);
    return true;
  }, []);

  const createNewCanvas = useCallback(async () => {
    const cur = ref.current;
    const name = (cur.promptName ?? defaultPrompt)("新画布名称", "新画布");
    if (!name) return;
    try {
      const info = await cur.api.create(name);
      cur.setCanvases((current) => [info, ...current]);
      await switchCanvas(info);
    } catch (error) {
      cur.toast(`新建画布失败：${String(error)}`);
    }
  }, [switchCanvas]);

  const renameCurrentCanvas = useCallback(async () => {
    const cur = ref.current;
    const name = (cur.promptName ?? defaultPrompt)("画布名称", cur.canvasName);
    if (!name || name === cur.canvasName) return;
    try {
      await cur.api.rename(cur.canvasId, name);
      cur.setCanvases((current) =>
        current.map((item) => (item.id === cur.canvasId ? { ...item, name } : item)),
      );
      cur.activate(cur.canvasId, name);
    } catch (error) {
      cur.toast(`重命名失败：${String(error)}`);
    }
  }, []);

  const deleteCurrentCanvas = useCallback(async () => {
    const cur = ref.current;
    if (cur.canvases.length <= 1) {
      cur.toast("至少保留一个画布");
      return;
    }
    const confirmed = await cur.confirm?.({
      title: `删除画布「${cur.canvasName}」？`,
      body: "画布里的节点会一起删掉，删完无法恢复。",
      confirmText: "删除",
      danger: true,
    });
    if (!confirmed) return;
    try {
      await cur.api.remove(cur.canvasId);
      const remaining = cur.canvases.filter((item) => item.id !== cur.canvasId);
      cur.setCanvases(() => remaining);
      const next = remaining[0];
      cur.setLoaded(false);
      cur.resetFit();
      cur.closeMenu();
      if (next) cur.activate(next.id, next.name);
    } catch (error) {
      cur.toast(`删除画布失败：${String(error)}`);
    }
  }, []);

  const renameAnyCanvas = useCallback(async (canvas: CanvasInfo) => {
    const cur = ref.current;
    const name = (cur.promptName ?? defaultPrompt)("画板名称", canvas.name);
    if (!name || name === canvas.name) return;
    try {
      await cur.api.rename(canvas.id, name);
      cur.setCanvases((current) =>
        current.map((item) => (item.id === canvas.id ? { ...item, name } : item)),
      );
      if (canvas.id === cur.canvasId) cur.activate(canvas.id, name);
    } catch (error) {
      cur.toast(`重命名失败：${String(error)}`);
    }
  }, []);

  const deleteAnyCanvas = useCallback(
    async (canvas: CanvasInfo) => {
      const cur = ref.current;
      if (cur.canvases.length <= 1) {
        cur.toast("至少保留一个画板");
        return;
      }
      const confirmed = await cur.confirm?.({
        title: `删除画板「${canvas.name}」？`,
        body: "画板里的节点会一起删掉，无法撤销。",
        confirmText: "删除",
        danger: true,
      });
      if (!confirmed) return;
      if (canvas.id === cur.canvasId) {
        await deleteCurrentCanvas();
        return;
      }
      try {
        await cur.api.remove(canvas.id);
        cur.setCanvases((current) => current.filter((item) => item.id !== canvas.id));
      } catch (error) {
        cur.toast(`删除失败：${String(error)}`);
      }
    },
    [deleteCurrentCanvas],
  );

  return {
    savingBeforeSwitch,
    switchCanvas,
    createNewCanvas,
    renameCurrentCanvas,
    deleteCurrentCanvas,
    renameAnyCanvas,
    deleteAnyCanvas,
  };
}
