/** Curated task-paired adapters. Sampling settings travel with the adapter. */
export const h3ProfileIds = ["lightx2v-4", "lightx2v-8", "pika-official-6"] as const;
export type H3ProfileId = typeof h3ProfileIds[number];
export const h3ProfileChoices: { id: H3ProfileId; label: string; hint: string }[] = [
  { id: "lightx2v-4", label: "新版 Turbo · 4 步", hint: "速度优先候选；按首帧或多参考自动匹配 FL/Ref 权重。" },
  { id: "lightx2v-8", label: "新版 Turbo · 8 步", hint: "更多采样步骤；不保证比 4 步更真实，建议同镜对比。" },
  { id: "pika-official-6", label: "Pika · 官方模板 6 步", hint: "使用官方 Comfy 模板的专用采样，不同于旧版六步方案。" },
];
export function resolveH3Profile(id: H3ProfileId | undefined, mode: "fl" | "ref") {
  if (id === undefined) return undefined;
  if (!h3ProfileIds.some(value => value === id)) throw new Error("视频 LoRA 方案无效，请重新选择。");
  const pika = id === "pika-official-6";
  const steps = id === "lightx2v-4" ? 4 : pika ? 6 : 8;
  const file = pika ? `pika_h3_flex_${mode === "fl" ? "fl2va" : "ref2va"}_comfy_bf16.safetensors`
    : `minimax_h3_${mode === "fl" ? "fl2v" : "ref2v"}_turbo_${steps}step_v${mode === "fl" && steps === 4 ? "1.3" : mode === "ref" && steps === 4 ? "1.0" : "1.1"}_768p_comfyui_bf16.safetensors`;
  return { id, lora: `H3\\${file}`, steps, shiftVideo: !pika && mode === "fl" ? 6 : 12,
    shiftAudio: 3, sampler: pika ? "lcm" : "euler", scheduler: "simple",
    manualSigmas: pika ? "1, 0.972972973, 0.923076923, 0.8, 0.571428571, 0.333333333, 0" : undefined };
}
