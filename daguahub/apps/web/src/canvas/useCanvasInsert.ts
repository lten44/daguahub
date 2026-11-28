import {
  useCallback,
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
} from "react";
import { addEdge, type Edge } from "@xyflow/react";
import type { CanvasNode, GenerationOutput, MediaDerivation, NodeKind } from "../types";
import { findFreePosition, nodeSizeForType, nodeTypeForKind } from "../nodePlacement";
import { makeNodeData } from "./nodeData";

/**
 * 往画布上"新建节点"的一组动作（阶段78 从 App.tsx 抽出）。
 *
 * 五个出口的分工：
 * - `newNode` 最底层：发号 → 算避让位置 → 生成 data；
 * - `addNodeAt` 指定坐标新建（默认图片生成）；
 * - `addAtCenter` 视口中心新建，用于工具栏/模板/硬件推荐；
 * - `addAssetAt` 素材节点（图片/视频/音频），传进来的 data 原样写入；
 * - `addNodeAfter` 从某个节点顺着左/右连一条新节点，并按源节点类型选边语义
 *   （文本→提示词、有图→参考、其余→普通连线）。边语义要和 useCanvasConnections 的配色保持一致。
 *
 * 发号只有一个来源：`nextId.current++`。任何新增节点的地方都必须走这里，
 * 否则会撞 id（导入画布时 App.tsx 会把 nextId 抬到文件最大值之后）。
 */

export interface UseCanvasInsertOptions {
  nodes: CanvasNode[];
  setNodes: Dispatch<SetStateAction<CanvasNode[]>>;
  setEdges: Dispatch<SetStateAction<Edge[]>>;
  nextId: MutableRefObject<number>;
  screenToFlowPosition: (position: { x: number; y: number }) => { x: number; y: number };
}

export function useCanvasInsert(options: UseCanvasInsertOptions) {
  const { nodes, setNodes, setEdges, nextId, screenToFlowPosition } = options;

  const newNode = useCallback(
    (kind: NodeKind, position: { x: number; y: number }, source?: CanvasNode) => {
      const index = nextId.current++;
      const id = `node-${index}`;
      const type = kind.startsWith("generation-")
        ? "generation"
        : kind === "text"
          ? "text"
          : "media";
      const node: CanvasNode = {
        id,
        type,
        position: findFreePosition(position, type, nodes),
        data: makeNodeData(kind, index, source),
      };
      setNodes((current) => [...current, node]);
      return id;
    },
    [makeNodeData, nextId, nodes, setNodes],
  );

  const addNodeAt = useCallback(
    (position: { x: number; y: number }, kind: NodeKind = "generation-image") => {
      return newNode(kind, position);
    },
    [newNode],
  );

  const addAtCenter = useCallback(
    (kind: NodeKind) => {
      const position = screenToFlowPosition({
        x: window.innerWidth / 2,
        y: window.innerHeight / 2,
      });
      const size = nodeSizeForType(nodeTypeForKind(kind));
      return addNodeAt(
        { x: position.x - size.width / 2, y: position.y - size.height / 2 },
        kind,
      );
    },
    [addNodeAt, screenToFlowPosition],
  );

  const addAssetAt = useCallback(
    (
      position: { x: number; y: number },
      kind: "image" | "video" | "audio",
      data: { title: string; url: string; fileName: string; derivation?: MediaDerivation },
      extra: CanvasNode[] = [],
    ) => {
      const index = nextId.current++;
      const id = `node-${index}`;
      const safe = findFreePosition(position, "media", [...nodes, ...extra]);
      setNodes((current) => [
        ...current,
        {
          id,
          type: "media",
          position: safe,
          data: { ...data, kind },
        },
      ]);
      return id;
    },
    [nextId, nodes, setNodes],
  );

  const addNodeAfter = useCallback(
    (
      sourceId: string,
      kind:
        | "generation-image"
        | "generation-edit"
        | "generation-video"
        | "generation-video-ref"
        | "generation-music" = "generation-image",
      side: "left" | "right" = "right",
      position?: { x: number; y: number },
    ) => {
      const source = nodes.find((node) => node.id === sourceId);
      if (!source) return "";
      const offset = side === "left" ? -500 : 500;
      const id = newNode(
        kind,
        position ?? {
          x: source.position.x + offset,
          y: source.position.y,
        },
        source,
      );
      if (!id) return "";
      const sourceData = source.data as Record<string, unknown>;
      const isPrompt = source.type === "text";
      const isVisual = source.type === "media" || source.type === "generation";
      const visualKind = sourceData.kind;
      const sourceOutputs = Array.isArray(sourceData.outputs)
        ? (sourceData.outputs as GenerationOutput[])
        : [];
      const canReference =
        isVisual &&
        (visualKind === "image" ||
          typeof sourceData.imageUrl === "string" ||
          sourceOutputs.some((output) => output.kind === "image"));
      const edgeStyle = isPrompt
        ? {
            label: "提示词",
            labelStyle: { fill: "#7dd3fc", fontSize: "0.5625rem" },
            labelBgStyle: { fill: "#0b1220", fillOpacity: 0.9 },
            data: { kind: "prompt" },
            style: {
              stroke: "#38bdf8",
              strokeWidth: 1.5,
              strokeDasharray: "5 4",
            },
          }
        : canReference
          ? {
              label: "参考",
              labelStyle: { fill: "#c4b5fd", fontSize: "0.5625rem" },
              labelBgStyle: { fill: "#120f20", fillOpacity: 0.9 },
              data: { kind: "reference" },
              style: { stroke: "#a78bfa", strokeWidth: 1.7 },
            }
          : {
              data: { kind: "link" },
              style: { stroke: "#5b8cff", strokeWidth: 1.6 },
            };
      setEdges((current) =>
        addEdge(
          {
            id: `edge-${sourceId}-${id}-${Date.now()}`,
            source: sourceId,
            target: id,
            type: "smoothstep",
            animated: true,
            ...edgeStyle,
          } as Edge,
          current,
        ),
      );
      return id;
    },
    [newNode, nodes, setEdges],
  );

  return { newNode, addNodeAt, addAtCenter, addAssetAt, addNodeAfter };
}
