import { useContext, useState } from "react";
import { Image as ImageIcon, Layers, Music2, Plus, Video } from "lucide-react";
import { CanvasContext } from "./CanvasContext";

interface Props {
  nodeId: string;
  side: "left" | "right";
}

export function NodePlus({ nodeId, side }: Props) {
  const ctx = useContext(CanvasContext);
  const [open, setOpen] = useState(false);
  if (!ctx) return null;

  const position =
    side === "left"
      ? "left-0 -translate-x-1/2"
      : "right-0 translate-x-1/2";
  const menuAlign = side === "left" ? "left-0" : "right-0";

  return (
    <div
      className={`node-plus nodrag absolute top-1/2 z-30 -translate-y-1/2 ${position}`}
      onPointerDown={(event) => event.stopPropagation()}
    >
      <button
        type="button"
        className="node-plus-button"
        title={side === "left" ? "在上游新建节点" : "在下游新建节点"}
        onClick={() => setOpen((value) => !value)}
      >
        <Plus size={14} />
      </button>

      {open && (
        <div className={`node-plus-menu absolute top-9 w-44 ${menuAlign}`}>
          <button
            type="button"
            className="node-plus-item"
            onClick={() => {
              setOpen(false);
              ctx.addNodeAfter(nodeId, "generation-image", side);
            }}
          >
            <ImageIcon size={14} className="text-cyan-300" />
            图片生成
            <span className="node-plus-hint">Qwen</span>
          </button>
          <button
            type="button"
            className="node-plus-item"
            onClick={() => {
              setOpen(false);
              ctx.addNodeAfter(nodeId, "generation-video", side);
            }}
          >
            <Video size={14} className="text-violet-300" />
            视频生成
            <span className="node-plus-hint">H3</span>
          </button>
          <button
            type="button"
            className="node-plus-item"
            onClick={() => {
              setOpen(false);
              ctx.addNodeAfter(nodeId, "generation-music", side);
            }}
          >
            <Music2 size={14} className="text-emerald-300" />
            音乐生成
            <span className="node-plus-hint">YuE2</span>
          </button>
          <button
            type="button"
            className="node-plus-item"
            onClick={() => {
              setOpen(false);
              ctx.addNodeAfter(nodeId, "generation-video-ref", side);
            }}
          >
            <Layers size={14} className="text-sky-300" />
            全能参考
            <span className="node-plus-hint">图/视频/音频</span>
          </button>
        </div>
      )}
    </div>
  );
}
