import type { Storyboard, StoryboardShot } from "./api";
import type { GenerationData } from "./types";
import { defaultDirector } from "./directorApi";
import { directorStylePresets, resolveH3Profile } from "@daguahub/core";

/** Editable canvas draft. Automatic cross-shot scheduling and audio stay in the director. */
export function storyboardCanvasPlan(shot: StoryboardShot, board: Storyboard): { image: Partial<GenerationData>; video: Partial<GenerationData> } {
  const config = board.director ?? { ...defaultDirector, width: board.format?.width ?? 480, height: board.format?.height ?? 864 };
  const cast = config.cast.filter(member => (shot.characters === undefined || shot.characters.includes(member.id)) && member.id !== "narrator" && member.name !== "旁白");
  const scene = config.scenes?.find(item => item.id === shot.sceneId);
  const refs = [...new Set([...cast.flatMap(member => member.images), ...(shot.useSceneReference === false ? [] : [...(scene?.images ?? []), ...config.sceneImages]), ...(shot.refs ?? [])])];
  if (refs.length > 3) throw new Error(`镜 ${shot.index} 图片参考超过 3 张，请先精简参考。`);
  const invariants = [`全片唯一画风：${config.style.trim() || directorStylePresets[0].prompt}`, ...cast.map(member => `${member.name}: ${member.description}`), scene?.description, shot.continuity].filter(Boolean).join("\n");
  const mapping = refs.map((url, index) => {
    const names = cast.filter(member => member.images.includes(url)).map(member => member.name);
    return `<Picture ${index + 1}>：${names.length ? `角色“${names.join("、")}”身份与服装参考` : shot.refs?.includes(url) ? "动作与构图参考，人物身份与服装仍以角色照片为准" : "场景空间与光线参考"}。`;
  }).join("\n");
  const common = { width: config.width, height: config.height, seed: config.seed + shot.index, productionMode: "storyboard" as const };
  return {
    image: { ...common, prompt: `${invariants}\n${mapping}\n当前镜头：${shot.promptImage || shot.action || ""}\n按镜头重新构图，不继承参考站姿、白底或拼贴边框。`, mode: refs.length ? "i2i" : "t2i",
      modelId: refs.length ? "qwen21-edit" : config.imageWorkflow === "qwen-turbo" ? "qwen21-fast" : "qwen21-pro",
      workflowId: refs.length ? "qwen-edit" : config.imageWorkflow, steps: refs.length ? 20 : config.imageWorkflow === "qwen-turbo" ? 8 : 20, referenceUrls: refs },
    video: { ...common, prompt: `${shot.promptVideo || shot.action || ""}\n${invariants}`, mode: "i2v", modelId: "h3-t2v",
      workflowId: config.videoWorkflow, h3Profile: config.h3Profile, steps: resolveH3Profile(config.h3Profile, "fl")?.steps ?? (config.videoWorkflow === "h3-pika" ? 6 : 8),
      duration: Math.max(1, Math.min(15, shot.duration)), fps: config.fps, generateAudio: false },
  };
}
