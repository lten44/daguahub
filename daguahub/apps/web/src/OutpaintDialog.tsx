import { useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, ArrowUp, ArrowDown, Check, Frame, X } from "lucide-react";
import { Modal } from "./ui/Modal";
import { sliderStyle } from "./ui/slider";

type Direction = "left" | "right" | "top" | "bottom";

export function OutpaintDialog({
  url,
  onClose,
  onApply,
}: {
  url: string;
  onClose: () => void;
  onApply: (payload: {
    prompt: string;
    image: Blob;
    mask: Blob;
    width: number;
    height: number;
  }) => Promise<void> | void;
}) {
  const [directions, setDirections] = useState<Direction[]>(["left", "right"]);
  const [amount, setAmount] = useState(25);
  const [prompt, setPrompt] = useState(
    "Extend the scene naturally beyond the original frame, match the lighting, perspective, texture and style, seamless edges, no border, no text.",
  );
  const [preview, setPreview] = useState("");
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const imageRef = useRef<HTMLImageElement | null>(null);

  const geometry = (natural: { width: number; height: number }) => {
    const ratio = amount / 100;
    return {
      left: directions.includes("left") ? Math.round(natural.width * ratio) : 0,
      right: directions.includes("right") ? Math.round(natural.width * ratio) : 0,
      top: directions.includes("top") ? Math.round(natural.height * ratio) : 0,
      bottom: directions.includes("bottom") ? Math.round(natural.height * ratio) : 0,
      width: natural.width + (directions.includes("left") ? Math.round(natural.width * ratio) : 0) + (directions.includes("right") ? Math.round(natural.width * ratio) : 0),
      height: natural.height + (directions.includes("top") ? Math.round(natural.height * ratio) : 0) + (directions.includes("bottom") ? Math.round(natural.height * ratio) : 0),
    };
  };

  const render = async (): Promise<{ image: HTMLCanvasElement; mask: HTMLCanvasElement } | null> => {
    let image = imageRef.current;
    if (!image) {
      image = await new Promise<HTMLImageElement>((resolve, reject) => {
        const next = new Image();
        next.crossOrigin = "anonymous";
        next.onload = () => resolve(next);
        next.onerror = () => reject(new Error("图片加载失败"));
        next.src = url;
      });
      imageRef.current = image;
    }
    const natural = { width: image.naturalWidth, height: image.naturalHeight };
    const box = geometry(natural);
    const canvas = document.createElement("canvas");
    canvas.width = box.width;
    canvas.height = box.height;
    const context = canvas.getContext("2d");
    if (!context) return null;
    // Fill the new area with a blurred version of the original so Qwen sees plausible edges.
    context.save();
    context.filter = "blur(28px)";
    context.drawImage(image, 0, 0, natural.width, natural.height, 0, 0, box.width, box.height);
    context.restore();
    context.drawImage(image, box.left, box.top, natural.width, natural.height);

    const mask = document.createElement("canvas");
    mask.width = box.width;
    mask.height = box.height;
    const maskContext = mask.getContext("2d");
    if (!maskContext) return null;
    maskContext.fillStyle = "#000";
    maskContext.fillRect(0, 0, mask.width, mask.height);
    maskContext.fillStyle = "#fff";
    // Slight overlap into the original frame + feathered edge avoids a hard seam.
    const overlap = Math.max(12, Math.round(Math.min(natural.width, natural.height) * 0.025));
    maskContext.filter = "blur(7px)";
    if (box.left) maskContext.fillRect(0, 0, box.left + overlap, box.height);
    if (box.right) {
      maskContext.fillRect(
        box.width - box.right - overlap,
        0,
        box.right + overlap,
        box.height,
      );
    }
    if (box.top) maskContext.fillRect(0, 0, box.width, box.top + overlap);
    if (box.bottom) {
      maskContext.fillRect(
        0,
        box.height - box.bottom - overlap,
        box.width,
        box.bottom + overlap,
      );
    }
    maskContext.filter = "none";
    setSize({ width: box.width, height: box.height });
    setPreview(canvas.toDataURL("image/png"));
    return { image: canvas, mask };
  };

  useEffect(() => {
    void render().catch((reason) => setError(String(reason)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url, amount, directions.join(",")]);

  const toggle = (direction: Direction) => {
    setDirections((current) =>
      current.includes(direction)
        ? current.filter((item) => item !== direction)
        : [...current, direction],
    );
  };

  const apply = async () => {
    if (!prompt.trim()) {
      setError("请填写扩图方向或内容。");
      return;
    }
    if (!directions.length) {
      setError("至少选择一个扩展方向。");
      return;
    }
    const rendered = await render();
    if (!rendered) {
      setError("扩图准备失败。");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const toBlob = (canvas: HTMLCanvasElement) =>
        new Promise<Blob>((resolve, reject) => {
          canvas.toBlob(
            (value) => (value ? resolve(value) : reject(new Error("编码失败"))),
            "image/png",
          );
        });
      await onApply({
        prompt: prompt.trim(),
        image: await toBlob(rendered.image),
        mask: await toBlob(rendered.mask),
        width: rendered.image.width,
        height: rendered.image.height,
      });
      onClose();
    } catch (reason) {
      setError(String(reason));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open onClose={onClose} label="智能扩图" className="dg-modal-wide">
      <div className="flex max-h-[94vh] w-full flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#1d1d1f] shadow-2xl">
        <div className="flex items-center gap-2 border-b border-white/8 px-4 py-3">
          <Frame size={14} className="text-[#8fb2ff]" />
          <span className="flex-1 text-[0.8125rem] text-zinc-100">智能扩图</span>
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
            {preview ? (
              <img
                src={preview}
                alt="扩图预览"
                className="max-h-[64vh] max-w-full object-contain"
                draggable={false}
              />
            ) : (
              <div className="py-20 text-[0.625rem] text-zinc-500">准备预览…</div>
            )}
          </div>

          <div className="w-full shrink-0 space-y-3 md:w-[300px]">
            <div className="rounded-xl border border-white/8 bg-white/[0.025] p-3">
              <div className="mb-2 text-[0.625rem] text-zinc-400">扩展方向</div>
              <div className="grid grid-cols-2 gap-1.5">
                {(
                  [
                    ["left", "向左", <ArrowLeft size={12} />],
                    ["right", "向右", <ArrowRight size={12} />],
                    ["top", "向上", <ArrowUp size={12} />],
                    ["bottom", "向下", <ArrowDown size={12} />],
                  ] as const
                ).map(([direction, label, icon]) => (
                  <button
                    key={direction}
                    type="button"
                    className={`flex items-center justify-center gap-1 rounded-lg border px-2 py-1.5 text-[0.625rem] ${
                      directions.includes(direction)
                        ? "border-[#8fb2ff]/50 bg-[#8fb2ff]/10 text-[#cfe0ff]"
                        : "border-white/10 text-zinc-500"
                    }`}
                    onClick={() => toggle(direction)}
                  >
                    {icon} {label}
                  </button>
                ))}
              </div>
              <div className="mt-3 flex items-center gap-2 text-[0.5625rem] text-zinc-500">
                <span>扩展</span>
                <input
                  type="range"
                  min={10}
                  max={50}
                  step={5}
                  value={amount}
                  className="composer-range flex-1"
                  style={sliderStyle(amount, 10, 50)}
                  onChange={(event) => setAmount(Number(event.target.value))}
                />
                <span className="w-9 text-right text-zinc-400">{amount}%</span>
              </div>
            </div>

            <textarea
              className="min-h-[150px] w-full resize-y rounded-xl border border-white/10 bg-[#151517] px-3 py-2 text-[0.6875rem] leading-5 text-zinc-200 outline-none focus:border-[#8fb2ff]/60"
              value={prompt}
              onChange={(event) => setPrompt(event.target.value)}
              placeholder="描述扩图区域应该出现什么内容…"
            />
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
            <Check size={12} /> {busy ? "提交中…" : "开始扩图"}
          </button>
        </div>
      </div>
    </Modal>
  );
}
