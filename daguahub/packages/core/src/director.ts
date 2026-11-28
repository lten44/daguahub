import type { GenerateImageRequest, JobOutput } from "./index.js";

export interface CastMember { id: string; name: string; description: string; images: string[]; voice?: string }
export interface DirectorScene { id: string; name: string; description: string; images: string[] }
export interface ReferenceTarget { kind: "cast" | "scene"; id: string }
export interface AudioCue {
  id: string; kind: "dialogue" | "sfx" | "ambience" | "music";
  shot: number; offset: number; duration?: number; gain: number;
  text?: string; speaker?: string; url?: string; rate?: number; autoSequence?: boolean;
}
export interface DirectorConfig {
  width: number; height: number; fps: number; seed: number;
  imageWorkflow: typeof import("./directorImagePrompt.js").directorReferenceWorkflowIds[number];
  imageEditModel?: "qwen21-edit" | "moss-edit";
  videoWorkflow: "h3-pika" | "h3-video";
  h3Profile?: import("./h3Profiles.js").H3ProfileId;
  /** 本机 H3 基础 UNET 文件名（相对 diffusion_models）。省略时沿用当前默认 w4a8。 */
  h3Checkpoint?: string;
  style: string; cast: CastMember[]; sceneImages: string[];
  scenes?: DirectorScene[];
  continuity: "none" | "references" | "motion";
  /** "silent" (default): clips stay silent, TTS/music mixed at export. "native": H3 renders its own
   *  audio (dialogue/ambience/score) per clip and export uses each clip's own track. */
  audioMode?: "silent" | "native";
  musicPrompt: string; cues: AudioCue[];
}
export type RunStatus = "running" | "paused" | "blocked" | "canceling" | "canceled" | "ready";
export interface DirectorStep {
  id: string; shot: number; kind: "image" | "video" | "music";
  status: "pending" | "submitting" | "waiting" | "succeeded";
  request?: GenerateImageRequest; hash?: string; jobId?: string; output?: JobOutput;
  attempts?: { stepId: string; jobId: string; status: string; error?: string; request?: GenerateImageRequest }[];
  reference?: { kind: "cast" | "scene"; id: string; name: string; description: string };
}
export interface DirectorShot {
  summary?: string;
  index: number; duration: number; action?: string; promptImage?: string; promptVideo?: string;
  dialogue?: string; continuity?: string; characters?: string[]; refs?: string[];
  sceneId?: string;
  useSceneReference?: boolean;
  staging?: string;
  promptNeedsSync?: boolean;
}
export interface DirectorRun {
  id: string; projectId: string; projectVersion: number; title: string; createdAt: number; updatedAt: number;
  status: RunStatus; error?: string; config: DirectorConfig; shots: DirectorShot[]; steps: DirectorStep[];
  reviewed: number[];
  cancelRequested?: boolean;
  purpose?: "references" | "images" | "film";
  imagePromptRevision?: number;
  finishedAt?: number;
}
export interface PreparedTrack {
  id: string; kind: AudioCue["kind"]; shot: number; start: number; duration: number; gain: number; url: string;
  text?: string; speaker?: string; voice?: string;
}
export interface DirectorMediaJob {
  id: string; runId: string; kind: "audio" | "export" | "enhance"; status: "running" | "ready" | "failed" | "canceled";
  createdAt: number; error?: string; tracks?: PreparedTrack[]; output?: JobOutput;
  finishedAt?: number;
  reviewed?: boolean;
  cancelRequested?: boolean;
  enhancement?: FilmEnhancementState;
}

export interface FilmEnhancementChunk {
  start: number; end: number; inputStart: number; inputEnd: number;
  requestId: string; phase: "pending" | "submitting" | "waiting" | "ready";
  inputUrl?: string; jobId?: string; output?: JobOutput;
  attempts?: { requestId: string; jobId: string; status: string }[];
}
export interface FilmEnhancementState {
  sourceId: string; sourceUrl: string; sourceSha256: string;
  width: number; height: number; fps: number; frameCount: number; duration: number; hasAudio: boolean;
  chunks: FilmEnhancementChunk[];
}
