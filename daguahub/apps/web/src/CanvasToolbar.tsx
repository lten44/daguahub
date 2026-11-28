import { useEffect, useRef } from "react";
import { Tooltip } from "./ui/Tooltip";
import {
  ArrowUp,
  Image as ImageIcon,
  Layers,
  LayoutGrid,
  MessageSquare,
  MousePointer2,
  Music2,
  Plus,
  Redo2,
  Settings,
  Undo2,
  Video,
} from "lucide-react";
import type { NodeKind } from "./types";

type Props = {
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
};

function DockButton({
  title,
  disabled,
  active,
  onClick,
  children,
}: {
  title: string;
  disabled?: boolean;
  active?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <Tooltip label={title}>
      <button
        type="button"
        title={title}
        aria-label={title}
        // 用 aria-disabled 而不是 disabled：按钮留在 tab 序列里，方向键仍能经过它。
        aria-disabled={disabled || undefined}
        onClick={() => {
          if (!disabled) onClick();
        }}
        className={`dock-btn ${active ? "is-active" : ""}`}
      >
        {children}
      </button>
    </Tooltip>
  );
}

/**
 * 工具的 roving tab stop：整个工具条只占一个 Tab 位，方向键在按钮之间移动，
 * Home / End 跳到首尾。`focusgroup` 原生支持时（Chrome 150+）浏览器自己做，
 * 这里只在没有原生支持时补上，避免两套焦点系统打架。
 */
function useToolbarRoving(ref: React.RefObject<HTMLDivElement | null>) {
  useEffect(() => {
    const bar = ref.current;
    if (!bar || "focusGroup" in HTMLElement.prototype) return;
    const items = () => Array.from(bar.querySelectorAll<HTMLButtonElement>("button"));
    const activate = (target: HTMLElement) => {
      for (const button of items()) button.tabIndex = button === target ? 0 : -1;
    };
    items().forEach((button, index) => {
      button.tabIndex = index === 0 ? 0 : -1;
    });
    const onFocusIn = (event: FocusEvent) => {
      const target = event.target;
      if (target instanceof HTMLButtonElement && bar.contains(target)) activate(target);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target;
      if (!(target instanceof HTMLButtonElement) || !bar.contains(target)) return;
      const list = items();
      const index = list.indexOf(target);
      if (index < 0) return;
      let next: HTMLButtonElement | undefined;
      if (event.key === "ArrowRight") next = list[(index + 1) % list.length];
      else if (event.key === "ArrowLeft") next = list[(index - 1 + list.length) % list.length];
      else if (event.key === "Home") next = list[0];
      else if (event.key === "End") next = list[list.length - 1];
      if (!next) return;
      // 只吞掉自己处理的键，Tab 等继续交给浏览器。
      event.preventDefault();
      activate(next);
      next.focus();
    };
    bar.addEventListener("focusin", onFocusIn);
    bar.addEventListener("keydown", onKeyDown);
    return () => {
      bar.removeEventListener("focusin", onFocusIn);
      bar.removeEventListener("keydown", onKeyDown);
    };
  }, [ref]);
}

export function CanvasToolbar({
  canUndo,
  canRedo,
  canRun,
  onUndo,
  onRedo,
  onOpenAdd,
  onFit,
  onTidy,
  onAdd,
  onOpenPrompt,
  onOpenConfig,
  onRun,
}: Props) {
  const barRef = useRef<HTMLDivElement>(null);
  useToolbarRoving(barRef);
  return (
    <div className="canvas-dock" role="toolbar" aria-label="画布操作" ref={barRef}>
      <div className="dock-group" role="group" aria-label="添加节点">
        <button type="button" className="dock-plus" title="添加节点" aria-label="添加节点" onClick={onOpenAdd}>
          <Plus size={18} />
        </button>
        <DockButton title="图片生成" onClick={() => onAdd("generation-image")}>
          <ImageIcon size={16} />
        </DockButton>
        <DockButton title="视频生成" onClick={() => onAdd("generation-video")}>
          <Video size={16} />
        </DockButton>
        <DockButton title="全能参考" onClick={() => onAdd("generation-video-ref")}>
          <Layers size={16} />
        </DockButton>
        <DockButton title="音乐生成" onClick={() => onAdd("generation-music")}>
          <Music2 size={16} />
        </DockButton>
      </div>
      <span className="dock-sep" role="separator" aria-orientation="vertical" />
      <div className="dock-group" role="group" aria-label="视图">
        <DockButton title="适应画布 (F)" onClick={onFit}>
          <MousePointer2 size={16} />
        </DockButton>
        <DockButton title="整理布局 (T)" onClick={onTidy}>
          <LayoutGrid size={16} />
        </DockButton>
      </div>
      <span className="dock-sep" role="separator" aria-orientation="vertical" />
      <div className="dock-group" role="group" aria-label="编辑">
        <DockButton title="撤销 (Ctrl+Z)" disabled={!canUndo} onClick={onUndo}>
          <Undo2 size={16} />
        </DockButton>
        <DockButton title="重做 (Ctrl+Shift+Z)" disabled={!canRedo} onClick={onRedo}>
          <Redo2 size={16} />
        </DockButton>
        <DockButton title="提示词" onClick={onOpenPrompt}>
          <MessageSquare size={16} />
        </DockButton>
        <DockButton title="配置" onClick={onOpenConfig}>
          <Settings size={16} />
        </DockButton>
      </div>
      <button
        type="button"
        className={`dock-run ${canRun ? "is-ready" : ""}`}
        title={canRun ? "运行选中节点" : "先选中一个生成节点"}
        aria-label={canRun ? "运行选中节点" : "先选中一个生成节点"}
        onClick={canRun ? onRun : onOpenAdd}
      >
        <ArrowUp size={18} />
      </button>
    </div>
  );
}
