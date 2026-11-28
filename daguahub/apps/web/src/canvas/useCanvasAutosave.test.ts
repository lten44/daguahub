// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useCanvasAutosave } from "./useCanvasAutosave";

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("useCanvasAutosave", () => {
  it("watch 变化后防抖 600ms 才保存，并置为 saved", async () => {
    const save = vi.fn().mockResolvedValue(undefined);
    const { result, rerender } = renderHook(
      (props: { watch: number }) => useCanvasAutosave({ enabled: true, canSave: () => true, watch: props.watch, save }),
      { initialProps: { watch: 1 } },
    );
    expect(result.current.saveState).toBe("saving");
    await act(async () => {
      vi.advanceTimersByTime(599);
    });
    expect(save).not.toHaveBeenCalled();
    await act(async () => {
      vi.advanceTimersByTime(2);
    });
    expect(save).toHaveBeenCalledTimes(1);
    expect(result.current.saveState).toBe("saved");
    expect(result.current.savedAt).toBeTypeOf("number");
    rerender({ watch: 1 });
  });

  it("连续变化只落盘最后一次", async () => {
    const save = vi.fn().mockResolvedValue(undefined);
    const { rerender } = renderHook(
      (props: { watch: number }) => useCanvasAutosave({ enabled: true, canSave: () => true, watch: props.watch, save }),
      { initialProps: { watch: 1 } },
    );
    rerender({ watch: 2 });
    rerender({ watch: 3 });
    await act(async () => {
      vi.advanceTimersByTime(700);
    });
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("enabled=false 或 canSave()=false 时不保存", async () => {
    const save = vi.fn().mockResolvedValue(undefined);
    renderHook(() => useCanvasAutosave({ enabled: false, canSave: () => true, watch: 1, save }));
    renderHook(() => useCanvasAutosave({ enabled: true, canSave: () => false, watch: 1, save }));
    await act(async () => {
      vi.advanceTimersByTime(1000);
    });
    expect(save).not.toHaveBeenCalled();
  });

  it("保存失败置为 error", async () => {
    const save = vi.fn().mockRejectedValue(new Error("boom"));
    const { result } = renderHook(() => useCanvasAutosave({ enabled: true, canSave: () => true, watch: 1, save }));
    await act(async () => {
      vi.advanceTimersByTime(700);
    });
    expect(result.current.saveState).toBe("error");
  });

  it("saveNow 立即保存；未加载时抛错", async () => {
    const save = vi.fn().mockResolvedValue(undefined);
    let allowed = false;
    const { result } = renderHook(() => useCanvasAutosave({ enabled: false, canSave: () => allowed, watch: 0, save }));
    await expect(result.current.saveNow()).rejects.toThrow("不能保存");
    allowed = true;
    await act(async () => {
      await result.current.saveNow();
    });
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("markSaved 带上服务端时间", () => {
    const { result } = renderHook(() =>
      useCanvasAutosave({ enabled: false, canSave: () => true, watch: 0, save: async () => {} }),
    );
    act(() => result.current.markSaved(1700000000000));
    expect(result.current.saveState).toBe("saved");
    expect(result.current.savedAt).toBe(1700000000000);
  });
});
