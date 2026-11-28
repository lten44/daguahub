export const relayVsrX2 = {
  id: "relayvsr-x2",
  revision: "ba556c9fab83606eb82285b7eb3a9375232744b6",
  model: "relayvsr_x2_lightx2v_int8_convrot.safetensors",
  modelBytes: 5163295248,
  modelSha256: "240e75e0c17cf2845d559b25254a230ff7458f81449d7a8c5e7e3fb8275c7b3c",
  vae: "relayvsr_flash_vae_x2_fp32.safetensors",
  vaeBytes: 127759464,
  vaeSha256: "b5bb0339acb5b52545911ea29a51b4c5b805776a779222b5a14591571f42e21c",
} as const;

export interface VideoEnhancementPlan {
  sourceUrl: string;
  sourceSha256: string;
  width: number;
  height: number;
  fps: number;
  frameCount: number;
  duration: number;
  hasAudio: boolean;
  factor: 2;
  model: typeof relayVsrX2.model;
  vae: typeof relayVsrX2.vae;
  revision: typeof relayVsrX2.revision;
}
