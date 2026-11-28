import { ChevronDown, Cpu, Eye, LayoutGrid, MemoryStick, Play, Plus } from "lucide-react";
import { TaskQueue } from "../TaskQueue";

export interface CanvasTopBarProps {
  canvasName: string;
  busy: boolean;
  savedAt: number | null;
  saveState: "error" | "idle" | "saved" | "saving";
  memoryText: string;
  comfyOnline: boolean;
  comfyStarting: boolean;
  hiddenCount: number;
  onOpenLibrary: () => void;
  onOpenAddMenu: (point: { x: number; y: number }) => void;
  onTidy: () => void;
  onShowHidden: () => void;
  onStartComfy: () => void;
}

/** 画布顶栏：品牌、我的画板入口、添加/整理、保存状态、后端与显存、任务队列。 */
export function CanvasTopBar(props: CanvasTopBarProps) {
  const {
    canvasName,
    busy,
    savedAt,
    saveState,
    memoryText,
    comfyOnline,
    comfyStarting,
    hiddenCount,
    onOpenLibrary,
    onOpenAddMenu,
    onTidy,
    onShowHidden,
    onStartComfy,
  } = props;

  return (
    <header className="topbar">
      <div className="flex min-w-0 items-center gap-2">
        <span className="brand-mark">
          <img
            src="/logo-dagua-mark-60.png"
            srcSet="/logo-dagua-mark-60.png 1x, /logo-dagua-mark-96.png 2x"
            alt="DAGUA工作台"
            draggable={false}
            width={30}
            height={30}
          />
        </span>
        <div className="brand-name">DAGUA工作台</div>
        <button
          type="button"
          className="canvas-entry"
          title="打开我的画板"
          disabled={busy}
          onClick={onOpenLibrary}
        >
          <LayoutGrid size={16} className="canvas-entry-icon" />
          <span className="canvas-entry-copy">
            <small>我的画板</small>
            <strong>{canvasName}</strong>
          </span>
          <ChevronDown size={12} className="canvas-entry-chevron" />
        </button>
        <button
          type="button"
          className="top-icon top-action"
          title="添加节点"
          disabled={busy}
          onClick={(event) => {
            const rect = event.currentTarget.getBoundingClientRect();
            onOpenAddMenu({ x: rect.left, y: rect.bottom + 8 });
          }}
        >
          <Plus size={14} />
          <span className="top-action-label">添加</span>
        </button>
        <button
          type="button"
          className="top-icon top-action"
          title="整理布局"
          disabled={busy}
          onClick={onTidy}
        >
          <LayoutGrid size={14} />
          <span className="top-action-label">整理</span>
        </button>
        {hiddenCount > 0 && (
          <button
            type="button"
            className="top-icon top-icon-badge"
            title={`显示隐藏节点 (${hiddenCount})`}
            disabled={busy}
            onClick={onShowHidden}
          >
            <Eye size={14} />
            <span>{hiddenCount}</span>
          </button>
        )}
      </div>

      <div className="flex-1" />

      <div className="top-status" title={savedAt ? new Date(savedAt).toLocaleString() : "尚未保存"}>
        <span
          className={`h-1.5 w-1.5 rounded-full ${
            saveState === "error"
              ? "bg-rose-400"
              : saveState === "saving"
                ? "animate-pulse bg-amber-300"
                : "bg-emerald-400"
          }`}
        />
        {saveState === "error" ? "保存失败" : saveState === "saving" ? "保存中" : "已保存"}
      </div>

      {comfyOnline ? (
        <div className="top-pill" title="本地图像 / 视频后端已连上">
          <Cpu size={14} className="text-emerald-300" />
          ComfyUI 在线
        </div>
      ) : (
        <button
          type="button"
          className="top-pill top-pill-action"
          onClick={onStartComfy}
          disabled={comfyStarting}
          title="离线时本地生成不可用。点一下让工作台启动本地 ComfyUI 便携包（约 30–90 秒）。"
        >
          <Cpu size={14} className="text-rose-300" />
          {comfyStarting ? "ComfyUI 启动中…" : "ComfyUI 离线"}
          {comfyStarting ? null : <Play size={12} />}
        </button>
      )}
      <div className="top-pill">
        <MemoryStick size={14} className="text-cyan-300" />
        VRAM {memoryText}
      </div>

      {!busy && <TaskQueue projectId="" mode="topbar" onSelect={() => {}} />}
    </header>
  );
}
