import { FolderOpen, Image as ImageIcon, Layers, LayoutGrid, MousePointer2, Music2, Sparkles, UploadCloud, Video } from "lucide-react";
import type { NodeKind } from "../types";
import { CanvasToolbar } from "../CanvasToolbar";

import type { AlignMode } from "./useCanvasArrange";

export interface CanvasOverlaysProps {
  empty: boolean;
  onOpenLibrary: () => void;
  onAddAtCenter: (kind: NodeKind) => void;
  canUndo: boolean;
  canRedo: boolean;
  canRun: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onOpenAdd: () => void;
  onFit: () => void;
  onTidy: () => void;
  onAdd: (kind: NodeKind) => void;
  onOpenPrompt: () => void;
  onOpenConfig: () => void;
  onRun: () => void;
  onToggleAssets: () => void;
  zoom: number;
  dropActive: boolean;
  selectedCount: number;
  onAlign: (mode: AlignMode) => void;
  onGroup: () => void;
}

const EMPTY_KINDS: { label: string; icon: typeof ImageIcon; kind: NodeKind }[] = [
  { label: "图片生成", icon: ImageIcon, kind: "generation-image" },
  { label: "视频生成", icon: Video, kind: "generation-video" },
  { label: "全能参考", icon: Layers, kind: "generation-video-ref" },
  { label: "音乐生成", icon: Music2, kind: "generation-music" },
  { label: "文本", icon: Sparkles, kind: "text" },
];

const ALIGN_MODES: [AlignMode, string][] = [
  ["left", "左对齐"],
  ["centerX", "水平居中"],
  ["right", "右对齐"],
  ["top", "顶部对齐"],
  ["middleY", "垂直居中"],
  ["bottom", "底部对齐"],
  ["distributeX", "水平等距"],
  ["distributeY", "垂直等距"],
];

/** 画布上的浮层：空态引导、工具条、右下角资产入口、拖放提示、多选对齐条。 */
export function CanvasOverlays(props: CanvasOverlaysProps) {
  const { empty, onOpenLibrary, onAddAtCenter, dropActive, selectedCount, onAlign, onGroup, zoom } = props;

  return (
    <>
      {empty && (
        <div className="canvas-empty">
          <div className="canvas-empty-tip">
            <MousePointer2 size={14} /> 双击画布 自由生成节点
          </div>
          <button type="button" className="canvas-empty-board" onClick={onOpenLibrary}>
            <LayoutGrid size={14} />
            打开我的画板
          </button>
          <div className="canvas-empty-grid">
            {EMPTY_KINDS.map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.kind}
                  type="button"
                  className="canvas-empty-btn"
                  onClick={() => onAddAtCenter(item.kind)}
                >
                  <Icon size={18} />
                  {item.label}
                </button>
              );
            })}
          </div>
        </div>
      )}

      <CanvasToolbar
        canUndo={props.canUndo}
        canRedo={props.canRedo}
        canRun={props.canRun}
        onUndo={props.onUndo}
        onRedo={props.onRedo}
        onOpenAdd={props.onOpenAdd}
        onFit={props.onFit}
        onTidy={props.onTidy}
        onAdd={props.onAdd}
        onOpenPrompt={props.onOpenPrompt}
        onOpenConfig={props.onOpenConfig}
        onRun={props.onRun}
      />

      <div className="canvas-corner">
        <button type="button" className="corner-btn" onClick={props.onToggleAssets}>
          <FolderOpen size={14} /> 资产管理
        </button>
        <span className="corner-zoom">{Math.round(zoom * 100)}%</span>
      </div>

      {dropActive && (
        <div className="pointer-events-none absolute inset-4 z-50 grid place-items-center rounded-2xl border-2 border-dashed border-[#5b8cff]/50 bg-[#0a0b0d]/70 backdrop-blur-[2px]">
          <div className="text-center">
            <UploadCloud size={32} className="mx-auto text-[#8fb2ff]" />
            <div className="mt-3 text-sm text-zinc-200">释放文件，加入画布</div>
            <div className="mt-1 text-[0.6875rem] text-zinc-500">图片 / 视频 / 音频</div>
          </div>
        </div>
      )}

      {selectedCount > 1 && (
        <div className="absolute bottom-20 left-1/2 z-40 flex -translate-x-1/2 items-center gap-2 rounded-xl border border-white/10 bg-[#111318]/95 px-3 py-2 text-[0.6875rem] text-zinc-300 shadow-xl backdrop-blur">
          已选 {selectedCount} 个节点
          <span className="mx-1 h-4 w-px bg-white/10" />
          {ALIGN_MODES.map(([mode, title]) => (
            <button
              key={mode}
              type="button"
              title={title}
              className="rounded-md px-1.5 py-1 text-[0.625rem] text-zinc-400 hover:bg-white/10 hover:text-zinc-100"
              onClick={() => onAlign(mode)}
            >
              {title.replace("对齐", "").replace("水平", "横").replace("垂直", "纵")}
            </button>
          ))}
          <span className="mx-1 h-4 w-px bg-white/10" />
          <button
            type="button"
            className="rounded-lg bg-[#5b8cff] px-2.5 py-1 text-[0.6875rem] font-medium text-white hover:bg-[#6f9bff]"
            onClick={onGroup}
          >
            组成组
          </button>
          <span className="text-zinc-500">G</span>
        </div>
      )}
    </>
  );
}
