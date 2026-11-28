import type { CanvasNode, GenerationData, GenerationOutput, MediaData, NodeKind, TextData } from "../types";

/**
 * 新节点的默认数据（阶段78 从 App.tsx 抽出）。
 *
 * 这里是"新建一个节点时它凭什么有这些默认值"的唯一答案：标题编号、seed 随机、
 * 以及按上游连线猜 mode / modelId / workflowId（t2i / i2i / t2v / ref2v / t2m）。
 * 猜错的后果是新建节点的模型选错，所以判断顺序不能随便调。
 *
 * 纯函数，没有 React 依赖；`index` 是调用方传来的节点发号，只用于标题文案。
 */

export const INITIAL_DATA: GenerationData = {
  title: "图片生成 1",
  kind: "generation",
  mode: "t2i",
  prompt:
    "A cinematic still of a small paper boat on a rainy city street at night, warm shop lights reflecting on wet asphalt, shallow depth of field, no text.",
  modelId: "qwen21-pro",
  width: 1024,
  height: 576,
  steps: 20,
  seed: 42,
  aspect: "16:9",
  resolution: "1K",
  status: "idle",
};

export function makeNodeData(
  kind: NodeKind,
  index: number,
  source?: CanvasNode,
): Record<string, unknown> {
  if (kind === "image" || kind === "video" || kind === "audio") {
    const data: MediaData = {
      title:
        kind === "image" ? `图片 ${index}` : kind === "video" ? `视频 ${index}` : `音频 ${index}`,
      kind,
    };
    return data as unknown as Record<string, unknown>;
  }
  if (kind === "text") {
    const data: TextData = { title: `文本 ${index}`, text: "" };
    return data as unknown as Record<string, unknown>;
  }

  const sourceData = source?.data as Record<string, unknown> | undefined;
  const sourceKind = sourceData?.kind;
  const sourceOutputs = Array.isArray(sourceData?.outputs)
    ? (sourceData.outputs as GenerationOutput[])
    : [];
  const hasImageReference =
    sourceKind === "image" ||
    (sourceKind === "generation" &&
      (typeof sourceData?.imageUrl === "string" ||
        sourceOutputs.some((output) => output.kind === "image"))) ||
    (source?.type === "media" && sourceKind === "image");
  const hasVideoReference =
    sourceKind === "video" ||
    typeof sourceData?.videoUrl === "string" ||
    sourceOutputs.some((output) => output.kind === "video");
  const hasAudioReference =
    sourceKind === "audio" ||
    sourceOutputs.some((output) => output.kind === "audio");
  const isVideoRef = kind === "generation-video-ref";
  const isVideo = kind === "generation-video" || isVideoRef;
  const isEditNode = kind === "generation-edit";
  const isMusic = kind === "generation-music";
  const sourceWidth = Number(sourceData?.width ?? 0);
  const sourceHeight = Number(sourceData?.height ?? 0);
  const inheritSize =
    !isVideo &&
    hasImageReference &&
    sourceWidth >= 256 &&
    sourceHeight >= 256;
  const width = inheritSize
    ? Math.min(2048, Math.max(256, Math.round(sourceWidth / 16) * 16))
    : isVideo
      ? 864
      : 1024;
  const height = inheritSize
    ? Math.min(2048, Math.max(256, Math.round(sourceHeight / 16) * 16))
    : isVideo
      ? 480
      : 576;
  const base: GenerationData = {
    ...INITIAL_DATA,
    title: isVideoRef
      ? `视频参考 ${index}`
      : isVideo
        ? `视频生成 ${index}`
        : isMusic
          ? `音乐生成 ${index}`
          : isEditNode
            ? `图片编辑 ${index}`
            : `图片生成 ${index}`,
    prompt: "",
    lyrics: "",
    seed: Math.floor(Math.random() * 2 ** 32),
    mode: isVideoRef
      ? "ref2v"
      : isVideo
        ? hasVideoReference || hasAudioReference
          ? "ref2v"
          : hasImageReference
            ? "i2v"
            : "t2v"
        : isMusic
          ? "t2m"
          : isEditNode || hasImageReference
            ? "i2i"
            : "t2i",
    modelId: isVideoRef || (isVideo && (hasVideoReference || hasAudioReference))
      ? "h3-ref2v"
      : isVideo
        ? "h3-t2v"
        : isMusic
          ? "yue2-int8"
          : isEditNode || hasImageReference
            ? "qwen21-edit"
            : "qwen21-pro",
    workflowId: isMusic
      ? "yue2-t2m"
      : isVideoRef || (isVideo && (hasVideoReference || hasAudioReference))
        ? "h3-reference"
        : isVideo
          ? "h3-video"
          : isEditNode || hasImageReference
            ? "qwen-edit"
            : "qwen-standard",
    width,
    height,
    steps: isVideo ? 8 : isMusic ? 32 : 20,
    status: "idle",
    duration: isVideo ? 5 : isMusic ? 120 : undefined,
    maxDuration: isMusic ? 120 : undefined,
    fps: isVideo ? 24 : undefined,
    generateAudio: isVideo ? true : undefined,
    n: 1,
    referenceUrls: [],
    referenceVideos: [],
    referenceAudios: [],
  };
  return base as unknown as Record<string, unknown>;
}
