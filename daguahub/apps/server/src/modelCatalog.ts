/**
 * 模型与资源清单。
 *
 * 用途：
 * 1. `/api/resources` 用它检查本地文件是否存在、大小是否对得上；
 * 2. 资源中心与 `MODELS.md` 用它展示「这个文件该放哪、多大、去哪下载」。
 *
 * 约束：
 * - `relativePath` 相对于模型根目录（默认 `<仓库>/models/ComfyUI`），必须与 ComfyUI 的目录层级一致，
 *   网盘分包也不能改层级，否则工作流找不到文件。
 * - `size` 是本地实测字节数；填了就会参与校验，不填只检查存在。
 * - `downloads` 给的是人能点开的来源页，不承诺直链长期有效：
 *   能确认仓库的写仓库地址，不能确认的写搜索地址，用户点进去一定能找到。
 */

import type { ResourceKind, ResourceDownload, ResourceItem, ResourceGroup } from "@daguahub/core";
export type { ResourceKind };

export type { ResourceDownload };

export type { ResourceItem };

export type { ResourceGroup };

const HF_H3 = "https://huggingface.co/Comfy-Org/MiniMax-H3/tree/main";
const MS_H3 = "https://www.modelscope.cn/models/Comfy-Org/minimax-H3/files";
const HF_PIKA = "https://huggingface.co/Pika-Labs/Pika-H3-Flex/tree/main/comfy/loras";
const MS_SEARCH = (q: string) => `https://www.modelscope.cn/models?name=${encodeURIComponent(q)}`;
const HF_SEARCH = (q: string) => `https://huggingface.co/models?search=${encodeURIComponent(q)}`;

export const RESOURCE_GROUPS: ResourceGroup[] = [
  {
    id: "h3-core",
    name: "MiniMax H3 核心",
    description: "H3 视频与 H3 图像的主模型、文本编码器与 VAE。缺任意一项，H3 工作流都不会加载。",
    core: true,
  },
  {
    id: "h3-lora",
    name: "H3 加速与风格 LoRA",
    description: "Turbo 少步 LoRA 与 Pika Flex LoRA。装上后 4–8 步就能出片，不装只能走完整步数。",
    core: false,
  },
  {
    id: "moss",
    name: "MOSS 图片",
    description: "MOSS-Image SFT / Turbo 主模型与文本编码器，负责文生图与图片编辑。",
    core: false,
  },
  {
    id: "qwen",
    name: "Qwen-Image 2.1 图片",
    description: "Qwen-Image 2.1 主模型、VAE 与 Qwen3-VL 文本编码器。",
    core: false,
  },
  {
    id: "audio",
    name: "音乐与音频",
    description: "YuE2 音乐生成模型；配音另用本机 Breeze-TTS 服务，不占模型目录。",
    core: false,
  },
  {
    id: "enhance",
    name: "画质增强（可选）",
    description: "RelayVSR 2 倍超分。只在成片导出后按需使用，不影响主流程。",
    core: false,
  },
  {
    id: "optional-full-h3",
    name: "H3 完整 INT8（可选）",
    description: "画质兜底。单份约 31.7 GiB，pruned 版本够用时不必下载。",
    core: false,
  },
];

