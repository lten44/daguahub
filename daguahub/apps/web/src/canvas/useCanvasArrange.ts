import { useCallback, useMemo, type Dispatch, type MutableRefObject, type SetStateAction } from "react";
import type { Edge } from "@xyflow/react";
import type { CanvasNode } from "../types";
import { nodeSizeForType } from "../nodePlacement";

/**
 * 画布的排布动作：对齐、成组、整理、解组（阶段78 从 App.tsx 抽出）。
 *
 * 这些都是"纯几何 + setNodes"的动作，不碰画布加载、任务轮询、路由；
 * 依赖只有 nodes / edges / setNodes / nextId / fitView / ungroup / setToast，
 * 所以搬出来不会改变任何一处闭包语义。
 *
 * 注意：`selectedNodes` 在这里自算（`node.selected && node.type !== "group"`），
 * 与 App.tsx 原来的 useMemo 完全一致——改这个过滤条件等于改对齐与成组的语义。
 */

export type AlignMode =
  | "left"
  | "centerX"
  | "right"
  | "top"
  | "middleY"
  | "bottom"
  | "distributeX"
  | "distributeY";

export interface UseCanvasArrangeOptions {
  nodes: CanvasNode[];
  edges: Edge[];
  setNodes: Dispatch<SetStateAction<CanvasNode[]>>;
  /** 节点 id 发号器；成组时新建 group 节点要用，必须与画布其它新增节点共用同一个 ref */
  nextId: MutableRefObject<number>;
  /** reactflow 的 fitView；整理布局后要重新取景 */
  fitView: (options: { padding: number; duration: number }) => unknown;
  /** 拆组：由调用方持有 ungroup 的实现（它还要改子节点的 parentId 与 extent） */
  ungroup: (id: string) => void;
  setToast: (message: string) => void;
}

