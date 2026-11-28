import type { Storyboard, VisionShotResult } from "./api";

/** Match only requested shots; preserve edits made while analysis was running. */
export function mergeVisionShots(
  current: Storyboard,
  requested: Storyboard,
  selected: ReadonlySet<number>,
  results: VisionShotResult[],
): Storyboard {
  if (current.id !== requested.id) return current;
  const originals = new Map(requested.shots.map((shot) => [shot.index, shot]));
  const byIndex = new Map(results.map((result) => [result.index, result]));
  return {
    ...current,
    shots: current.shots.map((shot) => {
      if (!selected.has(shot.index) || originals.get(shot.index) !== shot) return shot;
      const result = byIndex.get(shot.index);
      if (!result) return shot;
      return {
        ...shot,
        action: result.description || shot.action,
        shotSize: result.shot_size || shot.shotSize,
        camera: [result.camera_angle, result.camera_move].filter(Boolean).join(" · ") || shot.camera,
        promptImage: result.image_prompt || shot.promptImage,
        promptVideo: result.video_prompt || shot.promptVideo,
        confidence: result.confidence,
      };
    }),
  };
}
