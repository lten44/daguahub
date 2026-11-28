import { useCallback, type Dispatch, type SetStateAction } from "react";
import { addEdge, type Connection, type Edge } from "@xyflow/react";
import type { CanvasNode, GenerationOutput } from "../types";

/**
 * 画布连线的语义：连线样式（`edgeMeta`）、落下一条边（`onConnect`）、能否连（`isValidConnection`）
 * 阶段78 从 App.tsx 抽出。三者共同决定"这条线代表提示词 / 参考 / 歌词 / 人声参考 / 普通连接"，
 * 也就是画布上唯一一处"连线有含义"的地方——改这里等于改所有下游生成节点的输入语义。
 *
 * 依赖只有 nodes / edges / setEdges 与 syncTargetMode（连线后同步目标的输入模式），
 * 不碰画布加载、任务轮询、路由。
 */

export interface UseCanvasConnectionsOptions {
  nodes: CanvasNode[];
  edges: Edge[];
  setEdges: Dispatch<SetStateAction<Edge[]>>;
  /** 连线成功后按边类型同步目标节点的输入模式（t2i/i2i/t2v/i2v 等），实现仍留在 App.tsx */
  syncTargetMode: (targetId: string, source: CanvasNode) => void;
}

export function useCanvasConnections(options: UseCanvasConnectionsOptions) {
  const { nodes, edges, setEdges, syncTargetMode } = options;

  const edgeMeta = useCallback(
    (sourceId: string, targetId: string) => {
      const source = nodes.find((node) => node.id === sourceId);
      const target = nodes.find((node) => node.id === targetId);
      const sourceData = source?.data as Record<string, unknown> | undefined;
      const targetData = target?.data as Record<string, unknown> | undefined;
      if (
        target?.type === "generation" &&
        (targetData?.mode === "t2m" || targetData?.mode === "cover")
      ) {
        if (source?.type === "text") {
          return {
            kind: "lyrics",
            label: "歌词",
            style: {
              stroke: "#34d399",
              strokeWidth: 1.5,
              strokeDasharray: "5 4",
            },
            labelStyle: { fill: "#a7f3d0", fontSize: "0.5625rem" },
            labelBgStyle: { fill: "#052e2b", fillOpacity: 0.9 },
          };
        }
        if (sourceData?.kind === "audio") {
          return {
            kind: "audio-reference",
            label: "人声参考",
            style: { stroke: "#f0abfc", strokeWidth: 1.7 },
            labelStyle: { fill: "#f5d0fe", fontSize: "0.5625rem" },
            labelBgStyle: { fill: "#2e1065", fillOpacity: 0.9 },
          };
        }
      }
      if (target?.type === "generation" && source?.type === "text") {
        return {
          kind: "prompt",
          label: "提示词",
          style: {
            stroke: "#38bdf8",
            strokeWidth: 1.5,
            strokeDasharray: "5 4",
          },
          labelStyle: { fill: "#7dd3fc", fontSize: "0.5625rem" },
          labelBgStyle: { fill: "#0b1220", fillOpacity: 0.9 },
        };
      }
      const sourceOutputs = Array.isArray(sourceData?.outputs)
        ? (sourceData.outputs as GenerationOutput[])
        : [];
      if (
        target?.type === "generation" &&
        (source?.type === "media" || source?.type === "generation") &&
        (sourceData?.kind === "image" ||
          typeof sourceData?.imageUrl === "string" ||
          sourceOutputs.some((output) => output.kind === "image"))
      ) {
        return {
          kind: "reference",
          label: "参考",
          style: { stroke: "#a78bfa", strokeWidth: 1.7 },
          labelStyle: { fill: "#c4b5fd", fontSize: "0.5625rem" },
          labelBgStyle: { fill: "#120f20", fillOpacity: 0.9 },
        };
      }
      return {
        kind: "link",
        style: { stroke: "#5b8cff", strokeWidth: 1.6 },
      };
    },
    [nodes],
  );

  const onConnect = useCallback(
    (connection: Connection) => {
      if (!connection.source || !connection.target) return;
      const meta = edgeMeta(connection.source, connection.target);
      setEdges((current) =>
        addEdge(
          {
            ...connection,
            id: `edge-${connection.source}-${connection.target}-${Date.now()}`,
            type: "canvas",
            animated: true,
            label: meta.label,
            labelStyle: meta.labelStyle,
            labelBgStyle: meta.labelBgStyle,
            data: { kind: meta.kind },
            style: meta.style,
          },
          current,
        ),
      );
      const source = nodes.find((node) => node.id === connection.source);
      if (source) syncTargetMode(connection.target, source);
    },
    [edgeMeta, nodes, setEdges, syncTargetMode],
  );

  const isValidConnection = useCallback(
    (connection: Connection | Edge) => {
      if (!connection.source || !connection.target) return false;
      if (connection.source === connection.target) return false;
      return !edges.some(
        (edge) =>
          edge.source === connection.source && edge.target === connection.target,
      );
    },
    [edges],
  );

  return { edgeMeta, onConnect, isValidConnection };
}
