import { useContext, useEffect, useRef, useState, type ReactNode } from "react";
import {
  Copy,
  Crop,
  Download,
  Eye,
  EyeOff,
  FileJson,
  Grid2X2,
  Lock,
  Maximize2,
  MoreHorizontal,
  Trash2,
  Unlock,
} from "lucide-react";
import { enhanceVideoSource, fetchMediaJob, uploadAsset } from "./api";
import { CanvasContext } from "./CanvasContext";
import { ImageCropDialog } from "./ImageCropDialog";
import { GridSplitDialog } from "./GridSplitDialog";
import { VideoFrameDialog } from "./VideoFrameDialog";
import type { MediaDerivation } from "./types";
import { useConfirm } from "./ui/ConfirmDialog";
import { announce } from "./ui/live";
import { openOnArrow, useMenuKeys } from "./ui/menuKeys";

/**
 * 复制到剪贴板并播报结果。
 * 节点菜单里的两个复制项原来是裸调 `navigator.clipboard?.writeText()`：
 * 成功没有「已复制」，被拒绝也毫无提示，而且 `?.` 在非安全上下文下会静默什么都不做。
 */
function copyText(value: string, what: string): void {
  const clipboard = navigator.clipboard;
  if (!clipboard) {
    announce("当前环境不支持写入剪贴板", { urgent: true });
    return;
  }
  clipboard.writeText(value).then(
    () => announce(`已复制${what}`),
    () => announce(`复制${what}失败`, { urgent: true }),
  );
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.crossOrigin = "anonymous";
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("图片加载失败"));
    image.src = url;
  });
}

function canvasBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("图片编码失败"))),
      "image/png",
    );
  });
}

