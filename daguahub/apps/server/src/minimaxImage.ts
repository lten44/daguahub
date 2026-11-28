import { stat } from "node:fs/promises";
import path from "node:path";
import { miniMaxImage } from "@daguahub/core";

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}
function listsFile(info: Record<string, unknown>, loader: string, input: string, file: string) {
  const required = record(record(record(info[loader])?.input)?.required);
  const definition = required?.[input];
  return Array.isArray(definition) && Array.isArray(definition[0]) && definition[0].includes(file);
}

export async function assertMiniMaxImageReady(root: string, info: Record<string, unknown>) {
  const files: [string, string, number][] = [
    ["diffusion_models", miniMaxImage.model, 12549794530],
    ["vae", miniMaxImage.vae, 1168505312],
    ["text_encoders", miniMaxImage.clip, 15687142551],
  ];
  for (const [folder, file, bytes] of files) {
    const measured = await stat(path.join(root, folder, file));
    if (!measured.isFile() || measured.size !== bytes) throw new Error(`MiniMax配套文件不完整：${file}`);
  }
  if (!info.MiniMaxH3ImageConditioning ||
    !listsFile(info, "UNETLoader", "unet_name", miniMaxImage.model) ||
    !listsFile(info, "CLIPLoader", "clip_name", miniMaxImage.clip) ||
    !listsFile(info, "VAELoader", "vae_name", miniMaxImage.vae))
    throw new Error("MiniMax正式图像节点或配套模型未被当前ComfyUI识别。");
}
