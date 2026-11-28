import { getBezierPath, type ConnectionLineComponentProps } from "@xyflow/react";
import type { CanvasNode, GenerationOutput } from "./types";

const HINTS: Record<string, { label: string; color: string }> = {
  text: { label: "提示词", color: "#38bdf8" },
  image: { label: "参考图", color: "#a78bfa" },
  video: { label: "参考视频", color: "#60a5fa" },
  audio: { label: "参考音频", color: "#f0abfc" },
  generation: { label: "生成结果", color: "#34d399" },
};

function sourceHint(node: CanvasNode | null | undefined) {
  if (!node) return { label: "连接", color: "#94a3b8" };
  if (node.type === "text") return HINTS.text;
  if (node.type === "media") {
    const kind = String((node.data as Record<string, unknown>).kind ?? "image");
    return HINTS[kind] ?? HINTS.image;
  }
  if (node.type === "generation") {
    const outputs = Array.isArray((node.data as Record<string, unknown>).outputs)
      ? ((node.data as Record<string, unknown>).outputs as GenerationOutput[])
      : [];
    const kind = outputs[0]?.kind;
    return HINTS[kind ?? "generation"] ?? HINTS.generation;
  }
  return HINTS.generation;
}

export function CanvasConnectionLine({
  fromX,
  fromY,
  toX,
  toY,
  fromPosition,
  toPosition,
  fromNode,
}: ConnectionLineComponentProps<CanvasNode>) {
  const [path] = getBezierPath({
    sourceX: fromX,
    sourceY: fromY,
    sourcePosition: fromPosition,
    targetX: toX,
    targetY: toY,
    targetPosition: toPosition,
  });
  const hint = sourceHint(fromNode as CanvasNode | undefined);

  return (
    <g className="canvas-connection-line">
      <path
        d={path}
        fill="none"
        stroke={hint.color}
        strokeWidth={1.8}
        strokeDasharray="5 5"
      />
      <circle cx={toX} cy={toY} r={3.5} fill={hint.color} />
      <foreignObject x={toX + 12} y={toY - 34} width={112} height={26}>
        <div
          className="connection-line-label"
          style={{ borderColor: hint.color, color: hint.color }}
        >
          松开 → {hint.label}
        </div>
      </foreignObject>
    </g>
  );
}
