import { useContext } from "react";
import { Handle, Position, type NodeProps } from "@xyflow/react";
import { AlignLeft, Copy, PencilLine, Trash2, Type } from "lucide-react";
import { CanvasContext } from "./CanvasContext";
import { NodeActions } from "./NodeActions";
import { NodeComposer } from "./NodeComposer";
import { NodePlus } from "./NodePlus";
import { NodeTitle } from "./NodeTitle";
import type { CanvasNode, TextData } from "./types";

export function TextNode({ id, data: rawData }: NodeProps<CanvasNode>) {
  const data = rawData as unknown as TextData;
  const ctx = useContext(CanvasContext);
  if (!ctx) return null;

  return (
    <div className="node-shell">
      <div className="node-titlebar">
        <span className="node-type-icon">
          <Type size={14} />
        </span>
        <NodeTitle
          value={data.title}
          onChange={(title) => ctx.updateNodeData(id, { title })}
        />
        <span className="node-status">文本</span>
        <NodeActions
          nodeId={id}
          data={data as unknown as Record<string, unknown>}
          hidden={Boolean(ctx.nodes.find((item) => item.id === id)?.hidden)}
        />
      </div>

      <div className={`node-card ${data.locked ? "is-locked" : ""}`}>
        <Handle type="target" position={Position.Left} className="daguahub-handle" />
        <Handle type="source" position={Position.Right} className="daguahub-handle" />
        <NodePlus nodeId={id} side="left" />
        <NodePlus nodeId={id} side="right" />
        <div className="node-hover-actions">
          <button
            type="button"
            className="nodrag node-icon-btn"
            title="创建副本"
            onClick={() => ctx.duplicateNode(id)}
          >
            <Copy size={14} />
          </button>
          <button
            type="button"
            className="nodrag node-icon-btn node-icon-danger"
            title="删除节点"
            onClick={() => ctx.deleteNode(id)}
          >
            <Trash2 size={14} />
          </button>
        </div>

        {data.text.trim() ? (
          <div className="node-text-preview">{data.text}</div>
        ) : (
          <div className="node-empty">
            <div className="node-empty-icon">
              <AlignLeft size={44} />
            </div>
            <div className="node-try">
              <div className="node-try-label">尝试:</div>
              <div className="node-try-item is-static">
                <PencilLine size={14} /> 自己编写内容
              </div>
            </div>
          </div>
        )}

        <div className="node-footer">
          <span>{data.text.length} 字</span>
          <span>选中后在底部编辑</span>
        </div>
      </div>
      {ctx.composerNodeId === id && <NodeComposer embedded />}
    </div>
  );
}