export function useCanvasArrange(options: UseCanvasArrangeOptions) {
  const { nodes, edges, setNodes, nextId, fitView, ungroup, setToast } = options;

  const selectedNodes = useMemo(
    () => nodes.filter((node) => node.selected && node.type !== "group"),
    [nodes],
  );

  const alignSelected = useCallback(
    (mode: AlignMode) => {
      const items = selectedNodes.filter((node) => !node.parentId);
      if (items.length < 2) return;
      const sizes = new Map(
        items.map((node) => [
          node.id,
          nodeSizeForType(node.type ?? "generation"),
        ]),
      );
      const minX = Math.min(...items.map((node) => node.position.x));
      const maxX = Math.max(
        ...items.map(
          (node) => node.position.x + (sizes.get(node.id)?.width ?? 480),
        ),
      );
      const minY = Math.min(...items.map((node) => node.position.y));
      const maxY = Math.max(
        ...items.map(
          (node) => node.position.y + (sizes.get(node.id)?.height ?? 290),
        ),
      );
      const nextPositions = new Map<string, { x: number; y: number }>();

      if (mode === "left" || mode === "centerX" || mode === "right") {
        for (const node of items) {
          const width = sizes.get(node.id)?.width ?? 480;
          const x =
            mode === "left"
              ? minX
              : mode === "centerX"
                ? (minX + maxX) / 2 - width / 2
                : maxX - width;
          nextPositions.set(node.id, { x, y: node.position.y });
        }
      } else if (mode === "top" || mode === "middleY" || mode === "bottom") {
        for (const node of items) {
          const height = sizes.get(node.id)?.height ?? 290;
          const y =
            mode === "top"
              ? minY
              : mode === "middleY"
                ? (minY + maxY) / 2 - height / 2
                : maxY - height;
          nextPositions.set(node.id, { x: node.position.x, y });
        }
      } else if (mode === "distributeX") {
        const sorted = items.toSorted((a, b) => a.position.x - b.position.x);
        const totalWidth = sorted.reduce(
          (sum, node) => sum + (sizes.get(node.id)?.width ?? 480),
          0,
        );
        const gap = (maxX - minX - totalWidth) / Math.max(1, sorted.length - 1);
        let cursor = minX;
        for (const node of sorted) {
          nextPositions.set(node.id, { x: cursor, y: node.position.y });
          cursor += (sizes.get(node.id)?.width ?? 480) + gap;
        }
      } else {
        const sorted = items.toSorted((a, b) => a.position.y - b.position.y);
        const totalHeight = sorted.reduce(
          (sum, node) => sum + (sizes.get(node.id)?.height ?? 290),
          0,
        );
        const gap = (maxY - minY - totalHeight) / Math.max(1, sorted.length - 1);
        let cursor = minY;
        for (const node of sorted) {
          nextPositions.set(node.id, { x: node.position.x, y: cursor });
          cursor += (sizes.get(node.id)?.height ?? 290) + gap;
        }
      }

      setNodes((current) =>
        current.map((node) => {
          const next = nextPositions.get(node.id);
          return next ? { ...node, position: next } : node;
        }),
      );
      setToast("已对齐选中节点");
    },
    [selectedNodes, setNodes, setToast],
  );

  const groupSelected = useCallback(() => {
    const groupable = selectedNodes.filter((node) => !node.parentId);
    if (groupable.length < 2) {
      setToast("至少选中两个顶层节点才能组成组");
      return;
    }

    const widthOf = (node: CanvasNode) =>
      node.measured?.width ?? (node.type === "text" ? 360 : node.type === "media" ? 380 : 430);
    const heightOf = (node: CanvasNode) => node.measured?.height ?? 300;
    const minX = Math.min(...groupable.map((node) => node.position.x));
    const minY = Math.min(...groupable.map((node) => node.position.y));
    const maxX = Math.max(...groupable.map((node) => node.position.x + widthOf(node)));
    const maxY = Math.max(...groupable.map((node) => node.position.y + heightOf(node)));
    const padding = 26;
    const header = 44;
    const groupPosition = { x: minX - padding, y: minY - header - padding };
    const groupId = `node-${nextId.current++}`;
    const groupNode: CanvasNode = {
      id: groupId,
      type: "group",
      position: groupPosition,
      data: {
        title: `组 ${nodes.filter((node) => node.type === "group").length + 1}`,
        kind: "group",
        childCount: groupable.length,
      },
      style: {
        width: maxX - minX + padding * 2,
        height: maxY - minY + padding * 2 + header,
      },
      selected: true,
      zIndex: 0,
    };
    const childIds = new Set(groupable.map((node) => node.id));

    setNodes((current) => [
      groupNode,
      ...current.map((node) => {
        if (!childIds.has(node.id)) return node;
        return {
          ...node,
          parentId: groupId,
          extent: "parent" as const,
          position: {
            x: node.position.x - groupPosition.x,
            y: node.position.y - groupPosition.y,
          },
          selected: false,
        };
      }),
    ]);
    setToast(`已组成组 · ${groupable.length} 个节点`);
  }, [nextId, nodes, selectedNodes, setNodes, setToast]);

  const tidyLayout = useCallback(() => {
    const topLevel = nodes
      .filter((node) => !node.parentId)
      .slice()
      .sort((a, b) => a.position.y - b.position.y || a.position.x - b.position.x);
    if (!topLevel.length) return;
    const ids = new Set(topLevel.map((node) => node.id));
    const incoming = new Map<string, number>();
    const outgoing = new Map<string, string[]>();
    for (const node of topLevel) {
      incoming.set(node.id, 0);
      outgoing.set(node.id, []);
    }
    for (const edge of edges) {
      if (!ids.has(edge.source) || !ids.has(edge.target)) continue;
      incoming.set(edge.target, (incoming.get(edge.target) ?? 0) + 1);
      outgoing.get(edge.source)?.push(edge.target);
    }
    const level = new Map<string, number>();
    const queue = topLevel
      .filter((node) => (incoming.get(node.id) ?? 0) === 0)
      .map((node) => node.id);
    for (const id of queue) level.set(id, 0);
    for (let index = 0; index < queue.length; index += 1) {
      const id = queue[index];
      const nextLevel = (level.get(id) ?? 0) + 1;
      for (const target of outgoing.get(id) ?? []) {
        level.set(target, Math.max(level.get(target) ?? 0, nextLevel));
        incoming.set(target, (incoming.get(target) ?? 1) - 1);
        if ((incoming.get(target) ?? 0) === 0) queue.push(target);
      }
    }
    for (const node of topLevel) {
      if (!level.has(node.id)) level.set(node.id, 0);
    }
    const ordered = topLevel
      .slice()
      .sort(
        (a, b) =>
          (level.get(a.id) ?? 0) - (level.get(b.id) ?? 0) ||
          a.position.y - b.position.y ||
          a.position.x - b.position.x,
      );
    const columns = ordered.length <= 2 ? 2 : ordered.length <= 4 ? 2 : ordered.length <= 6 ? 3 : 4;
    const rows = Math.ceil(ordered.length / columns);
    const colWidths = Array.from({ length: columns }, () => 0);
    const rowHeights = Array.from({ length: rows }, () => 0);
    const sizeOf = (node: CanvasNode) => ({
      width:
        node.measured?.width ??
        (typeof node.style?.width === "number" ? node.style.width : 430),
      height:
        node.measured?.height ??
        (typeof node.style?.height === "number" ? node.style.height : 620),
    });
    ordered.forEach((node, index) => {
      const column = index % columns;
      const row = Math.floor(index / columns);
      const size = sizeOf(node);
      colWidths[column] = Math.max(colWidths[column], size.width);
      rowHeights[row] = Math.max(rowHeights[row], size.height);
    });
    const colX: number[] = [];
    let cursorX = 0;
    for (let column = 0; column < columns; column += 1) {
      colX.push(cursorX);
      cursorX += colWidths[column] + 48;
    }
    const rowY: number[] = [];
    let cursorY = 0;
    for (let row = 0; row < rows; row += 1) {
      rowY.push(cursorY);
      cursorY += rowHeights[row] + 56;
    }
    const positions = new Map<string, { x: number; y: number }>();
    ordered.forEach((node, index) => {
      positions.set(node.id, {
        x: colX[index % columns],
        y: rowY[Math.floor(index / columns)],
      });
    });
    setNodes((current) =>
      current.map((node) => {
        const next = positions.get(node.id);
        return next ? { ...node, position: next } : node;
      }),
    );
    setToast("已整理布局");
    window.setTimeout(() => void fitView({ padding: 0.2, duration: 260 }), 30);
  }, [edges, fitView, nodes, setNodes, setToast]);

  const ungroupSelected = useCallback(() => {
    const groupIds = nodes
      .filter((node) => node.selected && node.type === "group")
      .map((node) => node.id);
    if (!groupIds.length) {
      setToast("先选中一个组");
      return;
    }
    groupIds.forEach((id) => ungroup(id));
  }, [nodes, setToast, ungroup]);

  return { selectedNodes, alignSelected, groupSelected, tidyLayout, ungroupSelected };
}
