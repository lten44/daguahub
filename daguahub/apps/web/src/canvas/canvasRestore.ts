import type { Edge } from "@xyflow/react";
import type { CanvasNode } from "../types";

/** 画布连线的默认观感：从磁盘读回来的旧边没有 style 时补一份，避免每次渲染飘移。 */
export const DEFAULT_EDGE_STYLE = { stroke: "#9a9a9a", strokeWidth: 1.25, opacity: 0.6 } as const;

/**
 * 从磁盘读回的节点做「运行时字段归一」：
 * - 选中态一律清空（选择属于当前会话，不该被保存进文档）；
 * - 锁定节点强制不可拖；
 * - 上次关掉程序时还挂着 running/queued 但已经没有 jobId 的节点，回落成 idle，
 *   否则界面会永远显示「生成中」，而实际上没有任务在跑。
 */
export function restoreCanvasNodes(nodes: CanvasNode[]): CanvasNode[] {
  return nodes.map(node => {
    const data = node.data as Record<string, unknown>;
    const status = data.status;
    const stale = (status === "running" || status === "queued") && !data.jobId;
    return {
      ...node,
      selected: false,
      draggable: data.locked ? false : node.draggable,
      data: { ...node.data, status: stale ? "idle" : status },
    };
  });
}

/** 从磁盘读回的连线：清空选中态，统一连线类型并补齐默认描边。 */
export function restoreCanvasEdges(edges: Edge[]): Edge[] {
  return edges.map(edge => ({
    ...edge,
    selected: false,
    type: "canvas",
    style: edge.style ?? { ...DEFAULT_EDGE_STYLE },
  }));
}

/** 现有节点的最大数字 id（"n12" → 12），用于接着往下发号；非数字 id 忽略。 */
export function maxNodeId(nodes: { id: string }[]): number {
  return nodes.reduce((max, node) => {
    const parsed = Number(String(node.id).split("-").pop());
    return Number.isFinite(parsed) ? Math.max(max, parsed) : max;
  }, 1);
}
