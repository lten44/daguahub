import { FolderOpen, LayoutGrid, Pencil, Plus, Trash2, X } from "lucide-react";
import type { CanvasInfo } from "./api";
import { Modal } from "./ui/Modal";

export function CanvasLibraryDialog({
  canvases,
  currentId,
  onClose,
  onOpen,
  onCreate,
  onRename,
  onDelete,
}: {
  canvases: CanvasInfo[];
  currentId: string;
  onClose: () => void;
  onOpen: (canvas: CanvasInfo) => void;
  onCreate: () => void;
  onRename: (canvas: CanvasInfo) => void;
  onDelete: (canvas: CanvasInfo) => void;
}) {
  return (
    <Modal open onClose={onClose} label="我的画板" className="dg-canvas-library">
      <div className="flex max-h-[88vh] w-full flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#1b1b1d] shadow-2xl">
        <div className="flex items-center gap-3 border-b border-white/8 px-5 py-4">
          <span className="grid h-9 w-9 place-items-center rounded-xl bg-[#8fb2ff]/12 text-[#8fb2ff]">
            <LayoutGrid size={18} />
          </span>
          <div className="flex-1">
            <div className="dg-canvas-dialog-title font-semibold text-zinc-100">我的画板</div>
            <div className="mt-0.5 text-[0.625rem] text-zinc-500">
              {canvases.length} 个画板 · 当前：{canvases.find((item) => item.id === currentId)?.name ?? "未命名"}
            </div>
          </div>
          <button
            type="button"
            className="flex items-center gap-1 rounded-lg bg-[#8fb2ff] px-3 py-1.5 text-[0.6875rem] font-semibold text-zinc-900"
            onClick={onCreate}
          >
            <Plus size={12} /> 新建画板
          </button>
          <button
            type="button"
            className="grid h-8 w-8 place-items-center rounded-lg text-zinc-500 hover:bg-white/8"
            onClick={onClose}
            aria-label="关闭"
          >
            <X size={14} />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-5">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {canvases.map((canvas) => {
              const active = canvas.id === currentId;
              return (
                <div
                  key={canvas.id}
                  className={`group relative flex min-h-[150px] flex-col rounded-xl border p-3 transition ${
                    active
                      ? "border-[#8fb2ff]/60 bg-[#8fb2ff]/[0.08]"
                      : "border-white/8 bg-white/[0.025] hover:border-white/20"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="grid h-9 w-9 place-items-center rounded-lg bg-white/[0.05] text-zinc-400">
                      <LayoutGrid size={16} />
                    </div>
                    {active && (
                      <span className="dg-canvas-dialog-badge rounded-full border border-[#8fb2ff]/30 px-2 py-0.5 text-[#cfe0ff]">
                        当前
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    className="mt-3 min-w-0 flex-1 text-left"
                    onClick={() => onOpen(canvas)}
                  >
                    <div className="truncate text-[0.8125rem] font-medium text-zinc-200">
                      {canvas.name}
                    </div>
                    <div className="mt-1 text-[0.5625rem] text-zinc-600">
                      {canvas.updatedAt
                        ? `最近编辑 ${new Date(canvas.updatedAt).toLocaleString("zh-CN", {
                            month: "2-digit",
                            day: "2-digit",
                            hour: "2-digit",
                            minute: "2-digit",
                          })}`
                        : "尚未保存"}
                    </div>
                  </button>
                  <div className="mt-2 flex items-center gap-1 border-t border-white/6 pt-2">
                    <button
                      type="button"
                      className="flex items-center gap-1 rounded-md px-2 py-1 text-[0.5625rem] text-zinc-400 hover:bg-white/8 hover:text-zinc-100"
                      onClick={() => onOpen(canvas)}
                    >
                      <FolderOpen size={10} /> 打开
                    </button>
                    <button
                      type="button"
                      className="grid h-6 w-6 place-items-center rounded-md text-zinc-600 hover:bg-white/8 hover:text-zinc-300"
                      title="重命名"
                      onClick={() => onRename(canvas)}
                    >
                      <Pencil size={10} />
                    </button>
                    <button
                      type="button"
                      className="grid h-6 w-6 place-items-center rounded-md text-zinc-600 hover:bg-rose-500/10 hover:text-rose-300"
                      title="删除"
                      disabled={canvases.length <= 1}
                      onClick={() => onDelete(canvas)}
                    >
                      <Trash2 size={10} />
                    </button>
                  </div>
                </div>
              );
            })}

            <button
              type="button"
              className="flex min-h-[150px] flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-white/12 text-zinc-500 transition hover:border-[#8fb2ff]/40 hover:text-[#cfe0ff]"
              onClick={onCreate}
            >
              <Plus size={20} />
              <span className="text-[0.6875rem]">新建一个画板</span>
            </button>
          </div>
        </div>

        <div className="border-t border-white/8 px-5 py-2.5 text-[0.5625rem] text-zinc-600">
          画板会保存节点、连线、生成参数和结果引用。切换画板前会自动保存当前画板。
        </div>
      </div>
    </Modal>
  );
}
