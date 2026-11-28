import { useContext, useRef, useState } from "react";
import { Handle, Position, type NodeProps } from "@xyflow/react";
import {
  AudioLines,
  Copy,
  Download,
  Image as ImageIcon,
  ImageOff,
  Loader2,
  Maximize2,
  Trash2,
  Upload,
  Video,
} from "lucide-react";
import { uploadAsset } from "./api";
import { CanvasContext } from "./CanvasContext";
import { NodeActions } from "./NodeActions";
import { NodePlus } from "./NodePlus";
import { NodeTitle } from "./NodeTitle";
import type { CanvasNode, GenerationOutput, MediaData } from "./types";

const META = {
  image: { icon: ImageIcon, accept: "image/*", label: "图片" },
  video: { icon: Video, accept: "video/*", label: "视频" },
  audio: { icon: AudioLines, accept: "audio/*", label: "音频" },
} as const;

export function MediaNode({ id, data: rawData }: NodeProps<CanvasNode>) {
  const data = rawData as unknown as MediaData;
  const ctx = useContext(CanvasContext);
  const previewVideo = useRef<HTMLVideoElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // 记的是「哪个 url 加载失败了」而不是布尔值 —— 换一张图之后要自动恢复，
  // 用布尔值还得再写一个 effect 去清。
  const [brokenUrl, setBrokenUrl] = useState<string | null>(null);
  if (!ctx) return null;

  const kind = data.kind === "video" || data.kind === "audio" ? data.kind : "image";
  const meta = META[kind];
  const Icon = meta.icon;
  const broken = Boolean(data.url) && brokenUrl === data.url;

  const preview = () => {
    if (!data.url) return;
    const output: GenerationOutput = {
      url: data.url,
      kind,
      filename: data.fileName ?? data.title,
      width: data.width,
      height: data.height,
    };
    ctx.openLightbox([output], 0);
  };

  const handleFile = async (file: File | undefined) => {
    if (!file) return;
    setUploading(true);
    setError(null);
    try {
      const asset = await uploadAsset(file);
      ctx.updateNodeData(id, {
        url: asset.url,
        fileName: asset.fileName,
        kind: asset.kind,
      });
    } catch (uploadError) {
      setError(String(uploadError));
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="node-shell">
      <div className="node-titlebar">
        <span className="node-type-icon">
          <Icon size={14} />
        </span>
        <NodeTitle
          value={data.title}
          onChange={(title) => ctx.updateNodeData(id, { title })}
        />
        <span className="node-status">{meta.label}</span>
        <NodeActions
          getVideoElement={() => previewVideo.current}
          nodeId={id}
          data={data as unknown as Record<string, unknown>}
          hidden={Boolean(ctx.nodes.find((item) => item.id === id)?.hidden)}
        />
        {data.url && (
          <a
            className="nodrag node-title-action"
            href={data.url}
            download
            title="下载"
          >
            <Download size={12} />
          </a>
        )}
      </div>

      <div className={`node-card ${data.locked ? "is-locked" : ""}`}>
        <Handle type="target" position={Position.Left} className="daguahub-handle" />
        <Handle type="source" position={Position.Right} className="daguahub-handle" />
        <NodePlus nodeId={id} side="left" />
        <NodePlus nodeId={id} side="right" />

        <div className="node-media">
          {data.url ? (
            broken && kind !== "audio" ? (
              <div className="node-broken" title={data.url}>
                <ImageOff size={24} />
                <span>{kind === "video" ? "视频加载失败" : "图片加载失败"}</span>
              </div>
            ) : kind === "image" ? (
              <button
                type="button"
                className="block h-full w-full cursor-grab active:cursor-grabbing"
                onDoubleClick={preview}
                title="双击放大预览"
              >
                <img
                  src={data.url}
                  alt={data.fileName ?? data.title}
                  draggable={false}
                  onDragStart={(event) => event.preventDefault()}
                  className="h-full w-full object-contain"
                  onError={() => setBrokenUrl(data.url ?? null)}
                  onLoad={(event) => {
                    const width = event.currentTarget.naturalWidth;
                    const height = event.currentTarget.naturalHeight;
                    if (data.width !== width || data.height !== height) {
                      ctx.updateNodeData(id, { width, height });
                    }
                  }}
                />
              </button>
            ) : kind === "video" ? (
              <video
                ref={previewVideo}
                src={data.url}
                controls
                preload="metadata"
                className="nodrag h-full w-full bg-black object-contain"
                onError={() => setBrokenUrl(data.url ?? null)}
              />
            ) : (
              <div className="flex h-full flex-col items-center justify-center gap-3">
                <AudioLines size={32} className="text-zinc-500" />
                <audio className="nodrag w-[88%]" src={data.url} controls preload="none" />
              </div>
            )
          ) : (
            <button
              type="button"
              className="nodrag flex h-full w-full flex-col items-center justify-center gap-2 text-zinc-500 transition hover:bg-white/[0.03] hover:text-zinc-300"
              onClick={() => inputRef.current?.click()}
              disabled={uploading}
            >
              {uploading ? <Loader2 size={28} className="animate-spin" aria-hidden="true" /> : <Upload size={28} aria-hidden="true" />}
              <span className="text-[0.75rem]">
                {uploading ? "上传中…" : `上传${meta.label}`}
              </span>
              <span className="text-[0.625rem] text-zinc-600">
                {kind === "image" ? "PNG / JPG / WebP" : kind === "video" ? "MP4 / WebM" : "MP3 / WAV"}
              </span>
            </button>
          )}
          <div className="node-hover-actions">
            {data.url && (
              <>
                <button type="button" className="nodrag node-icon-btn" onClick={preview} title="放大" aria-label="放大预览">
                  <Maximize2 size={14} />
                </button>
                <button
                  type="button"
                  className="nodrag node-icon-btn"
                  onClick={() => inputRef.current?.click()}
                  title="替换"
                >
                  <Upload size={14} />
                </button>
              </>
            )}
            <button
              type="button"
              className="nodrag node-icon-btn"
              title="创建副本"
              onClick={() => ctx.duplicateNode(id)}
            >
              <Copy size={14} />
            </button>
            <button
              type="button"
              className="nodrag node-icon-btn node-icon-danger"
              title="删除节点"
              onClick={() => ctx.deleteNode(id)}
            >
              <Trash2 size={14} />
            </button>
          </div>
        </div>

        <input
          ref={inputRef}
          className="hidden"
          type="file"
          accept={meta.accept}
          onChange={(event) => void handleFile(event.target.files?.[0])}
        />

        <div className="node-footer">
          <span className="truncate">{data.fileName ?? "未上传"}</span>
          <span>{meta.label}</span>
        </div>
        {error && (
          <div className="node-error absolute bottom-9 left-2 right-2">
            {error}
          </div>
        )}
      </div>
    </div>
  );
}
