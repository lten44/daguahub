import type { Edge, Node } from "@xyflow/react";

/** 保存前剥离纯运行时字段：这些字段是 React Flow 每次渲染重算的，落盘会污染画布数据并随版本漂移。 */
export function stripNodeRuntimeFields<N extends Node<Record<string, unknown>, string>>(nodes: N[]): N[] {
  return nodes.map(({ selected, measured, dragging, ...node }) => node as N);
}

export function stripEdgeRuntimeFields<E extends Edge>(edges: E[]): E[] {
  return edges.map(({ selected, ...edge }) => edge as E);
}

/** 有未保存改动时拦一下关闭窗口；未加载完成不拦（避免空白画布骚扰）。 */
export function shouldProtectUnsaved(loaded: boolean, saveState: "idle" | "saving" | "saved" | "error"): boolean {
  return loaded && saveState !== "saved";
}
