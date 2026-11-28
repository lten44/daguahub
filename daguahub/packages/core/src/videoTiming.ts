export interface H3VideoTiming {
  requestedDuration: number;
  nativeFps: 24;
  generatedFrames: number;
  generatedDuration: number;
  fps: number;
  outputFrames: number;
  outputDuration: number;
}

/** H3 samples joint video/audio at 24fps on a 17k+5 frame grid.
 * Delivery fps is applied by resampling, never by changing playback speed.
 */
export function resolveH3VideoTiming(duration = 5, fps = 24): H3VideoTiming {
  if (typeof duration !== "number" || !Number.isFinite(duration) || duration <= 0 ||
      typeof fps !== "number" || !Number.isFinite(fps) || fps <= 0) {
    throw new Error("视频时长和帧率必须是有效的正数。");
  }
  const requestedDuration = Math.max(1, Math.min(15, duration));
  const deliveryFps = Math.max(8, Math.min(60, Math.round(fps)));
  const outputFrames = Math.round(requestedDuration * deliveryFps);
  const outputDuration = outputFrames / deliveryFps;
  const neededFrames = Math.max(5, Math.ceil(outputDuration * 24));
  const generatedFrames = 5 + Math.max(0, Math.ceil((neededFrames - 5) / 17)) * 17;
  return { requestedDuration, nativeFps: 24, generatedFrames,
    generatedDuration: generatedFrames / 24, fps: deliveryFps, outputFrames, outputDuration };
}
