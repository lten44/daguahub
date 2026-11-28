import { useCallback, useRef, type Dispatch, type MutableRefObject, type SetStateAction } from "react";
import type { Edge } from "@xyflow/react";
import type { CanvasNode } from "../types";
import type { ConfirmOptions } from "../ui/ConfirmDialog";

/**
 * 画布的复制 / 粘贴 / 多选 / 删除（阶段77 第4步从 App.tsx 抽出）。
 *
 * 只做「整图里的选中集合 ↔ 剪贴板」这件事：节点 id 由调用方的 nextId 统一发放，
 * 落盘、撤销、连线校验都不在这里。
 */

export interface ClipboardSnapshot {
  nodes: CanvasNode[];
  edges: Edge[];
}

export interface UseCanvasClipboardOptions {
  nodes: CanvasNode[];
  edges: Edge[];
  setNodes: Dispatch<SetStateAction<CanvasNode[]>>;
  setEdges: Dispatch<SetStateAction<Edge[]>>;
  /** 节点 id 发号器；与画布其它新增节点的策略保持一致。 */
  nextId: MutableRefObject<number>;
  confirmAction: (options: ConfirmOptions) => Promise<boolean>;
  deleteNodes: (ids: string[]) => void | Promise<void>;
  setToast: (message: string) => void;
}

export function useCanvasClipboard(options: UseCanvasClipboardOptions) {
  const { nodes, edges, setNodes, setEdges, nextId, confirmAction, deleteNodes, setToast } = options;
  const clipboard = useRef<ClipboardSnapshot>({ nodes: [], edges: [] });

  const cloneGraph = useCallback(
    (
      sourceNodes: CanvasNode[],
      sourceEdges: Edge[],
      offset: number,
      selectCopies: boolean,
    ) => {
      const idMap = new Map<string, string>();
      for (const node of sourceNodes) {
        idMap.set(node.id, `node-${nextId.current++}`);
      }
      const copies = sourceNodes.map((node) => {
        const copy: CanvasNode = {
          id: idMap.get(node.id)!,
          type: node.type,
          position: {
            x: node.position.x + offset,
            y: node.position.y + offset,
          },
          data: structuredClone(node.data),
          selected: selectCopies,
          zIndex: node.zIndex,
        };
        if (node.style) copy.style = { ...node.style };
        if (node.parentId && idMap.has(node.parentId)) {
          copy.parentId = idMap.get(node.parentId);
          copy.extent = "parent";
          copy.position = { ...node.position };
        }
        return copy;
      });
      const copiesEdges = sourceEdges
        .filter((edge) => idMap.has(edge.source) && idMap.has(edge.target))
        .map((edge) => ({
          ...edge,
          id: `edge-${idMap.get(edge.source)}-${idMap.get(edge.target)}-${Date.now()}`,
          source: idMap.get(edge.source)!,
          target: idMap.get(edge.target)!,
          selected: false,
        }));
      return { copies, copiesEdges };
    },
    [nextId],
  );

  const selectedGraph = useCallback(() => {
    const selectedIds = new Set(nodes.filter((node) => node.selected).map((node) => node.id));
    const groupIds = new Set(
      nodes.filter((node) => node.selected && node.type === "group").map((node) => node.id),
    );
    const sourceNodes = nodes.filter(
      (node) => selectedIds.has(node.id) || (node.parentId !== undefined && groupIds.has(node.parentId)),
    );
    const sourceIds = new Set(sourceNodes.map((node) => node.id));
    const sourceEdges = edges.filter(
      (edge) => sourceIds.has(edge.source) && sourceIds.has(edge.target),
    );
    return { sourceNodes, sourceEdges };
  }, [edges, nodes]);

  const duplicateSelected = useCallback(() => {
    const { sourceNodes, sourceEdges } = selectedGraph();
    if (!sourceNodes.length) return;
    const { copies, copiesEdges } = cloneGraph(sourceNodes, sourceEdges, 48, true);
    setNodes((current) => [...current, ...copies]);
    setEdges((current) => [...current, ...copiesEdges]);
    setToast(`已复制 ${copies.length} 个节点`);
  }, [cloneGraph, selectedGraph, setEdges, setNodes, setToast]);

  const copySelected = useCallback(() => {
    const { sourceNodes, sourceEdges } = selectedGraph();
    clipboard.current = {
      nodes: sourceNodes.map((node) => ({
        ...node,
        data: JSON.parse(JSON.stringify(node.data)) as Record<string, unknown>,
      })),
      edges: sourceEdges.map((edge) => ({ ...edge })),
    };
    if (sourceNodes.length) setToast(`已复制 ${sourceNodes.length} 个节点`);
  }, [selectedGraph, setToast]);

  const paste = useCallback(() => {
    if (!clipboard.current.nodes.length) return;
    const { copies, copiesEdges } = cloneGraph(
      clipboard.current.nodes,
      clipboard.current.edges,
      48,
      true,
    );
    setNodes((current) => [...current.map((node) => ({ ...node, selected: false })), ...copies]);
    setEdges((current) => [...current, ...copiesEdges]);
    setToast(`已粘贴 ${copies.length} 个节点`);
  }, [cloneGraph, setEdges, setNodes, setToast]);

  const selectAll = useCallback(() => {
    setNodes((current) => current.map((node) => ({ ...node, selected: true })));
    setEdges((current) => current.map((edge) => ({ ...edge, selected: true })));
  }, [setEdges, setNodes]);

  const deleteSelected = useCallback(async () => {
    const selectedNodes = nodes.filter((node) => node.selected);
    const selectedEdges = edges.filter((edge) => edge.selected);
    if (!selectedNodes.length && !selectedEdges.length) return;
    if (selectedNodes.length) {
      const ok = await confirmAction({
        title: `删除选中的 ${selectedNodes.length} 个节点？`,
        body: "删完可以用 Ctrl+Z 撤销。",
        confirmText: "删除",
        danger: true,
      });
      if (!ok) return;
      await deleteNodes(selectedNodes.map((node) => node.id));
    }
    if (selectedEdges.length) {
      const selectedEdgeIds = new Set(selectedEdges.map((edge) => edge.id));
      setEdges((current) => current.filter((edge) => !selectedEdgeIds.has(edge.id)));
    }
  }, [confirmAction, deleteNodes, edges, nodes, setEdges]);

  return { clipboard, cloneGraph, selectedGraph, duplicateSelected, copySelected, paste, selectAll, deleteSelected };
}
