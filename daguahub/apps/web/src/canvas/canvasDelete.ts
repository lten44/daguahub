import type { Edge } from "@xyflow/react";
import type { CanvasNode } from "../types";

/**
 * 删除节点（含分组）：
 * 1. 被删分组里的子节点不跟着删，改成绝对坐标脱离分组，避免子节点跳到(0,0)；
 * 2. 存活分组重算子节点计数；
 * 3. 两端任一被删的连线一并移除。
 */
export function removeNodes(
  nodes: CanvasNode[],
  edges: Edge[],
  ids: string[],
): { nodes: CanvasNode[]; edges: Edge[] } {
  const idSet = new Set(ids);
  if (!idSet.size) return { nodes, edges };

  const groups = nodes.filter((node) => idSet.has(node.id) && node.type === "group");
  const nextNodes = nodes
    .filter((node) => !idSet.has(node.id))
    .map((node) => {
      if (!node.parentId) return node;
      const group = groups.find((item) => item.id === node.parentId);
      if (!group) return node;
      const next = {
        ...node,
        position: {
          x: group.position.x + node.position.x,
          y: group.position.y + node.position.y,
        },
        selected: false,
      };
      delete next.parentId;
      delete next.extent;
      return next;
    })
    .map((node) => {
      if (node.type !== "group") return node;
      const childCount = nodes.filter(
        (item) => item.parentId === node.id && !idSet.has(item.id),
      ).length;
      return { ...node, data: { ...node.data, childCount } };
    });

  const nextEdges = edges.filter(
    (edge) => !idSet.has(edge.source) && !idSet.has(edge.target),
  );
  return { nodes: nextNodes, edges: nextEdges };
}
