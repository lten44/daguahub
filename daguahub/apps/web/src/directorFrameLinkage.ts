import type { Storyboard, StoryboardShot, VisionShotResult } from "./api";
import { mergeVisionShots } from "./storyboardMerge";

interface FrameLinkageServices {
  analyze: (shots: StoryboardShot[], id?: string) => Promise<{ shots: VisionShotResult[] }>;
  sync: (board: Storyboard, indices: number[]) => Promise<Storyboard>;
  importFrame: (url: string, index: number) => Promise<{ url: string }>;
}

/** Build a preview only; the caller must check the current draft before applying it. */
export async function prepareFrameLinkage(board: Storyboard, indices: number[], services: FrameLinkageServices): Promise<Storyboard> {
  const selected = new Set(indices);
  const inputs = board.shots.filter(shot => selected.has(shot.index));
  if (!inputs.length || inputs.length !== selected.size || inputs.some(shot => !shot.frameUrl?.startsWith("/api/storyboard/"))) {
    throw new Error("所选镜头中有缺少原片帧的镜头，请先补齐参考或取消勾选。");
  }
  const response = await services.analyze(inputs, board.id);
  if (response.shots.length !== inputs.length || new Set(response.shots.map(shot => shot.index)).size !== inputs.length ||
    inputs.some(shot => !response.shots.some(result => result.index === shot.index && result.description?.trim() && result.image_prompt?.trim() && result.video_prompt?.trim()))) {
    throw new Error("原片分析缺少镜头或提示，未应用修改，请重试。");
  }
  const analyzed = mergeVisionShots(board, board, selected, response.shots);
  const grounded = { ...analyzed, shots: analyzed.shots.map(shot => selected.has(shot.index)
    ? { ...shot, summary: shot.action, staging: shot.action, promptNeedsSync: true } : shot) };
  const synced = await services.sync(grounded, inputs.map(shot => shot.index));
  if (inputs.some(shot => !synced.shots.some(result => result.index === shot.index && result.promptImage?.trim() && result.promptVideo?.trim() && result.staging?.trim() && !result.promptNeedsSync))) {
    throw new Error("联动整理未完成，未应用修改，请重试。");
  }
  const imported = new Map<number, string>();
  for (const shot of inputs) {
    // The frame source was validated before any service call.
    const asset = await services.importFrame(shot.frameUrl ?? "", shot.index);
    if (!asset.url) throw new Error("原片参考导入未完成，未应用修改，请重试。");
    imported.set(shot.index, asset.url);
  }
  return { ...board, shots: grounded.shots.map(shot => {
    const reference = imported.get(shot.index);
    if (!reference) return shot;
    const result = synced.shots.find(item => item.index === shot.index);
    return { ...shot, promptImage: result?.promptImage, promptVideo: result?.promptVideo, staging: result?.staging,
      promptNeedsSync: false, refs: [reference], useSceneReference: false };
  }) };
}
