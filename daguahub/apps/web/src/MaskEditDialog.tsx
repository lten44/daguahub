import {
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { Brush, Check, Eraser, RotateCcw, X } from "lucide-react";
import { Modal } from "./ui/Modal";
import { sliderStyle } from "./ui/slider";

export function MaskEditDialog({
  url,
  onClose,
  onApply,
}: {
  url: string;
  onClose: () => void;
  onApply: (payload: { prompt: string; mask: Blob }) => Promise<void> | void;
}) {
  const [prompt, setPrompt] = useState("");
  const [brush, setBrush] = useState(64);
  const [mode, setMode] = useState<"paint" | "erase">("paint");
  const [hasPaint, setHasPaint] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  const previewRef = useRef<HTMLCanvasElement>(null);
  const maskRef = useRef<HTMLCanvasElement>(null);
  const drawingRef = useRef(false);

  useEffect(() => {
    const image = new Image();
    image.crossOrigin = "anonymous";
    image.onload = () => {
      setSize({ width: image.naturalWidth, height: image.naturalHeight });
      const preview = previewRef.current;
      const mask = maskRef.current;
      if (!preview || !mask) return;
      preview.width = image.naturalWidth;
      preview.height = image.naturalHeight;
      mask.width = image.naturalWidth;
      mask.height = image.naturalHeight;
      const previewContext = preview.getContext("2d");
      const maskContext = mask.getContext("2d");
      if (previewContext) {
        previewContext.clearRect(0, 0, preview.width, preview.height);
      }
      if (maskContext) {
        maskContext.fillStyle = "#000";
        maskContext.fillRect(0, 0, mask.width, mask.height);
      }
    };
    image.onerror = () => setError("图片加载失败");
    image.src = url;
  }, [url]);

  const pointFor = (
    event: ReactPointerEvent<HTMLCanvasElement>,
  ): { x: number; y: number } => {
    const canvas = event.currentTarget;
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((event.clientX - rect.left) / rect.width) * canvas.width,
      y: ((event.clientY - rect.top) / rect.height) * canvas.height,
    };
  };

  const draw = (event: ReactPointerEvent<HTMLCanvasElement>, from?: { x: number; y: number }) => {
    const point = pointFor(event);
    const previewContext = previewRef.current?.getContext("2d");
    const maskContext = maskRef.current?.getContext("2d");
    if (!previewContext || !maskContext) return;
    const last = from ?? point;
    const radius = Math.max(1, (brush / 2) * (event.currentTarget.width / event.currentTarget.getBoundingClientRect().width));
    for (const [context, color, operation] of [
      [previewContext, "rgba(60, 170, 255, 0.6)", mode === "erase" ? "destination-out" : "source-over"],
      [maskContext, "#fff", mode === "erase" ? "source-over" : "source-over"],
    ] as const) {
      context.save();
      context.globalCompositeOperation = operation;
      context.strokeStyle = mode === "erase" ? "#000" : color;
      context.fillStyle = mode === "erase" ? "#000" : color;
      context.lineWidth = radius * 2;
      context.lineCap = "round";
      context.lineJoin = "round";
      context.beginPath();
      context.moveTo(last.x, last.y);
      context.lineTo(point.x, point.y);
      context.stroke();
      context.beginPath();
      context.arc(point.x, point.y, radius, 0, Math.PI * 2);
      context.fill();
      context.restore();
    }
    if (mode === "paint") setHasPaint(true);
  };

  const start = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    drawingRef.current = true;
    draw(event);
  };

  const move = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current) return;
    event.preventDefault();
    draw(event);
  };

  const stop = () => {
    drawingRef.current = false;
  };

  const clearMask = () => {
    const preview = previewRef.current;
    const mask = maskRef.current;
    if (preview) preview.getContext("2d")?.clearRect(0, 0, preview.width, preview.height);
    if (mask) {
      const context = mask.getContext("2d");
      if (context) {
        context.fillStyle = "#000";
        context.fillRect(0, 0, mask.width, mask.height);
      }
    }
    setHasPaint(false);
  };

  const apply = async () => {
    if (!prompt.trim()) {
      setError("请填写重绘内容。");
      return;
    }
    if (!hasPaint) {
      setError("请先在图片上涂抹要重绘的区域。");
      return;
    }
    const mask = maskRef.current;
    if (!mask) return;
    setBusy(true);
    setError("");
    try {
      const blob = await new Promise<Blob>((resolve, reject) => {
        mask.toBlob(
          (value) => (value ? resolve(value) : reject(new Error("蒙版编码失败"))),
          "image/png",
        );
      });
      await onApply({ prompt: prompt.trim(), mask: blob });
      onClose();
    } catch (reason) {
      setError(String(reason));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open onClose={onClose} label="蒙版重绘" className="dg-modal-wide">
      <div className="flex max-h-[94vh] w-full flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#1d1d1f] shadow-2xl">
        <div className="flex items-center gap-2 border-b border-white/8 px-4 py-3">
          <Brush size={14} className="text-[#8fb2ff]" />
          <span className="flex-1 text-[0.8125rem] text-zinc-100">蒙版重绘</span>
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

        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-auto p-4 md:flex-row">
          <div className="flex min-w-0 flex-1 items-center justify-center rounded-xl bg-black/40 p-2">
            <div className="relative inline-block max-h-[64vh] max-w-full">
              <img
                src={url}
                alt=""
                draggable={false}
                className="block max-h-[64vh] max-w-full object-contain"
              />
              <canvas
                ref={previewRef}
                className="absolute inset-0 h-full w-full cursor-crosshair"
                onPointerDown={start}
                onPointerMove={move}
                onPointerUp={stop}
                onPointerCancel={stop}
              />
              <canvas ref={maskRef} className="hidden" />
            </div>
          </div>

          <div className="w-full shrink-0 space-y-3 md:w-[300px]">
            <div className="rounded-xl border border-white/8 bg-white/[0.025] p-3">
              <div className="mb-2 flex items-center gap-2">
                <button
                  type="button"
                  className={`flex items-center gap-1 rounded-lg border px-2 py-1 text-[0.625rem] ${
                    mode === "paint"
                      ? "border-[#8fb2ff]/50 bg-[#8fb2ff]/10 text-[#cfe0ff]"
                      : "border-white/10 text-zinc-400"
                  }`}
                  onClick={() => setMode("paint")}
                >
                  <Brush size={12} /> 画笔
                </button>
                <button
                  type="button"
                  className={`flex items-center gap-1 rounded-lg border px-2 py-1 text-[0.625rem] ${
                    mode === "erase"
                      ? "border-[#8fb2ff]/50 bg-[#8fb2ff]/10 text-[#cfe0ff]"
                      : "border-white/10 text-zinc-400"
                  }`}
                  onClick={() => setMode("erase")}
                >
                  <Eraser size={12} /> 橡皮
                </button>
                <button
                  type="button"
                  className="ml-auto flex items-center gap-1 rounded-lg px-2 py-1 text-[0.625rem] text-zinc-500 hover:bg-white/8"
                  onClick={clearMask}
                >
                  <RotateCcw size={12} /> 清空
                </button>
              </div>
              <div className="flex items-center gap-2 text-[0.5625rem] text-zinc-500">
                <span>笔刷</span>
                <input
                  type="range"
                  min={8}
                  max={240}
                  step={4}
                  value={brush}
                  className="composer-range flex-1"
                  style={sliderStyle(brush, 8, 240)}
                  onChange={(event) => setBrush(Number(event.target.value))}
                />
                <span className="w-7 text-right text-zinc-400">{brush}</span>
              </div>
            </div>

            <textarea
              className="min-h-[150px] w-full resize-y rounded-xl border border-white/10 bg-[#151517] px-3 py-2 text-[0.6875rem] leading-5 text-zinc-200 outline-none focus:border-[#8fb2ff]/60"
              value={prompt}
              onChange={(event) => setPrompt(event.target.value)}
              placeholder="描述要重绘成什么，例如：把这里换成一只橘猫，保留原有光影和材质…"
            />
            <p className="text-[0.5625rem] leading-4 text-zinc-600">
              白色区域会被重绘，其他区域保持原样。建议笔刷略大于目标边缘。
            </p>
            {error && (
              <div className="rounded-lg border border-rose-500/20 bg-rose-500/10 px-2 py-1.5 text-[0.625rem] text-rose-200">
                {error}
              </div>
            )}
          </div>
        </div>

        <div className="flex justify-end gap-2 border-t border-white/8 px-4 py-3">
          <button
            type="button"
            className="rounded-lg px-3 py-1.5 text-[0.6875rem] text-zinc-400 hover:bg-white/8"
            onClick={onClose}
          >
            取消
          </button>
          <button
            type="button"
            className="flex items-center gap-1 rounded-lg bg-[#8fb2ff] px-3 py-1.5 text-[0.6875rem] font-semibold text-zinc-900 disabled:opacity-40"
            disabled={busy}
            onClick={() => void apply()}
          >
            <Check size={12} /> {busy ? "提交中…" : "开始重绘"}
          </button>
        </div>
      </div>
    </Modal>
  );
}