const RAW_RESOURCE_ITEMS: ResourceItem[] = [
  // ---------------------------------------------------------------- h3-core
  {
    id: "h3-fl2v-model",
    name: "H3 FL2V 扩散模型（pruned w4a8）",
    kind: "model",
    root: "models",
    group: "h3-core",
    relativePath: "diffusion_models/minimax_h3_fl2va_pruned_w4a8_mixed.safetensors",
    size: 12540858008,
    license: "MiniMax H3 Community License",
    source: "Comfy-Org/MiniMax-H3",
    requiredFor: ["h3-video", "h3-pika"],
    downloads: [
      { label: "HuggingFace", url: `${HF_H3}/diffusion_models` },
      { label: "魔塔 ModelScope", url: MS_H3, note: "国内直连" },
    ],
  },
  {
    id: "h3-ref2v-model",
    name: "H3 Ref2V 扩散模型（pruned w4a8）",
    kind: "model",
    root: "models",
    group: "h3-core",
    relativePath: "diffusion_models/minimax_h3_ref2va_pruned_w4a8_mixed.safetensors",
    size: 11770657048,
    license: "MiniMax H3 Community License",
    source: "Comfy-Org/MiniMax-H3",
    requiredFor: ["h3-reference", "h3-pika-ref"],
    downloads: [
      { label: "HuggingFace", url: `${HF_H3}/diffusion_models` },
      { label: "魔塔 ModelScope", url: MS_H3, note: "国内直连" },
    ],
  },
  {
    id: "h3-image-model",
    name: "H3 Image 扩散模型（pruned w4a8）",
    kind: "model",
    root: "models",
    group: "h3-core",
    relativePath: "diffusion_models/minimax_h3_image_pruned_w4a8.safetensors",
    size: 12549794530,
    license: "MiniMax H3 Community License",
    source: "Comfy-Org/MiniMax-H3",
    requiredFor: ["minimax-h3-image"],
    downloads: [
      { label: "HuggingFace", url: `${HF_H3}/diffusion_models` },
      { label: "魔塔 ModelScope", url: MS_H3, note: "国内直连" },
    ],
  },
  {
    id: "h3-text-encoder",
    name: "H3 文本编码器（Qwen3-VL 32B nvfp4）",
    kind: "encoder",
    root: "models",
    group: "h3-core",
    relativePath: "text_encoders/qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors",
    size: 15687142551,
    license: "Qwen3-VL / MiniMax H3 License",
    source: "Comfy-Org/MiniMax-H3",
    requiredFor: ["h3-video", "h3-reference", "h3-pika", "h3-pika-ref", "minimax-h3-image"],
    downloads: [
      { label: "HuggingFace", url: `${HF_H3}/text_encoders` },
      { label: "魔塔 ModelScope", url: MS_H3, note: "国内直连" },
    ],
  },
  {
    id: "h3-video-vae",
    name: "H3 视频 VAE（int8）",
    kind: "vae",
    root: "models",
    group: "h3-core",
    relativePath: "vae/minimax_h3_video_vae_int8_convrot.safetensors",
    size: 3171670912,
    license: "MiniMax H3 Community License",
    source: "Comfy-Org/MiniMax-H3",
    requiredFor: ["h3-video", "h3-reference", "h3-pika", "h3-pika-ref"],
    downloads: [
      { label: "HuggingFace", url: `${HF_H3}/vae` },
      { label: "魔塔 ModelScope", url: MS_H3, note: "国内直连" },
    ],
  },
  {
    id: "h3-audio-vae",
    name: "H3 音频 VAE（fp32）",
    kind: "vae",
    root: "models",
    group: "h3-core",
    relativePath: "vae/minimax_h3_audio_vae_fp32.safetensors",
    size: 605254808,
    license: "MiniMax H3 Community License",
    source: "Comfy-Org/MiniMax-H3",
    requiredFor: ["h3-video", "h3-reference", "h3-pika", "h3-pika-ref"],
    downloads: [
      { label: "HuggingFace", url: `${HF_H3}/vae` },
      { label: "魔塔 ModelScope", url: MS_H3, note: "国内直连" },
    ],
  },
  {
    id: "h3-image-vae",
    name: "H3 图像 VAE（fp16）",
    kind: "vae",
    root: "models",
    group: "h3-core",
    relativePath: "vae/minimax_h3_image_vae_fp16.safetensors",
    size: 1168505312,
    license: "MiniMax H3 Community License",
    source: "Comfy-Org/MiniMax-H3",
    requiredFor: ["minimax-h3-image"],
    downloads: [
      { label: "HuggingFace", url: `${HF_H3}/vae` },
      { label: "魔塔 ModelScope", url: MS_H3, note: "国内直连" },
    ],
  },

  // ----------------------------------------------------------------- h3-lora
  {
    id: "pika-fl2v-lora",
    name: "Pika H3 Flex FL2V LoRA",
    kind: "lora",
    root: "models",
    group: "h3-lora",
    relativePath: "loras/H3/pika_h3_flex_fl2va_comfy_bf16.safetensors",
    size: 1956172176,
    license: "MiniMax H3 Community License",
    source: "Pika-Labs/Pika-H3-Flex",
    requiredFor: ["h3-pika"],
    installable: true,
    installUrl:
      "https://hf-mirror.com/Pika-Labs/Pika-H3-Flex/resolve/main/comfy/loras/pika_h3_flex_fl2va_comfy_bf16.safetensors",
    downloads: [
      { label: "HuggingFace", url: HF_PIKA },
      { label: "镜像加速", url: "https://hf-mirror.com/Pika-Labs/Pika-H3-Flex/tree/main/comfy/loras" },
      { label: "魔塔 ModelScope", url: MS_SEARCH("Pika-H3-Flex") },
    ],
  },
  {
    id: "pika-ref2v-lora",
    name: "Pika H3 Flex Ref2V LoRA",
    kind: "lora",
    root: "models",
    group: "h3-lora",
    relativePath: "loras/H3/pika_h3_flex_ref2va_comfy_bf16.safetensors",
    size: 1956172176,
    license: "MiniMax H3 Community License",
    source: "Pika-Labs/Pika-H3-Flex",
    requiredFor: ["h3-pika-ref"],
    installable: true,
    installUrl:
      "https://hf-mirror.com/Pika-Labs/Pika-H3-Flex/resolve/main/comfy/loras/pika_h3_flex_ref2va_comfy_bf16.safetensors",
    downloads: [
      { label: "HuggingFace", url: HF_PIKA },
      { label: "镜像加速", url: "https://hf-mirror.com/Pika-Labs/Pika-H3-Flex/tree/main/comfy/loras" },
      { label: "魔塔 ModelScope", url: MS_SEARCH("Pika-H3-Flex") },
    ],
  },
  {
    id: "h3-turbo-fl2v-4step",
    name: "H3 Turbo FL2V 4 步 LoRA",
    kind: "lora",
    root: "models",
    group: "h3-lora",
    relativePath: "loras/H3/minimax_h3_fl2v_turbo_4step_v1.3_768p_comfyui_bf16.safetensors",
    size: 1956193000,
    license: "MiniMax H3 Community License",
    source: "Comfy-Org/MiniMax-H3",
    requiredFor: ["h3-video"],
    downloads: [
      { label: "HuggingFace", url: `${HF_H3}/loras` },
      { label: "魔塔 ModelScope", url: MS_H3, note: "国内直连" },
    ],
  },
  {
    id: "h3-turbo-fl2v-8step",
    name: "H3 Turbo FL2V 8 步 LoRA",
    kind: "lora",
    root: "models",
    group: "h3-lora",
    relativePath: "loras/H3/minimax_h3_fl2v_turbo_8step_v1.1_768p_comfyui_bf16.safetensors",
    size: 1956193000,
    license: "MiniMax H3 Community License",
    source: "Comfy-Org/MiniMax-H3",
    requiredFor: ["h3-video"],
    downloads: [
      { label: "HuggingFace", url: `${HF_H3}/loras` },
      { label: "魔塔 ModelScope", url: MS_H3, note: "国内直连" },
    ],
  },
  {
    id: "h3-turbo-ref2v-4step",
    name: "H3 Turbo Ref2V 4 步 LoRA",
    kind: "lora",
    root: "models",
    group: "h3-lora",
    relativePath: "loras/H3/minimax_h3_ref2v_turbo_4step_v1.0_768p_comfyui_bf16.safetensors",
    size: 1956193000,
    license: "MiniMax H3 Community License",
    source: "Comfy-Org/MiniMax-H3",
    requiredFor: ["h3-reference"],
    downloads: [
      { label: "HuggingFace", url: `${HF_H3}/loras` },
      { label: "魔塔 ModelScope", url: MS_H3, note: "国内直连" },
    ],
  },
  {
    id: "h3-turbo-ref2v-8step",
    name: "H3 Turbo Ref2V 8 步 LoRA",
    kind: "lora",
    root: "models",
    group: "h3-lora",
    relativePath: "loras/H3/minimax_h3_ref2v_turbo_8step_v1.1_768p_comfyui_bf16.safetensors",
    size: 1956193000,
    license: "MiniMax H3 Community License",
    source: "Comfy-Org/MiniMax-H3",
    requiredFor: ["h3-reference"],
    downloads: [
      { label: "HuggingFace", url: `${HF_H3}/loras` },
      { label: "魔塔 ModelScope", url: MS_H3, note: "国内直连" },
    ],
  },
  {
    id: "pika-workflow-pack",
    name: "Pika H3 工作流包",
    kind: "workflow",
    root: "resources",
    group: "h3-lora",
    relativePath: "workflows/pika-h3/minimax_h3_fl2va_int8_convrot_6step_pika_api.json",
    license: "见 resources/workflows/pika-h3/README.md",
    source: "ZhuYichuan/infinite-canvas",
    requiredFor: ["h3-pika", "h3-pika-ref"],
    downloads: [
      { label: "上游仓库", url: "https://github.com/ZhuYichuan/infinite-canvas" },
    ],
  },

  // -------------------------------------------------------------------- moss
  {
    id: "moss-sft-int8",
    name: "MOSS Image SFT（int8）",
    kind: "model",
    root: "models",
    group: "moss",
    relativePath: "diffusion_models/moss_image_sft_int8_convrot.safetensors",
    size: 5413698958,
    license: "Apache-2.0",
    source: "OpenMOSS/MOSS-Image",
    requiredFor: ["moss-image"],
    note: "显存 12 GB 以下优先用 int8；bf16 版本约 9.5 GB。",
    downloads: [
      { label: "HuggingFace", url: HF_SEARCH("MOSS-Image") },
      { label: "魔塔 ModelScope", url: MS_SEARCH("MOSS-Image") },
      { label: "项目主页", url: "https://github.com/OpenMOSS/MOSS-Image" },
    ],
  },
  {
    id: "moss-sft-bf16",
    name: "MOSS Image SFT（bf16）",
    kind: "model",
    root: "models",
    group: "moss",
    relativePath: "diffusion_models/moss_image_sft_bf16.safetensors",
    size: 10164655808,
    license: "Apache-2.0",
    source: "OpenMOSS/MOSS-Image",
    requiredFor: ["moss-image"],
    downloads: [
      { label: "HuggingFace", url: HF_SEARCH("MOSS-Image") },
      { label: "魔塔 ModelScope", url: MS_SEARCH("MOSS-Image") },
    ],
  },
  {
    id: "moss-turbo-int8",
    name: "MOSS Image Turbo（int8）",
    kind: "model",
    root: "models",
    group: "moss",
    relativePath: "diffusion_models/moss_image_sft_turbo_int8_convrot.safetensors",
    size: 5413707240,
    license: "Apache-2.0",
    source: "congruency/MOSS-Image-Turbo-MFD",
    requiredFor: ["moss-image"],
    note: "社区融合 Turbo，4–8 步出图。",
    downloads: [
      { label: "HuggingFace", url: "https://huggingface.co/congruency/MOSS-Image-Turbo-MFD" },
      { label: "魔塔 ModelScope", url: MS_SEARCH("MOSS-Image-Turbo") },
    ],
  },
  {
    id: "moss-text-encoder",
    name: "MOSS 文本编码器（Qwen3.5 9B int8）",
    kind: "encoder",
    root: "models",
    group: "moss",
    relativePath: "text_encoders/qwen3.5_9b_int8_convrot.safetensors",
    size: 9748121532,
    license: "Apache-2.0",
    source: "Qwen/Qwen3.5-9B",
    requiredFor: ["moss-image"],
    downloads: [
      { label: "HuggingFace", url: HF_SEARCH("Qwen3.5-9B") },
      { label: "魔塔 ModelScope", url: MS_SEARCH("Qwen3.5-9B") },
    ],
  },

  // -------------------------------------------------------------------- qwen
  {
    id: "qwen-image-int8",
    name: "Qwen-Image 2.1（int8）",
    kind: "model",
    root: "models",
    group: "qwen",
    relativePath: "diffusion_models/qwen_image_2.1_int8_convrot.safetensors",
    size: 7256783064,
    license: "Apache-2.0",
    source: "Qwen/Qwen-Image",
    requiredFor: ["qwen-image"],
    note: "bf16 版本约 13.25 GB，画质略高、显存占用翻倍。",
    downloads: [
      { label: "HuggingFace", url: HF_SEARCH("Qwen-Image-2.1") },
      { label: "魔塔 ModelScope", url: MS_SEARCH("Qwen-Image-2.1") },
    ],
  },
  {
    id: "qwen-image-bf16",
    name: "Qwen-Image 2.1（bf16）",
    kind: "model",
    root: "models",
    group: "qwen",
    relativePath: "diffusion_models/qwen_image_2.1_bf16.safetensors",
    size: 14230280616,
    license: "Apache-2.0",
    source: "Qwen/Qwen-Image",
    requiredFor: ["qwen-image"],
    downloads: [
      { label: "HuggingFace", url: HF_SEARCH("Qwen-Image-2.1") },
      { label: "魔塔 ModelScope", url: MS_SEARCH("Qwen-Image-2.1") },
    ],
  },
  {
    id: "qwen-image-vae",
    name: "Qwen-Image 2.1 VAE",
    kind: "vae",
    root: "models",
    group: "qwen",
    relativePath: "vae/qwen_image_2.1_vae_bf16.safetensors",
    size: 675509688,
    license: "Apache-2.0",
    source: "Qwen/Qwen-Image",
    requiredFor: ["qwen-image"],
    downloads: [
      { label: "HuggingFace", url: HF_SEARCH("Qwen-Image-2.1") },
      { label: "魔塔 ModelScope", url: MS_SEARCH("Qwen-Image-2.1") },
    ],
  },
  {
    id: "qwen-text-encoder",
    name: "Qwen 文本编码器（Qwen3-VL 8B fp8）",
    kind: "encoder",
    root: "models",
    group: "qwen",
    relativePath: "text_encoders/Qwen/qwen3vl_8b_fp8_scaled.safetensors",
    size: 10588637512,
    license: "Apache-2.0",
    source: "Comfy-Org/Qwen-Image_ComfyUI",
    requiredFor: ["qwen-image"],
    downloads: [
      { label: "HuggingFace", url: HF_SEARCH("qwen3vl_8b_fp8_scaled") },
      { label: "魔塔 ModelScope", url: MS_SEARCH("Qwen3-VL") },
    ],
  },

  // ------------------------------------------------------------------- audio
  {
    id: "yue2-model",
    name: "YuE2 音乐模型（3B int8）",
    kind: "model",
    root: "models",
    group: "audio",
    relativePath: "checkpoints/yue2_3b_int8_convrot.safetensors",
    size: 3960938800,
    license: "Apache-2.0",
    source: "t8star/YuE2-Comfy",
    requiredFor: ["yue-music"],
    downloads: [
      { label: "HuggingFace", url: "https://huggingface.co/t8star/YuE2-Comfy" },
      { label: "魔塔 ModelScope", url: MS_SEARCH("YuE2") },
    ],
  },

  // ----------------------------------------------------------------- enhance
  {
    id: "relayvsr-model",
    name: "RelayVSR 2 倍超分模型",
    kind: "model",
    root: "models",
    group: "enhance",
    relativePath: "diffusion_models/relayvsr_x2_lightx2v_int8_convrot.safetensors",
    size: 5163295248,
    license: "见上游仓库",
    source: "RelayVSR",
    requiredFor: ["relayvsr-x2"],
    note: "只在成片导出后按需使用，不影响主流程。",
    downloads: [
      { label: "HuggingFace", url: HF_SEARCH("RelayVSR") },
      { label: "魔塔 ModelScope", url: MS_SEARCH("RelayVSR") },
    ],
  },
  {
    id: "relayvsr-vae",
    name: "RelayVSR Flash VAE",
    kind: "vae",
    root: "models",
    group: "enhance",
    relativePath: "vae/relayvsr_flash_vae_x2_fp32.safetensors",
    size: 127759464,
    license: "见上游仓库",
    source: "RelayVSR",
    requiredFor: ["relayvsr-x2"],
    downloads: [
      { label: "HuggingFace", url: HF_SEARCH("RelayVSR") },
      { label: "魔塔 ModelScope", url: MS_SEARCH("RelayVSR") },
    ],
  },

  // ---------------------------------------------------------- optional full
  {
    id: "h3-fl2v-full-int8",
    name: "H3 FL2V 完整 INT8（可选）",
    kind: "model",
    root: "models",
    group: "optional-full-h3",
    relativePath: "diffusion_models/minimax_h3_fl2va_int8_convrot.safetensors",
    size: 34038892334,
    license: "MiniMax H3 Community License",
    source: "Comfy-Org/MiniMax-H3",
    requiredFor: [],
    note: "pruned 版够用时不必下载；单份约 31.7 GiB。",
    downloads: [
      { label: "HuggingFace", url: `${HF_H3}/diffusion_models` },
      { label: "魔塔 ModelScope", url: MS_H3, note: "国内直连" },
    ],
  },
  {
    id: "h3-ref2v-full-int8",
    name: "H3 Ref2V 完整 INT8（可选）",
    kind: "model",
    root: "models",
    group: "optional-full-h3",
    relativePath: "diffusion_models/minimax_h3_ref2va_int8_convrot.safetensors",
    size: 34038894550,
    license: "MiniMax H3 Community License",
    source: "Comfy-Org/MiniMax-H3",
    requiredFor: [],
    note: "pruned 版够用时不必下载；单份约 31.7 GiB。",
    downloads: [
      { label: "HuggingFace", url: `${HF_H3}/diffusion_models` },
      { label: "魔塔 ModelScope", url: MS_H3, note: "国内直连" },
    ],
  },
];

/**
 * 分类标签：模型中心按「图片 / 视频 / 音频 / 音乐 / 文字 / 工具」分栏。
 * h3-core 里 FL2V / Ref2V 只服务视频工作流；文本编码器与 VAE 是图像视频两边共用，
 * 按文件名区分，剩下的按组给（enhance 是 RelayVSR 视频超分，audio 组是 YuE2 音乐）。
 */
function tagsForItem(item: ResourceItem): string[] {
  if (item.group === "h3-core") {
    const p = item.relativePath;
    return p.includes("fl2v") || p.includes("ref2v") ? ["视频"] : ["图片", "视频"];
  }
  if (item.group === "h3-lora" || item.group === "optional-full-h3") return ["视频"];
  if (item.group === "moss" || item.group === "qwen") return ["图片"];
  if (item.group === "audio") return ["音乐"];
  if (item.group === "enhance") return ["视频"];
  return ["工具"];
}

export const RESOURCE_ITEMS: ResourceItem[] = RAW_RESOURCE_ITEMS.map((item) => ({
  ...item,
  tags: tagsForItem(item),
}));
