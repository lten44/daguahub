// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useCanvasActions, type CanvasActionsOptions } from "./useCanvasActions";
import type { CanvasInfo } from "../api";

const info = (id: string, name = id): CanvasInfo => ({ id, name, updatedAt: 0 }) as CanvasInfo;

function setup(overrides: Partial<CanvasActionsOptions> = {}) {
  const persist = vi.fn(async () => {});
  const beginGuard = vi.fn();
  const toast = vi.fn();
  const activate = vi.fn();
  const setCanvases = vi.fn();
  const setLoaded = vi.fn();
  const resetFit = vi.fn();
  const closeMenu = vi.fn();
  const api = {
    create: vi.fn(async (name: string) => info("new", name)),
    rename: vi.fn(async () => ({})),
    remove: vi.fn(async () => ({})),
  };
  const options: CanvasActionsOptions = {
    canvasId: "a",
    canvasName: "画布A",
    canvases: [info("a", "画布A"), info("b", "画布B")],
    canSave: () => true,
    beginGuard,
    persist,
    markSaveError: vi.fn(),
    setCanvases,
    setLoaded,
    resetFit,
    closeMenu,
    toast,
    activate,
    api,
    promptName: () => null,
    confirm: async () => true,
    ...overrides,
  };
  const view = renderHook(() => useCanvasActions(options));
  return { view, persist, beginGuard, toast, activate, setCanvases, setLoaded, resetFit, closeMenu, api, options };
}

describe("useCanvasActions", () => {
  it("切换画布：先保存，再封旧写入并改指针", async () => {
    const { view, persist, beginGuard, activate, closeMenu, setLoaded } = setup();
    let ok = false;
    await act(async () => {
      ok = await view.result.current.switchCanvas(info("b", "画布B"));
    });
    expect(ok).toBe(true);
    expect(persist).toHaveBeenCalledTimes(1);
    expect(beginGuard).toHaveBeenCalledTimes(1);
    expect(setLoaded).toHaveBeenCalledWith(false);
    expect(activate).toHaveBeenCalledWith("b", "画布B");
  });

  it("切到当前画布直接返回 true，不保存", async () => {
    const { view, persist, activate } = setup();
    let ok = false;
    await act(async () => {
      ok = await view.result.current.switchCanvas(info("a", "画布A"));
    });
    expect(ok).toBe(true);
    expect(persist).not.toHaveBeenCalled();
    expect(activate).not.toHaveBeenCalled();
  });

  it("保存失败时留在原画布并提示", async () => {
    const { view, toast, activate, beginGuard, options } = setup({
      persist: vi.fn(async () => {
        throw new Error("offline");
      }),
    });
    let ok = true;
    await act(async () => {
      ok = await view.result.current.switchCanvas(info("b"));
    });
    expect(ok).toBe(false);
    expect(activate).not.toHaveBeenCalled();
    expect(beginGuard).not.toHaveBeenCalled();
    expect(String(toast.mock.calls[0][0])).toContain("保存失败");
    expect(options.markSaveError).toHaveBeenCalled();
  });

  it("新建画布：插入列表并切过去；取消命名则不调用 API", async () => {
    const { view, api, setCanvases, activate } = setup({ promptName: () => "新片" });
    await act(async () => {
      await view.result.current.createNewCanvas();
    });
    expect(api.create).toHaveBeenCalledWith("新片");
    expect(setCanvases).toHaveBeenCalled();
    expect(activate).toHaveBeenCalledWith("new", "新片");

    const cancelled = setup({ promptName: () => null });
    await act(async () => {
      await cancelled.view.result.current.createNewCanvas();
    });
    expect(cancelled.api.create).not.toHaveBeenCalled();
  });

  it("重命名当前画布：同名不请求，异名写 API 并同步列表", async () => {
    const same = setup({ promptName: () => "画布A" });
    await act(async () => {
      await same.view.result.current.renameCurrentCanvas();
    });
    expect(same.api.rename).not.toHaveBeenCalled();

    const diff = setup({ promptName: () => "新名字" });
    await act(async () => {
      await diff.view.result.current.renameCurrentCanvas();
    });
    expect(diff.api.rename).toHaveBeenCalledWith("a", "新名字");
    expect(diff.activate).toHaveBeenCalledWith("a", "新名字");
  });

  it("只剩一个画布时删除被拒", async () => {
    const { view, api, toast } = setup({ canvases: [info("a", "画布A")] });
    await act(async () => {
      await view.result.current.deleteCurrentCanvas();
    });
    expect(api.remove).not.toHaveBeenCalled();
    expect(String(toast.mock.calls[0][0])).toContain("至少保留一个画布");
  });

  it("删除当前画布：删后落到剩余第一个并复位加载态", async () => {
    const { view, api, activate, setLoaded, resetFit } = setup();
    await act(async () => {
      await view.result.current.deleteCurrentCanvas();
    });
    expect(api.remove).toHaveBeenCalledWith("a");
    expect(activate).toHaveBeenCalledWith("b", "画布B");
    expect(setLoaded).toHaveBeenCalledWith(false);
    expect(resetFit).toHaveBeenCalled();
  });

  it("删除非当前画布：只过滤列表，不改指针", async () => {
    const { view, api, activate, setCanvases } = setup();
    await act(async () => {
      await view.result.current.deleteAnyCanvas(info("b", "画布B"));
    });
    expect(api.remove).toHaveBeenCalledWith("b");
    expect(activate).not.toHaveBeenCalled();
    expect(setCanvases).toHaveBeenCalled();
  });
});
