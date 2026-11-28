import type { Node } from "@xyflow/react";

export type NodeStatus = "idle" | "queued" | "running" | "succeeded" | "failed";

export type GenerationMode = "t2i" | "i2i" | "t2v" | "i2v" | "ref2v" | "t2m" | "cover";

export type NodeKind =
  | "generation-image"
  | "generation-edit"
  | "generation-video"
  | "generation-video-ref"
  | "generation-music"
  | "image"
  | "video"
  | "audio"
  | "text";

export interface GenerationOutput {
  url: string;
  kind: "image" | "video" | "audio";
  filename?: string;
  width?: number;
  height?: number;
  duration?: number;
  fps?: number;
  frameCount?: number;
}

export interface GenerationData {
  productionMode?: "storyboard";
  title: string;
  kind: "generation";
  mode: GenerationMode;
  prompt: string;
  modelId: string;
  workflowId?: string;
  h3Profile?: import("@daguahub/core").H3ProfileId;
  width: number;
  height: number;
  steps: number;
  seed: number;
  aspect: string;
  resolution: "1K" | "2K" | "4K";
  status: NodeStatus;
  imageUrl?: string;
  videoUrl?: string;
  outputs?: GenerationOutput[];
  history?: GenerationOutput[];
  activeOutput?: number;
  referenceUrls?: string[];
  referenceVideos?: string[];
  referenceAudios?: string[];
  maskImageUrl?: string;
  duration?: number;
  fps?: number;
  generateAudio?: boolean;
  negativePrompt?: string;
  h3Nsfw?: boolean;
  h3Unet?: string;
  /** 生成前用扩写规则自动扩写提示词（本地/云端 AI），默认关闭。 */
  expandPrompt?: boolean;
  /** 扩写规则 id（来自 /api/rewrite/rules）；省略时按类型取默认规则。 */
  expandRule?: string;
  n?: number;
  lyrics?: string;
  musicStyle?: string;
  cot?: "full" | "melody" | "off";
  maxDuration?: number;
  loras?: { name: string; strength: number; stage: "model" | "clip" }[];
  error?: string;
  jobId?: string;
  elapsed?: number;
  [key: string]: unknown;
}

export interface MediaData {
  derivation?: MediaDerivation;
  title: string;
  kind: "image" | "video" | "audio";
  url?: string;
  fileName?: string;
  width?: number;
  height?: number;
  [key: string]: unknown;
}

export interface MediaDerivation {
  sourceNodeId: string; sourceUrl: string; kind: "grid" | "video-frame" | "video-enhance";
  time?: number; width?: number; height?: number;
  rows?: number; columns?: number; row?: number; column?: number;
  x?: number; y?: number;
}

export interface TextData {
  title: string;
  text: string;
  [key: string]: unknown;
}

export interface GroupData {
  title: string;
  kind: "group";
  childCount?: number;
  [key: string]: unknown;
}

export type AnyData = GenerationData | MediaData | TextData | GroupData;

/**
 * React Flow's data bag is intentionally broad here: the canvas hosts
 * generation, media and text nodes. Individual node components narrow it.
 */
export type CanvasNode = Node<Record<string, unknown>, string>;
