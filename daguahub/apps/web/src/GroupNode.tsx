import { useContext } from "react";
import { NodeProps } from "@xyflow/react";
import { Boxes, Scissors } from "lucide-react";

import { CanvasContext } from "./CanvasContext";
import type { CanvasNode, GroupData } from "./types";

export function GroupNode({ id, data: rawData }: NodeProps<CanvasNode>) {
  const data = rawData as unknown as GroupData;
  const ctx = useContext(CanvasContext);
  if (!ctx) return null;

  const childCount = Number(data.childCount ?? 0);

  return (
    <div className="daguahub-group">
      <div className="daguahub-group-head">
        <span className="daguahub-group-icon">
          <Boxes size={14} />
        </span>
        <input
          className="nodrag daguahub-group-title"
          value={data.title ?? "组"}
          onChange={(event) => ctx.updateNodeData(id, { title: event.target.value })}
        />
        <span className="daguahub-group-count">{childCount} 个节点</span>
        <button
          type="button"
          className="nodrag daguahub-group-ungroup"
          title="解组（Shift+G）"
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation();
            ctx.ungroup(id);
          }}
        >
          <Scissors size={12} />
          解组
        </button>
      </div>
      <div className="daguahub-group-body" />
    </div>
  );
}
