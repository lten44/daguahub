import { useContext, useRef, useState } from "react";
import {
  BaseEdge,
  EdgeLabelRenderer,
  getBezierPath,
  type EdgeProps,
} from "@xyflow/react";
import { Scissors } from "lucide-react";
import { CanvasContext } from "./CanvasContext";

export function CanvasEdge({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  label,
  style,
  markerEnd,
  selected,
}: EdgeProps) {
  const ctx = useContext(CanvasContext);
  const [hovered, setHovered] = useState(false);
  const hideTimer = useRef<number | null>(null);
  const [edgePath, labelX, labelY] = getBezierPath({
    sourceX,
    sourceY,
    sourcePosition,
    targetX,
    targetY,
    targetPosition,
  });

  const show = () => {
    if (hideTimer.current) window.clearTimeout(hideTimer.current);
    setHovered(true);
  };
  const hideSoon = () => {
    if (hideTimer.current) window.clearTimeout(hideTimer.current);
    hideTimer.current = window.setTimeout(() => setHovered(false), 140);
  };

  return (
    <>
      <BaseEdge id={id} path={edgePath} markerEnd={markerEnd} style={style} />
      <path
        d={edgePath}
        fill="none"
        stroke="transparent"
        strokeWidth={18}
        style={{ cursor: "pointer", pointerEvents: "stroke" }}
        onMouseEnter={show}
        onMouseLeave={hideSoon}
        onDoubleClick={(event) => {
          event.stopPropagation();
          ctx?.insertNodeOnEdge(id, { x: labelX, y: labelY });
        }}
      ></path>
      <EdgeLabelRenderer>
        <div
          className={`edge-tools ${hovered || selected ? "is-visible" : ""}`}
          style={{
            transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`,
          }}
          onMouseEnter={show}
          onMouseLeave={hideSoon}
        >
          {label ? <span className="edge-tools-label">{label}</span> : null}
          <button
            type="button"
            className="edge-cut-btn nodrag nopan"
            title="断开连接"
            aria-label="断开连接"
            onClick={(event) => {
              event.stopPropagation();
              ctx?.removeEdge(id);
            }}
          >
            <Scissors size={12} />
          </button>
        </div>
      </EdgeLabelRenderer>
    </>
  );
}
