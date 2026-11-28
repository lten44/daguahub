import { useEffect, useState } from "react";
import { ChevronLeft, ChevronRight, Download, ImageOff, X } from "lucide-react";
import type { GenerationOutput } from "./types";
import { Modal } from "./ui/Modal";
import { announce } from "./ui/live";

type Props = {
  outputs: GenerationOutput[];
  index: number;
  onIndex: (index: number) => void;
  onClose: () => void;
};

export function Lightbox({ outputs, index, onIndex, onClose }: Props) {
  const current = outputs[index] ?? outputs[0];

  // 加载失败的 url。资产库入口已经挡住了「全都是坏图」的情况，但「有几张能用、
  // 翻到坏的那张」仍会露破图 —— 浏览器破图标、缩略图一格格碎掉。
  const [broken, setBroken] = useState<Set<string>>(new Set());
  const markBroken = (url: string) => {
    setBroken((prev) => {
      if (prev.has(url)) return prev;
      const next = new Set(prev);
      next.add(url);
      return next;
    });
  };
  const currentBroken = current ? broken.has(current.url) : false;

  // 视觉上有占位块，读屏用户否则只会听到一个「图片」。
  useEffect(() => {
    if (!currentBroken || !current) return;
    announce(`${current.filename ?? "媒体"} 加载失败`);
  }, [currentBroken, current]);

  // Esc 交给 <dialog> 的 cancel 事件，这里只管左右翻页。
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "ArrowLeft" && outputs.length > 1) {
        onIndex((index - 1 + outputs.length) % outputs.length);
      }
      if (event.key === "ArrowRight" && outputs.length > 1) {
        onIndex((index + 1) % outputs.length);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [index, onIndex, outputs.length]);

  if (!current) return null;

  return (
    <Modal open onClose={onClose} label="媒体预览" className="dg-lightbox" closeOnBackdrop={false}>
      <div
        className="dg-lightbox-inner"
        // 全屏对话框没有可见背板，保留「点空白处关闭」的手感。
        onClick={(event) => {
          if (event.target === event.currentTarget) onClose();
        }}
      >
        <div className="flex h-14 shrink-0 items-center gap-3 border-b border-white/8 px-4">
          <div className="min-w-0 flex-1">
            <div className="truncate text-[0.75rem] text-zinc-200">
              {current.filename ?? "预览"}
            </div>
            <div className="text-[0.625rem] text-zinc-500">
              {current.width && current.height
                ? `${current.width} × ${current.height}`
                : current.kind}
              {current.duration ? ` · ${current.duration.toFixed(1)} 秒` : ""}
              {outputs.length > 1 ? ` · ${index + 1}/${outputs.length}` : ""}
            </div>
          </div>
          <a
            className="flex h-8 items-center gap-1.5 rounded-lg border border-white/10 px-2.5 text-[0.6875rem] text-zinc-300 hover:bg-white/8 hover:text-white"
            href={current.url}
            download
          >
            <Download size={14} /> 下载
          </a>
          <button
            type="button"
            className="grid h-8 w-8 place-items-center rounded-lg text-zinc-400 hover:bg-white/8 hover:text-white"
            onClick={onClose}
            aria-label="关闭预览"
            data-autofocus
          >
            <X size={16} />
          </button>
        </div>

        <div className="relative flex min-h-0 flex-1 items-center justify-center p-6">
          {outputs.length > 1 && (
            <button
              type="button"
              className="absolute left-4 z-10 grid h-10 w-10 place-items-center rounded-full border border-white/10 bg-black/50 text-zinc-200 hover:bg-white/10"
              onClick={() => onIndex((index - 1 + outputs.length) % outputs.length)}
              aria-label="上一张"
            >
              <ChevronLeft size={20} />
            </button>
          )}
          {currentBroken && current.kind !== "audio" ? (
            // 图或视频坏了就直说，别把浏览器的破图标放大到屏幕中央 ——
            // 那个图标既没有尺寸信息也不解释发生了什么。
            <div className="flex flex-col items-center gap-2 px-10 py-12 text-zinc-500">
              <ImageOff size={36} />
              <span className="text-[0.75rem] text-zinc-400">
                {current.kind === "video" ? "这个视频加载失败" : "这张图片加载失败"}
              </span>
              <span className="text-[0.625rem] text-zinc-600">
                文件可能已被移动，或生成服务没在运行
              </span>
            </div>
          ) : current.kind === "video" ? (
            <video
              key={current.url}
              src={current.url}
              controls
              autoPlay
              loop
              onError={() => markBroken(current.url)}
              className="max-h-full max-w-full rounded-lg bg-black shadow-2xl"
            />
          ) : current.kind === "audio" ? (
            // 音频没法用图形占位（浏览器自带播放器会显示「无法播放」），
            // 只记下来让缩略图条与播报保持一致。
            <audio
              src={current.url}
              controls
              onError={() => markBroken(current.url)}
              className="w-full max-w-xl"
            />
          ) : (
            <img
              src={current.url}
              alt={current.filename ?? ""}
              // 点开预览就是要立刻看清这张，给它最高优先级
              fetchPriority="high"
              decoding="async"
              onError={() => markBroken(current.url)}
              className="max-h-full max-w-full rounded-lg object-contain shadow-2xl"
            />
          )}
          {outputs.length > 1 && (
            <button
              type="button"
              className="absolute right-4 z-10 grid h-10 w-10 place-items-center rounded-full border border-white/10 bg-black/50 text-zinc-200 hover:bg-white/10"
              onClick={() => onIndex((index + 1) % outputs.length)}
              aria-label="下一张"
            >
              <ChevronRight size={20} />
            </button>
          )}
        </div>

        {outputs.length > 1 && (
          <div className="flex shrink-0 justify-center gap-2 overflow-x-auto border-t border-white/8 px-4 py-3">
            {outputs.map((output, itemIndex) => (
              <button
                key={`${output.url}-${itemIndex}`}
                type="button"
                className={`h-14 w-14 shrink-0 overflow-hidden rounded-lg border ${
                  itemIndex === index
                    ? "border-[#5b8cff]"
                    : "border-white/10 opacity-60 hover:opacity-100"
                }`}
                onClick={() => onIndex(itemIndex)}
                aria-label={`第 ${itemIndex + 1} 张${itemIndex === index ? "，当前" : ""}`}
                aria-current={itemIndex === index ? "true" : undefined}
              >
                {broken.has(output.url) ? (
                  // 缩略图条一格 56px，破图标会被压成一团黑，换成统一占位还能数出有几张坏。
                  <span className="grid h-full w-full place-items-center bg-white/5 text-zinc-600">
                    <ImageOff size={16} />
                  </span>
                ) : output.kind === "video" ? (
                  <video
                    src={output.url}
                    className="h-full w-full object-cover"
                    muted
                    onError={() => markBroken(output.url)}
                  />
                ) : (
                  <img
                    src={output.url}
                    alt=""
                    className="h-full w-full object-cover"
                    onError={() => markBroken(output.url)}
                  />
                )}
              </button>
            ))}
          </div>
        )}
      </div>
    </Modal>
  );
}
