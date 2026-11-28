import {
  useCallback,
  type Dispatch,
  type DragEvent,
  type MutableRefObject,
  type SetStateAction,
} from "react";
import type { CanvasNode, GenerationData } from "../types";
import { findFreePosition } from "../nodePlacement";
import { uploadAsset } from "../api";

/**
 * 素材进画布：上传、拖拽、以及"给生成节点挂参考素材"（阶段78 从 App.tsx 抽出）。
 *
 * 三个入口：
 * - `handleUpload` 文件选择框 → 视口中心放一个素材节点；
 * - `addFilesAt` 批量放置（拖拽走它）：有 targetId 就优先当参考素材挂到生成节点，
 *   挂不上才落成独立节点，并按 3 列网格错位摆放；
 * - `handleDrop` 把拖拽事件翻译成 `addFilesAt`，顺路用 elementFromPoint 找落点节点。
 *
 * `addReferenceAssetToNode` 是这里的核心规则：音频节点（t2m/cover）只能吃音频参考；
 * 图片参考会把 t2i→i2i（moss 模型换 moss-edit 且步数 30）、t2v→i2v；视频/音频参考一律切 ref2v。
 * 这些映射直接决定下游能不能跑，改动前先对齐后端 modelId。
 */

export interface UseCanvasAssetsOptions {
  nodes: CanvasNode[];
  updateNodeData: (id: string, patch: Record<string, unknown>) => void;
  addAssetAt: (
    position: { x: number; y: number },
    kind: "image" | "video" | "audio",
    data: { title: string; url: string; fileName: string },
    extra?: CanvasNode[],
  ) => string;
  screenToFlowPosition: (position: { x: number; y: number }) => { x: number; y: number };
  uploadRef: MutableRefObject<HTMLInputElement | null>;
  dragDepth: MutableRefObject<number>;
  setDropActive: Dispatch<SetStateAction<boolean>>;
  setToast: (message: string) => void;
}

export function useCanvasAssets(options: UseCanvasAssetsOptions) {
  const {
    nodes,
    updateNodeData,
    addAssetAt,
    screenToFlowPosition,
    uploadRef,
    dragDepth,
    setDropActive,
    setToast,
  } = options;

  const addReferenceAssetToNode = useCallback(
    (targetId: string, asset: { kind: "image" | "video" | "audio"; url: string }) => {
      const target = nodes.find((node) => node.id === targetId);
      if (!target || target.type !== "generation") return false;
      const data = target.data as unknown as GenerationData;
      if (data.mode === "t2m" || data.mode === "cover") {
        if (asset.kind !== "audio") return false;
        updateNodeData(targetId, {
          mode: "cover",
          modelId: "yue2-int8",
          referenceAudios: [...(data.referenceAudios ?? []), asset.url].slice(0, 3),
        });
        return true;
      }
      if (asset.kind === "image") {
        const next = [...(data.referenceUrls ?? []), asset.url].slice(0, 9);
        const mode = data.mode ?? "t2i";
        const moss = String(data.modelId ?? "").startsWith("moss-");
        updateNodeData(targetId, {
          referenceUrls: next,
          mode: mode === "t2i" ? "i2i" : mode === "t2v" ? "i2v" : mode,
          modelId:
            mode === "t2i"
              ? moss
                ? "moss-edit"
                : "qwen21-edit"
              : mode === "t2v"
                ? "h3-t2v"
                : data.modelId,
          ...(mode === "t2i" && moss ? { steps: 30 } : {}),
        });
      } else if (asset.kind === "video") {
        updateNodeData(targetId, {
          mode: "ref2v",
          modelId: "h3-ref2v",
          referenceVideos: [...(data.referenceVideos ?? []), asset.url].slice(0, 3),
        });
      } else {
        updateNodeData(targetId, {
          mode: "ref2v",
          modelId: "h3-ref2v",
          referenceAudios: [...(data.referenceAudios ?? []), asset.url].slice(0, 3),
        });
      }
      return true;
    },
    [nodes, updateNodeData],
  );

  const handleUpload = useCallback(
    async (file: File | undefined) => {
      if (!file) return;
      try {
        const asset = await uploadAsset(file);
        const kind =
          asset.kind === "video" ? "video" : asset.kind === "audio" ? "audio" : "image";
        const position = screenToFlowPosition({
          x: window.innerWidth / 2,
          y: window.innerHeight / 2,
        });
        addAssetAt(
          { x: position.x - 240, y: position.y - 145 },
          kind,
          { title: asset.fileName, url: asset.url, fileName: asset.fileName },
        );
        setToast("素材已加入画布");
      } catch (error) {
        setToast(`上传失败：${String(error)}`);
      } finally {
        if (uploadRef.current) uploadRef.current.value = "";
      }
    },
    [addAssetAt, screenToFlowPosition, setToast, uploadRef],
  );

  const addFilesAt = useCallback(
    async (files: File[], point: { x: number; y: number }, targetId?: string) => {
      if (!files.length) return;
      const position = screenToFlowPosition(point);
      const placed: CanvasNode[] = [];
      let referenced = 0;
      for (let index = 0; index < files.length; index += 1) {
        const file = files[index];
        try {
          const asset = await uploadAsset(file);
          const kind =
            asset.kind === "video"
              ? "video"
              : asset.kind === "audio"
                ? "audio"
                : "image";
          if (
            targetId &&
            addReferenceAssetToNode(targetId, { kind, url: asset.url })
          ) {
            referenced += 1;
            continue;
          }
          const preferred = {
            x: position.x - 240 + (index % 3) * 504,
            y: position.y - 145 + Math.floor(index / 3) * 314,
          };
          const safe = findFreePosition(preferred, "media", [...nodes, ...placed]);
          addAssetAt(
            safe,
            kind,
            {
              title: asset.fileName,
              url: asset.url,
              fileName: asset.fileName,
            },
            placed,
          );
          placed.push({
            id: `pending-${index}`,
            type: "media",
            position: safe,
            data: {},
          } as CanvasNode);
        } catch (error) {
          setToast(`上传失败：${String(error)}`);
        }
      }
      if (referenced > 0) {
        setToast(`已加入 ${referenced} 个参考素材`);
      } else if (files.length > 1) {
        setToast(`已加入 ${files.length} 个素材`);
      }
    },
    [addAssetAt, addReferenceAssetToNode, nodes, screenToFlowPosition, setToast],
  );

  const handleDrop = useCallback(
    (event: DragEvent) => {
      event.preventDefault();
      dragDepth.current = 0;
      setDropActive(false);
      const files = Array.from(event.dataTransfer.files ?? []);
      if (!files.length) return;
      const nodeElement = document
        .elementFromPoint(event.clientX, event.clientY)
        ?.closest(".react-flow__node") as HTMLElement | null;
      const targetId = nodeElement?.getAttribute("data-id") ?? undefined;
      void addFilesAt(files, { x: event.clientX, y: event.clientY }, targetId);
    },
    [addFilesAt, dragDepth, setDropActive],
  );

  return { addReferenceAssetToNode, handleUpload, addFilesAt, handleDrop };
}
