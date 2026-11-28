import type { RefObject } from "react";
import type { ContextMenuItem } from "../ContextMenu";
import type { CanvasInfo } from "../api";
import { CanvasLibraryDialog } from "../CanvasLibraryDialog";
import { AddNodeMenu } from "../AddNodeMenu";
import { ContextMenu } from "../ContextMenu";
import type { NodeKind } from "../types";

export interface CanvasDialogsProps {
  toast: string | null;
  toastRef: RefObject<HTMLDivElement | null>;
  canvases: CanvasInfo[];
  canvasId: string;
  libraryOpen: boolean;
  onCloseLibrary: () => void;
  onOpenCanvas: (canvas: CanvasInfo) => void;
  onCreateCanvas: () => void;
  onRenameCanvas: (canvas: CanvasInfo) => void;
  onDeleteCanvas: (canvas: CanvasInfo) => void;
  addMenu: { x: number; y: number } | null;
  onSelectNodeKind: (kind: NodeKind) => void;
  onUploadFromMenu: () => void;
  onCloseAddMenu: () => void;
  menu: { x: number; y: number } | null;
  contextItems: ContextMenuItem[];
  onCloseMenu: () => void;
}

/** 画布的提示条、我的画板对话框、添加节点菜单与右键菜单。 */
export function CanvasDialogs(props: CanvasDialogsProps) {
  return (
    <>
      {/* 常驻 live region：容器一直存在，只有文案变化时才播报，避免提示一闪而过被读屏漏读。 */}
      <div
        ref={props.toastRef}
        role="status"
        aria-live="polite"
        aria-atomic="true"
        popover="manual"
        className="dg-toast rounded-lg border border-white/10 bg-zinc-900/95 px-3 py-2 text-[0.6875rem] text-zinc-200 shadow-xl"
      >
        {props.toast ?? ""}
      </div>

      {props.libraryOpen && (
        <CanvasLibraryDialog
          canvases={props.canvases}
          currentId={props.canvasId}
          onClose={props.onCloseLibrary}
          onOpen={(canvas) => {
            props.onCloseLibrary();
            props.onOpenCanvas(canvas);
          }}
          onCreate={() => {
            props.onCloseLibrary();
            props.onCreateCanvas();
          }}
          onRename={props.onRenameCanvas}
          onDelete={props.onDeleteCanvas}
        />
      )}

      {props.addMenu && (
        <AddNodeMenu
          x={props.addMenu.x}
          y={props.addMenu.y}
          onSelect={props.onSelectNodeKind}
          onUpload={props.onUploadFromMenu}
          onClose={props.onCloseAddMenu}
        />
      )}

      {props.menu && (
        <ContextMenu
          x={props.menu.x}
          y={props.menu.y}
          items={props.contextItems}
          onClose={props.onCloseMenu}
        />
      )}
    </>
  );
}
