import type { Edge } from "@xyflow/react";
import type { CanvasNode } from "../types";

/** 解组：删掉分组本身，成员转绝对坐标并全选。 */
export function ungroupNodes(nodes: CanvasNode[], groupId: string): CanvasNode[] {
  const group = nodes.find((node) => node.id === groupId);
  if (!group) return nodes;
  return nodes
    .filter((node) => node.id !== groupId)
    .map((node) => {
      if (node.parentId !== groupId) return node;
      const next = {
        ...node,
        position: {
          x: group.position.x + node.position.x,
          y: group.position.y + node.position.y,
        },
        selected: true,
      };
      delete next.parentId;
      delete next.extent;
      return next;
    });
}

/** 生成节点副本（默认右下偏移 32px，深拷贝 data 防止共享引用）。 */
export function duplicateNodeFrom(
  nodes: CanvasNode[],
  id: string,
  index: number,
  offset = 32,
): CanvasNode | null {
  const source = nodes.find((node) => node.id === id);
  if (!source) return null;
  return {
    ...source,
    id: "node-" + index,
    selected: false,
    position: {
      x: source.position.x + offset,
      y: source.position.y + offset,
    },
    data: structuredClone(source.data),
  } as CanvasNode;
}

/** 复用提示词与参数：复制 data 但清掉所有运行时产物与任务字段。 */
export function reuseParamsFrom(
  nodes: CanvasNode[],
  id: string,
  index: number,
): CanvasNode | null {
  const source = nodes.find((node) => node.id === id);
  if (!source) return null;
  const data = structuredClone(source.data) as Record<string, unknown>;
  Object.assign(data, {
    status: "idle",
    outputs: [],
    imageUrl: undefined,
    videoUrl: undefined,
    error: undefined,
    jobId: undefined,
    startedAt: undefined,
    elapsed: undefined,
    runToken: undefined,
    stopToken: undefined,
  });
  return {
    id: "node-" + index,
    type: "generation",
    position: { x: source.position.x + 56, y: source.position.y + 56 },
    data,
  } as unknown as CanvasNode;
}

/** 切换锁定：同步 draggable，防止锁定节点还能被拖动。 */
export function toggleNodeLock(nodes: CanvasNode[], id: string): CanvasNode[] {
  return nodes.map((node) => {
    if (node.id !== id) return node;
    const data = node.data as Record<string, unknown>;
    const locked = !data.locked;
    return { ...node, draggable: !locked, data: { ...data, locked } };
  });
}

/** 切换隐藏。 */
export function toggleNodeHidden(nodes: CanvasNode[], id: string): CanvasNode[] {
  return nodes.map((node) => (node.id === id ? { ...node, hidden: !node.hidden } : node));
}

/** 一键显示所有隐藏节点。 */
export function showAllHidden(nodes: CanvasNode[]): CanvasNode[] {
  return nodes.map((node) => ({ ...node, hidden: false }));
}

/** 在连线中间插入节点：把一条边拆成 source→newId、newId→target 两条。 */
export function splitEdgeAt(
  edges: Edge[],
  edgeId: string,
  newId: string,
  stamp: number,
): Edge[] {
  return edges.flatMap((item) => {
    if (item.id !== edgeId) return [item];
    return [
      {
        ...item,
        id: "edge-" + item.source + "-" + newId + "-" + stamp,
        target: newId,
        selected: false,
      },
      {
        ...item,
        id: "edge-" + newId + "-" + item.target + "-" + (stamp + 1),
        source: newId,
        selected: false,
      },
    ] as Edge[];
  });
}
