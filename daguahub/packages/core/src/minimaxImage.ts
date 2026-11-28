import type { GenerateImageRequest } from "./index.js";

/** Locally verified subset; multi-reference and 4K editing are not enabled. */
export const miniMaxImage = {
  id: "minimax-h3-image",
  model: "minimax_h3_image_pruned_w4a8.safetensors",
  clip: "qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors",
  vae: "minimax_h3_image_vae_fp16.safetensors",
} as const;

export function miniMaxImageIssue(req: GenerateImageRequest): string | undefined {
  const edit = req.mode === "i2i";
  if (req.mode && req.mode !== "t2i" && !edit) return "MiniMax图像仅支持文生图和单图编辑。";
  const width = req.width ?? (edit ? 2048 : 1024);
  const height = req.height ?? (edit ? 2048 : 1024);
  if (width !== height || (edit ? width !== 2048 : ![1024, 2048, 4096].includes(width)))
    return edit ? "MiniMax单图编辑目前仅开放已实测的2048×2048；1024编辑画质尚未通过。" : "MiniMax文生图目前仅开放已实测的1024×1024、2048×2048和4096×4096。";
  if ((req.steps ?? 6) !== 6 || (req.n ?? 1) !== 1)
    return "MiniMax图像使用已实测的6步，每次生成1张。";
  if (req.maskImageUrl || req.loras?.length || req.turbo || req.negativePrompt?.trim())
    return "MiniMax图像暂不支持遮罩、附加LoRA、Turbo或负向提示词，请移除后重试。";
  if (req.referenceVideoUrls?.length || req.referenceAudioUrls?.length)
    return "MiniMax图像不使用视频或声音参考。";
  if (req.referenceImageUrls !== undefined && (!Array.isArray(req.referenceImageUrls) ||
      !req.referenceImageUrls.every(url => typeof url === "string" && url.trim())))
    return "请选择有效的本机参考图片。";
  const images = new Set([...(req.referenceImageUrls ?? []), ...(req.referenceImageUrl ? [req.referenceImageUrl] : [])]);
  if (images.size !== (edit ? 1 : 0)) return edit ? "MiniMax编辑目前需要且仅使用1张参考图。" : "文生图不使用参考图，请切换单图编辑。";
  for (const match of req.prompt.matchAll(/@图片\s*(\d+)|<Picture\s+(\d+)>/g)) {
    if (!edit || Number(match[1] ?? match[2]) !== 1) return "提示词图片编号与实际单张参考不符，请使用@图片1。";
  }
}
