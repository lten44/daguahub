// @vitest-environment jsdom
import { renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useRef } from "react";
import { useCanvasLoad } from "./useCanvasLoad";
import { CanvasLoadGuard } from "../canvasPersistence";
import type { CanvasNode } from "../types";
import type { Edge } from "@xyflow/react";

const nodes = [{ id: "node-1", position: { x: 0, y: 0 }, data: {} }] as unknown as CanvasNode[];
const edges = [{ id: "e1", source: "node-1", target: "node-1" }] as unknown as Edge[];

function setup(load: () => Promise<{ nodes: CanvasNode[]; edges: Edge[]; name?: string; updatedAt?: number | null }>) {
  const apply = vi.fn();
  const onLoaded = vi.fn();
  const onFailed = vi.fn();
  const onStart = vi.fn();
  const rememberAt = vi.fn();
  const view = renderHook(() => {
    const guard = useRef(new CanvasLoadGuard());
    useCanvasLoad({ canvasId: "main", attempt: 0, guard, apply, onLoaded, onFailed, onStart, load, rememberAt });
    return guard;
  });
  return { apply, onLoaded, onFailed, onStart, rememberAt, view };
}

describe("useCanvasLoad", () => {
  it("加载成功：先 begin，再 apply/onLoaded/remember，且 guard 允许保存", async () => {
    const { apply, onLoaded, onStart, rememberAt, view } = setup(async () => ({ nodes, edges, name: "画布1", updatedAt: 123 }));
    await waitFor(() => expect(apply).toHaveBeenCalledTimes(1));
    expect(onStart).toHaveBeenCalled();
    expect(apply).toHaveBeenCalledWith(nodes, edges, "画布1");
    expect(onLoaded).toHaveBeenCalledWith(123);
    expect(rememberAt).toHaveBeenCalledWith("main");
    expect(view.result.current.current.canSave("main")).toBe(true);
  });

  it("缺 name 时回退「画布1」，updatedAt 缺省为 null", async () => {
    const { apply, onLoaded } = setup(async () => ({ nodes, edges }));
    await waitFor(() => expect(apply).toHaveBeenCalled());
    expect(apply).toHaveBeenCalledWith(nodes, edges, "画布1");
    expect(onLoaded).toHaveBeenCalledWith(null);
  });

  it("加载失败：不 apply，走 onFailed 且 guard 不允许保存", async () => {
    const { apply, onFailed, view } = setup(async () => {
      throw new Error("offline");
    });
    await waitFor(() => expect(onFailed).toHaveBeenCalledTimes(1));
    expect(apply).not.toHaveBeenCalled();
    expect(String(onFailed.mock.calls[0][0])).toContain("画布加载失败");
    expect(view.result.current.current.canSave("main")).toBe(false);
  });

  it("慢回来的旧请求被 revision 拦下，不覆盖新画布", async () => {
    const guard = { current: new CanvasLoadGuard() };
    const apply = vi.fn();
    const onLoaded = vi.fn();
    const pending: { resolve: (value: { nodes: CanvasNode[]; edges: Edge[]; name?: string }) => void }[] = [];
    const load = () => new Promise<{ nodes: CanvasNode[]; edges: Edge[]; name?: string }>(resolve => { pending.push({ resolve }); });

    const { rerender } = renderHook(
      (props: { canvasId: string; attempt: number }) =>
        useCanvasLoad({ canvasId: props.canvasId, attempt: props.attempt, guard, apply, onLoaded, onFailed: vi.fn(), load }),
      { initialProps: { canvasId: "first", attempt: 0 } },
    );

    // 先切到 second（新 revision 开始），再让 first 的慢请求回来
    rerender({ canvasId: "second", attempt: 0 });
    pending[0].resolve({ nodes, edges, name: "旧画布" });
    await Promise.resolve();
    await Promise.resolve();
    expect(apply).not.toHaveBeenCalled();

    pending[1].resolve({ nodes, edges, name: "新画布" });
    await waitFor(() => expect(apply).toHaveBeenCalledTimes(1));
    expect(apply).toHaveBeenCalledWith(nodes, edges, "新画布");
  });
});
