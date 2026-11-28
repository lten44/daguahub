import type { GenerateImageRequest } from "./index.js";

const CLEAN_FRAME = "Deliver one clean full-frame scene. No subtitles, captions, speech bubbles, letters, garbled text, watermark or UI overlays. Dialogue belongs to the separate audio track and must never be drawn in the image.";
const SILENT_FOOTAGE = "Silent footage only: no spoken words, narration, singing, music or generated audio. Dialogue, sound effects, ambience and score will be added as separate, timed tracks.";

/** Prompt constraints reduce text artifacts; visual acceptance is still required. */
export function applyStoryboardPolicy(request: GenerateImageRequest): GenerateImageRequest {
  if (request.productionMode !== "storyboard") return request;
  if (request.mode === "t2m" || request.mode === "cover") return request;
  const video = request.mode === "t2v" || request.mode === "i2v" || request.mode === "ref2v";
  // Opt-in native H3 audio: keep the model's own audio track. Still forbid on-screen text,
  // but do not force silent footage or strip the audio track.
  const nativeAudio = video && request.nativeAudio === true;
  const additions = [CLEAN_FRAME, ...(video && !nativeAudio ? [SILENT_FOOTAGE] : [])]
    .filter(line => !request.prompt.includes(line));
  const body = request.prompt.trim();
  // Put visual delivery instructions in the visual field, leaving both audio fields N/A.
  const boundary = video && /^(?:integrated_multimodal_description|detailed_description):/m.test(body)
    ? body.search(/^overall_soundscape:/m) : -1;
  const prompt = boundary >= 0 && additions.length
    ? `${body.slice(0, boundary).trimEnd()}\n\n${additions.join("\n\n")}\n\n${body.slice(boundary)}`
    : [body, ...additions].join("\n\n");
  return {
    ...request,
    prompt,
    ...(video && !nativeAudio ? { generateAudio: false } : {}),
  };
}
