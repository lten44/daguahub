import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { Check, Crop, RotateCcw, X } from "lucide-react";
import { Modal } from "./ui/Modal";

type CropRect = { x: number; y: number; width: number; height: number };
type Handle = "n" | "e" | "s" | "w" | "ne" | "nw" | "se" | "sw";

const HANDLES: Handle[] = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];
const DEFAULT_CROP: CropRect = { x: 0.08, y: 0.08, width: 0.84, height: 0.84 };
const MIN_SIZE = 0.04;
const RATIOS = [
  { id: "free", label: "自由", ratio: 0 },
  { id: "1:1", label: "1:1", ratio: 1 },
  { id: "4:3", label: "4:3", ratio: 4 / 3 },
  { id: "16:9", label: "16:9", ratio: 16 / 9 },
  { id: "9:16", label: "9:16", ratio: 9 / 16 },
];

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value));
}

export function ImageCropDialog({
  url,
  onClose,
  onApply,
}: {
  url: string;
  onClose: () => void;
  onApply: (blob: Blob) => Promise<void> | void;
}) {
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  const [crop, setCrop] = useState<CropRect>(DEFAULT_CROP);
  const [ratio, setRatio] = useState("free");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const stageRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const image = new Image();
    image.onload = () => {
      setSize({ width: image.naturalWidth, height: image.naturalHeight });
      setCrop(DEFAULT_CROP);
    };
    image.onerror = () => setError("图片加载失败");
    image.src = url;
  }, [url]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const applyRatio = (nextRatio: string, base: CropRect = crop) => {
    setRatio(nextRatio);
    if (!size || nextRatio === "free") return;
    const preset = RATIOS.find((item) => item.id === nextRatio);
    if (!preset?.ratio) return;
    const normalized = preset.ratio * (size.height / size.width);
    let width = base.width;
    let height = width / normalized;
    if (height > base.height) {
      height = base.height;
      width = height * normalized;
    }
    setCrop({
      x: clamp(base.x + (base.width - width) / 2, 0, 1 - width),
      y: clamp(base.y + (base.height - height) / 2, 0, 1 - height),
      width,
      height,
    });
  };

  const startDrag = (
    mode: "move" | "resize",
    event: ReactPointerEvent,
    handle?: Handle,
  ) => {
    event.preventDefault();
    event.stopPropagation();
    const box = stageRef.current?.getBoundingClientRect();
    if (!box) return;
    const startX = event.clientX;
    const startY = event.clientY;
    const startCrop = crop;
    const preset = RATIOS.find((item) => item.id === ratio);
    const normalizedRatio =
      preset?.ratio && size ? preset.ratio * (size.height / size.width) : null;

    const move = (pointer: PointerEvent) => {
      const dx = (pointer.clientX - startX) / box.width;
      const dy = (pointer.clientY - startY) / box.height;
      if (mode === "move") {
        setCrop({
          ...startCrop,
          x: clamp(startCrop.x + dx, 0, 1 - startCrop.width),
          y: clamp(startCrop.y + dy, 0, 1 - startCrop.height),
        });
        return;
      }
      if (!handle) return;
      let next = { ...startCrop };
      if (handle.includes("e")) next.width = startCrop.width + dx;
      if (handle.includes("s")) next.height = startCrop.height + dy;
      if (handle.includes("w")) {
        next.x = startCrop.x + dx;
        next.width = startCrop.width - dx;
      }
      if (handle.includes("n")) {
        next.y = startCrop.y + dy;
        next.height = startCrop.height - dy;
      }
      if (normalizedRatio) {
        const useWidth =
          handle.includes("e") ||
          handle.includes("w") ||
          Math.abs(dx) >= Math.abs(dy);
        if (useWidth) next.height = next.width / normalizedRatio;
        else next.width = next.height * normalizedRatio;
        if (handle.includes("w")) next.x = startCrop.x + startCrop.width - next.width;
        if (handle.includes("n")) next.y = startCrop.y + startCrop.height - next.height;
      }
      next.width = clamp(next.width, MIN_SIZE, 1);
      next.height = clamp(next.height, MIN_SIZE, 1);
      next.x = clamp(next.x, 0, 1 - next.width);
      next.y = clamp(next.y, 0, 1 - next.height);
      setCrop(next);
    };

    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };

  const confirm = async () => {
    if (!size) return;
    setBusy(true);
    setError("");
    try {
      const canvas = document.createElement("canvas");
      const sx = Math.round(crop.x * size.width);
      const sy = Math.round(crop.y * size.height);
      const sw = Math.max(1, Math.round(crop.width * size.width));
      const sh = Math.max(1, Math.round(crop.height * size.height));
      canvas.width = sw;
      canvas.height = sh;
      const context = canvas.getContext("2d");
      if (!context) throw new Error("浏览器不支持 Canvas");
      const image = new Image();
      await new Promise<void>((resolve, reject) => {
        image.onload = () => resolve();
        image.onerror = () => reject(new Error("图片加载失败"));
        image.src = url;
      });
      context.drawImage(image, sx, sy, sw, sh, 0, 0, sw, sh);
      const blob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(
          (value) => (value ? resolve(value) : reject(new Error("编码失败"))),
          "image/png",
        );
      });
      await onApply(blob);
      onClose();
    } catch (reason) {
      setError(String(reason));
    } finally {
      setBusy(false);
    }
  };

  if (!url) return null;

  return (
    <Modal open onClose={onClose} label="图片裁剪" className="dg-modal-wide">
      <div className="flex max-h-[92vh] w-full flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#1d1d1f] shadow-2xl">
        <div className="flex items-center gap-2 border-b border-white/8 px-4 py-3">
          <Crop size={14} className="text-[#8fb2ff]" />
          <span className="flex-1 text-[0.8125rem] text-zinc-100">图片裁剪</span>
          <span className="text-[0.5625rem] text-zinc-500">
            {size ? `${size.width} × ${size.height}` : "读取中…"}
          </span>
          <button
            type="button"
            className="grid h-7 w-7 place-items-center rounded-lg text-zinc-500 hover:bg-white/8"
            onClick={onClose}
            aria-label="关闭"
          >
            <X size={14} />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-auto p-4">
          <div className="flex min-h-[320px] items-center justify-center rounded-xl bg-black/40 p-2">
            <div
              ref={stageRef}
              className="relative inline-block max-h-[62vh] max-w-full select-none"
            >
              <img
                src={url}
                alt=""
                draggable={false}
                className="block max-h-[62vh] max-w-full object-contain"
              />
              <div
                className="absolute inset-x-0 top-0 bg-black/55"
                style={{ height: `${crop.y * 100}%` }}
              />
              <div
                className="absolute inset-x-0 bottom-0 bg-black/55"
                style={{ height: `${(1 - crop.y - crop.height) * 100}%` }}
              />
              <div
                className="absolute bg-black/55"
                style={{
                  left: 0,
                  top: `${crop.y * 100}%`,
                  width: `${crop.x * 100}%`,
                  height: `${crop.height * 100}%`,
                }}
              />
              <div
                className="absolute bg-black/55"
                style={{
                  right: 0,
                  top: `${crop.y * 100}%`,
                  width: `${(1 - crop.x - crop.width) * 100}%`,
                  height: `${crop.height * 100}%`,
                }}
              />
              <div
                className="absolute cursor-move border border-white shadow-[0_0_0_1px_rgba(0,0,0,.45)]"
                style={{
                  left: `${crop.x * 100}%`,
                  top: `${crop.y * 100}%`,
                  width: `${crop.width * 100}%`,
                  height: `${crop.height * 100}%`,
                }}
                onPointerDown={(event) => startDrag("move", event)}
              >
                <div className="pointer-events-none absolute inset-x-0 top-1/3 border-t border-white/40" />
                <div className="pointer-events-none absolute inset-x-0 top-2/3 border-t border-white/40" />
                <div className="pointer-events-none absolute inset-y-0 left-1/3 border-l border-white/40" />
                <div className="pointer-events-none absolute inset-y-0 left-2/3 border-l border-white/40" />
                {HANDLES.map((handle) => (
                  <button
                    key={handle}
                    type="button"
                    className="absolute h-3 w-3 rounded-full border border-black bg-white"
                    style={{
                      top: handle.includes("n")
                        ? "-6px"
                        : handle.includes("s")
                          ? "calc(100% - 6px)"
                          : "calc(50% - 6px)",
                      left: handle.includes("w")
                        ? "-6px"
                        : handle.includes("e")
                          ? "calc(100% - 6px)"
                          : "calc(50% - 6px)",
                      cursor: `${handle}-resize`,
                    }}
                    onPointerDown={(event) => startDrag("resize", event, handle)}
                  />
                ))}
              </div>
            </div>
          </div>
          {size && (
            <div className="mt-2 text-center text-[0.5625rem] text-zinc-500">
              输出 {Math.max(1, Math.round(crop.width * size.width))} ×{" "}
              {Math.max(1, Math.round(crop.height * size.height))} px
            </div>
          )}
          {error && (
            <div className="mt-2 rounded-lg border border-rose-500/20 bg-rose-500/10 px-2 py-1.5 text-[0.625rem] text-rose-200">
              {error}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 border-t border-white/8 px-4 py-3">
          <div className="flex flex-wrap gap-1">
            {RATIOS.map((item) => (
              <button
                key={item.id}
                type="button"
                className={`rounded-md border px-2 py-1 text-[0.5625rem] ${
                  ratio === item.id
                    ? "border-[#8fb2ff]/50 bg-[#8fb2ff]/10 text-[#cfe0ff]"
                    : "border-white/8 text-zinc-500 hover:text-zinc-300"
                }`}
                onClick={() => applyRatio(item.id)}
              >
                {item.label}
              </button>
            ))}
          </div>
          <div className="flex-1" />
          <button
            type="button"
            className="flex items-center gap-1 rounded-lg px-2 py-1 text-[0.625rem] text-zinc-500 hover:bg-white/8"
            onClick={() => {
              setCrop(DEFAULT_CROP);
              setRatio("free");
            }}
          >
            <RotateCcw size={12} /> 重置
          </button>
          <button
            type="button"
            className="rounded-lg border border-white/10 px-3 py-1 text-[0.625rem] text-zinc-300"
            onClick={onClose}
          >
            取消
          </button>
          <button
            type="button"
            className="flex items-center gap-1 rounded-lg bg-[#8fb2ff] px-3 py-1 text-[0.625rem] font-semibold text-zinc-900 disabled:opacity-40"
            disabled={!size || busy}
            onClick={() => void confirm()}
          >
            <Check size={12} /> {busy ? "处理中…" : "应用裁剪"}
          </button>
        </div>
      </div>
    </Modal>
  );
}