export function NodeActions({
  nodeId,
  data,
  hidden,
  getVideoElement,
}: {
  nodeId: string;
  data: Record<string, unknown>;
  hidden: boolean;
  getVideoElement?: () => HTMLVideoElement | null;
}) {
  const ctx = useContext(CanvasContext);
  const [open, setOpen] = useState(false);
  const confirmAction = useConfirm();
  const [busy, setBusy] = useState(false);
  const [cropOpen, setCropOpen] = useState(false);
  const [gridOpen, setGridOpen] = useState(false);
  const [frameTime, setFrameTime] = useState<number | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  useMenuKeys(menuRef, open, () => setOpen(false), triggerRef);
  if (!ctx) return null;

  const outputs = Array.isArray(data.outputs)
    ? (data.outputs as { url?: string; kind?: string }[])
    : [];
  const active = outputs[Math.max(0, Math.min(outputs.length - 1, Number(data.activeOutput) || 0))];
  const downloadUrl =
    active?.url ??
    (typeof data.url === "string" ? data.url : undefined) ??
    (typeof data.videoUrl === "string" ? data.videoUrl : undefined) ??
    (typeof data.imageUrl === "string" ? data.imageUrl : undefined);
  const imageUrl =
    (active ? (active.kind === "image" ? active.url : undefined) :
    (typeof data.imageUrl === "string" ? data.imageUrl : undefined) ??
    (data.kind === "image" && typeof data.url === "string" ? data.url : undefined));
  const videoUrl = active ? (active.kind === "video" ? active.url : undefined) :
    (typeof data.videoUrl === "string" ? data.videoUrl : undefined) ??
    (data.kind === "video" && typeof data.url === "string" ? data.url : undefined);
  const locked = Boolean(data.locked);

  useEffect(() => {
    if (!open) return;
    const close = (event: PointerEvent) => {
      if (rootRef.current?.contains(event.target as Node)) return;
      // 点在别的可聚焦元素上时浏览器自己会接管焦点，不该抢；
      // 点在画布空白处则无处可去，焦点会掉到 body，键盘用户下次 Tab
      // 得从文档开头数起。等浏览器处理完焦点再判断，只在真的掉到 body 时补。
      const target = event.target as HTMLElement | null;
      const landsOnControl = target?.closest(
        'a[href], button, input, select, textarea, [tabindex]:not([tabindex="-1"])',
      );
      setOpen(false);
      if (landsOnControl) return;
      window.setTimeout(() => {
        if (document.activeElement === document.body) {
          triggerRef.current?.focus({ preventScroll: true });
        }
      }, 0);
    };
    window.addEventListener("pointerdown", close, true);
    return () => window.removeEventListener("pointerdown", close, true);
  }, [open]);

  const addImageBlob = async (
    blob: Blob,
    fileName: string,
    offsetX: number,
    offsetY: number,
    derivation?: MediaDerivation,
  ) => {
    const asset = await uploadAsset(new File([blob], fileName, { type: "image/png" }));
    const source = ctx.nodes.find((node) => node.id === nodeId);
    ctx.addAssetAt(
      {
        x: (source?.position.x ?? 0) + offsetX,
        y: (source?.position.y ?? 0) + offsetY,
      },
      "image",
      { title: fileName, url: asset.url, fileName: asset.fileName, derivation },
    );
  };

  const cropSquare = async () => {
    if (!imageUrl) return;
    setOpen(false);
    setBusy(true);
    try {
      const image = await loadImage(imageUrl);
      const side = Math.min(image.naturalWidth, image.naturalHeight);
      const sx = (image.naturalWidth - side) / 2;
      const sy = (image.naturalHeight - side) / 2;
      const canvas = document.createElement("canvas");
      canvas.width = side;
      canvas.height = side;
      const context = canvas.getContext("2d");
      if (!context) throw new Error("浏览器不支持 Canvas");
      context.drawImage(image, sx, sy, side, side, 0, 0, side, side);
      const blob = await canvasBlob(canvas);
      await addImageBlob(blob, "crop-square.png", 320, 20);
    } catch (error) {
      window.alert(`裁剪失败：${String(error)}`);
    } finally {
      setBusy(false);
    }
  };

  const enhanceVideo = async () => {
    if (!videoUrl) return;
    setBusy(true);
    try {
      let job = await enhanceVideoSource(videoUrl);
      while (job.status === "running") {
        await new Promise((resolve) => setTimeout(resolve, 1500));
        job = await fetchMediaJob(job.id);
      }
      if (job.status !== "ready" || !job.output) {
        throw new Error(job.error ?? "高清化未完成");
      }
      const source = ctx.nodes.find((node) => node.id === nodeId);
      ctx.addAssetAt(
        { x: (source?.position.x ?? 0) + 320, y: (source?.position.y ?? 0) + 20 },
        "video",
        {
          title: job.output.filename,
          url: job.output.url,
          fileName: job.output.filename,
          derivation: {
            kind: "video-enhance",
            sourceNodeId: nodeId,
            sourceUrl: videoUrl,
          } as MediaDerivation,
        },
      );
    } catch (error) {
      window.alert(`高清化失败：${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setBusy(false);
    }
  };

  const item = (
    label: string,
    icon: ReactNode,
    run: () => void,
    danger = false,
  ) => (
    <button
      key={label}
      type="button"
      role="menuitem"
      // 菜单项不占 Tab 序列：整个菜单只有一个 Tab 停靠点（触发器），
      // 项与项之间走方向键，由 ui/menuKeys.ts 统一处理。
      tabIndex={-1}
      className={`node-actions-item ${danger ? "is-danger" : ""}`}
      onClick={() => {
        setOpen(false);
        run();
      }}
    >
      {icon}
      {label}
    </button>
  );

  return (
    <div
      className="node-actions nodrag"
      ref={rootRef}
      onPointerDown={(event) => event.stopPropagation()}
    >
      <button
        type="button"
        ref={triggerRef}
        className={`node-icon-btn node-actions-trigger ${open ? "is-active" : ""}`}
        title={busy ? "处理中…" : "节点菜单"}
        aria-label="节点菜单"
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={busy}
        onClick={() => setOpen((value) => !value)}
        onKeyDown={(event) => openOnArrow(event, open, menuRef, setOpen)}
      >
        <MoreHorizontal size={14} />
      </button>
      {open && (
        <div className="node-actions-menu" ref={menuRef} role="menu" aria-label="节点菜单">
          <div className="node-actions-group" role="presentation">生成</div>
          {item("创建副本", <Copy size={14} />, () => ctx.duplicateNode(nodeId))}
          {typeof data.prompt === "string" && data.prompt.trim()
            ? item("复制提示词", <Copy size={14} />, () => {
                copyText(String(data.prompt), "提示词");
              })
            : null}
          {item("复制节点 JSON", <FileJson size={14} />, () => {
            const node = ctx.nodes.find((item) => item.id === nodeId);
            copyText(
              JSON.stringify(
                { id: nodeId, type: node?.type, data: node?.data ?? data },
                null,
                2,
              ),
              "节点 JSON",
            );
          })}
          {downloadUrl
            ? item("下载结果", <Download size={14} />, () =>
                window.open(downloadUrl, "_blank"),
              )
            : null}
          {imageUrl
            ? item("裁剪图片", <Crop size={14} />, () => {
                setOpen(false);
                setCropOpen(true);
              })
            : null}
          {imageUrl
            ? item("居中裁成 1:1", <Crop size={14} />, () => void cropSquare())
            : null}
          {imageUrl
            ? item("宫格拆分…", <Grid2X2 size={14} />, () => setGridOpen(true))
            : null}
          {videoUrl ? item("从视频取图…", <Crop size={14} />, () => {
            const player = getVideoElement?.();
            player?.pause();
            setFrameTime(player?.currentTime ?? 0);
          }) : null}
          {videoUrl ? item("2× 高清化（RelayVSR·≤90秒）", <Maximize2 size={14} />, () => void enhanceVideo()) : null}
          {outputs.length
            ? item("用此输出继续生成", <Copy size={14} />, () =>
                ctx.addNodeAfter(
                  nodeId,
                  outputs.some((output) => {
                    const kind = (output as { kind?: string }).kind;
                    return kind === "video";
                  })
                    ? "generation-video-ref"
                    : "generation-edit",
                ),
              )
            : null}
          <div className="node-actions-group" role="presentation">节点</div>
          {item(
            locked ? "解锁节点" : "锁定节点",
            locked ? <Unlock size={14} /> : <Lock size={14} />,
            () => ctx.toggleNodeLock(nodeId),
          )}
          {item(
            hidden ? "显示节点" : "隐藏节点",
            hidden ? <Eye size={14} /> : <EyeOff size={14} />,
            () => ctx.toggleNodeHidden(nodeId),
          )}
          {item("删除节点", <Trash2 size={14} />, () => {
            void (async () => {
              const ok = await confirmAction({
                title: "删除这个节点？",
                body: "删完可以用 Ctrl+Z 撤销。",
                confirmText: "删除",
                danger: true,
              });
              if (ok) ctx.deleteNode(nodeId);
            })();
          }, true)}
        </div>
      )}
      {gridOpen && imageUrl && <GridSplitDialog url={imageUrl} onClose={() => setGridOpen(false)}
        onApply={async (blob, region, rows, columns) => {
          await addImageBlob(blob, `split-${region.row + 1}-${region.column + 1}.png`,
            (region.column + 1) * 300, (region.row + 1) * 240,
            { kind: "grid", sourceNodeId: nodeId, sourceUrl: imageUrl, rows, columns, ...region });
        }} />}
      {frameTime !== null && videoUrl && <VideoFrameDialog url={videoUrl} currentTime={frameTime} onClose={() => setFrameTime(null)}
        onApply={async (blob, time, width, height) => {
          await addImageBlob(blob, `frame-${time.toFixed(3)}s.png`, 320, 20,
            { kind: "video-frame", sourceNodeId: nodeId, sourceUrl: videoUrl, time, width, height });
        }} />}
      {cropOpen && imageUrl && (
        <ImageCropDialog
          url={imageUrl}
          onClose={() => setCropOpen(false)}
          onApply={async (blob) => {
            await addImageBlob(blob, "crop.png", 320, 20);
          }}
        />
      )}
    </div>
  );
}
