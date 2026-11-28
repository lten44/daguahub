import { relayVsrX2, resolveH3VideoTiming, resolveH3Profile, type GenerateImageRequest, type GenerateMode } from "@daguahub/core";
import { miniMaxImage, miniMaxImageIssue } from "@daguahub/core";

export interface BuiltWorkflow {
  prompt: Record<string, unknown>;
  meta: {
    modelFile: string;
    steps: number;
    width: number;
    height: number;
    turbo: boolean;
    mode: GenerateMode;
    audioDrive?: boolean;
    frameChain?: boolean;
  };
}

/** Official x2 pair: native frames/fps/audio, one Euler/simple step, no rescale. */
export function buildRelayVSRVideo(inputVideo: string, width: number, height: number): BuiltWorkflow {
  return { prompt: {
    "1": { class_type: "LoadVideo", inputs: { file: inputVideo } },
    "2": { class_type: "GetVideoComponents", inputs: { video: ["1", 0] } },
    "3": { class_type: "UNETLoader", inputs: { unet_name: relayVsrX2.model, weight_dtype: "default" } },
    "4": { class_type: "VAELoader", inputs: { vae_name: relayVsrX2.vae } },
    "5": { class_type: "RelayVSRConditioning", inputs: { model: ["3", 0], images: ["2", 0] } },
    "6": { class_type: "KSampler", inputs: { model: ["3", 0], positive: ["5", 0], negative: ["5", 0],
      latent_image: ["5", 1], seed: 42, steps: 1, cfg: 1, sampler_name: "euler", scheduler: "simple", denoise: 1 } },
    "7": { class_type: "VSRDecode", inputs: { vae: ["4", 0], samples: ["6", 0], images: ["2", 0], detail: 1 } },
    "8": { class_type: "CreateVideo", inputs: { images: ["7", 0], audio: ["2", 1], fps: ["2", 2] } },
    "9": { class_type: "SaveVideo", inputs: { video: ["8", 0], filename_prefix: "daguahub/relayvsr", format: "mp4", codec: "h264" } },
  }, meta: { modelFile: relayVsrX2.model, steps: 1, width: width * 2, height: height * 2, turbo: false, mode: "upscale" } };
}

const MOSS_UNET_BF16 = "moss_image_sft_bf16.safetensors";

/** Formal H3 Image native conditioning, shared H3 encoder and dedicated 2D VAE. */
export function buildMiniMaxImage(req: GenerateImageRequest, references: string[] = []): BuiltWorkflow {
  const mode = req.mode ?? "t2i";
  const issue = miniMaxImageIssue({ ...req, referenceImageUrl: undefined, referenceImageUrls: references });
  if (issue) throw new Error(issue);
  const width = req.width ?? (mode === "i2i" ? 2048 : 1024);
  const height = req.height ?? width;
  const prompt: Record<string, unknown> = {
    "1": { class_type: "UNETLoader", inputs: { unet_name: miniMaxImage.model, weight_dtype: "default" } },
    "2": { class_type: "CLIPLoader", inputs: { clip_name: miniMaxImage.clip, type: "minimax", device: "default" } },
    "3": { class_type: "VAELoader", inputs: { vae_name: miniMaxImage.vae } },
    "4": { class_type: "MiniMaxH3ImageConditioning", inputs: { clip: ["2", 0], vae: ["3", 0],
      prompt: normalizeReferenceMentions(req.prompt), width, height,
      ...(mode === "i2i" ? { "images.image_1": ["9", 0] } : {}) } },
    "5": { class_type: "ConditioningZeroOut", inputs: { conditioning: ["4", 0] } },
    "6": { class_type: "KSampler", inputs: { model: ["1", 0], positive: ["4", 0], negative: ["5", 0],
      latent_image: ["4", 1], seed: req.seed ?? Math.floor(Math.random() * 2 ** 32), steps: 6, cfg: 1,
      sampler_name: "euler", scheduler: "simple", denoise: 1 } },
    "7": { class_type: "VAEDecode", inputs: { samples: ["6", 0], vae: ["3", 0] } },
    "8": { class_type: "SaveImage", inputs: { images: ["7", 0], filename_prefix: `daguahub/minimax-image-${mode}` } },
  };
  if (mode === "i2i") prompt["9"] = { class_type: "LoadImage", inputs: { image: references[0] } };
  return { prompt, meta: { modelFile: miniMaxImage.model, steps: 6, width, height, turbo: false, mode } };
}
const MOSS_UNET_INT8 = "moss_image_sft_int8_convrot.safetensors";
const MOSS_TURBO_BF16 = "MOSS Image Turbo BF16.safetensors";
const MOSS_TURBO_FP8 = "MOSS Image Turbo FP8.safetensors";
const MOSS_CLIP = "qwen3.5_9b_int8_convrot.safetensors";
const MOSS_CLIP_EDIT = "qwen3.5_9b_w4a8_gptq.safetensors";
const MOSS_VAE = "flux2-vae.safetensors";
const MOSS_VAE_SMALL = "flux2-vae_small.safetensors";
const MOSS_LORA_4STEP = "Moss_image\\moss_image_sft_4step_v2.0.safetensors";
const MOSS_LORA_8STEP =
  "Moss_image\\MOSS-Image-SFT-8-steps-dmd_latest.safetensors";
const MOSS_LORA_EDIT =
  "Moss_image\\moss_image_edit_lora_rank_64_bf16.safetensors";

const QWEN_UNET = "qwen_image_2.1_int8_convrot.safetensors";
const QWEN_CLIP = "Qwen\\qwen3vl_8b_fp8_scaled.safetensors";
const QWEN_VAE = "qwen_image_2.1_vae_bf16.safetensors";
const H3_UNET = "minimax_h3_fl2va_pruned_w4a8_mixed.safetensors";
const H3_REF_UNET = "minimax_h3_ref2va_pruned_w4a8_mixed.safetensors";
const H3_CLIP = "qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors";
const H3_VIDEO_VAE = "minimax_h3_video_vae_int8_convrot.safetensors";
const H3_AUDIO_VAE = "minimax_h3_audio_vae_fp32.safetensors";
const H3_LORA =
  "H3\\minimax_h3_fl2v_turbo_8step_v1.0_comfyui_bf16.safetensors";
const PIKA_H3_FL2V_LORA =
  "H3\\pika_h3_flex_fl2va_comfy_bf16.safetensors";
const PIKA_H3_REF_LORA =
  "H3\\pika_h3_flex_ref2va_comfy_bf16.safetensors";
// NSFW path (opt-in via req.h3Nsfw): our A/B-winning b25-49 int8 checkpoint with the
// standard H3 text encoder. (The earlier 10Eros + heretic combo was dropped — no visible gain.)
const H3_NSFW_UNET = "minimax_h3_hybrid_fl2va_ref2va_b25-49-int8.safetensors";

function snap(value: number, step: number): number {
  return Math.max(step, Math.round(value / step) * step);
}

function normalizeReferenceMentions(prompt: string): string {
  return prompt
    .replace(/@图片\s*(\d+)/g, "<Picture $1>")
    .replace(/@视频\s*(\d+)/g, "<Video $1>")
    .replace(/@音频\s*(\d+)/g, "<Audio $1>");
}

function normalizeSimpleMentions(prompt: string): string {
  return prompt
    .replace(/@图片\s*(\d+)/g, "the reference image")
    .replace(/@视频\s*(\d+)/g, "the reference video")
    .replace(/@音频\s*(\d+)/g, "the reference audio");
}

function normalizeQwen21Mentions(prompt: string): string {
  return prompt.replace(/@图片\s*(\d+)|<?Picture\s+(\d+)>?/gi,
    (_match, chinese: string | undefined, english: string | undefined) => `<image${chinese ?? english}>`);
}

/**
 * MOSS-Image SFT local workflow.
 * Exact weights from the downloaded 「16」Moss SFT package:
 * 4-step LoRA / 8-step DMD / 15-step merged Turbo / 50-step SLG.
 */
export function buildMossT2I(req: GenerateImageRequest): BuiltWorkflow {
  const modelId = String(req.modelId ?? "moss-sft-8step");
  const int8 = /int8/i.test(modelId) || req.modelFile === "int8";
  const fourStep = /4step/i.test(modelId);
  const turbo15 = /turbo-15step/i.test(modelId);
  const fp8 = /fp8/i.test(modelId);
  const fifty = /50step/i.test(modelId);
  const width = snap(req.width ?? 1024, 16);
  const height = snap(req.height ?? 1024, 16);
  const steps = Math.max(
    1,
    Math.min(
      60,
      Math.round(req.steps ?? (fourStep ? 4 : turbo15 ? 15 : fifty ? 50 : 8)),
    ),
  );
  const seed = req.seed ?? Math.floor(Math.random() * 2 ** 32);
  const batch = Math.max(1, Math.min(4, Math.round(req.n ?? 1)));
  const modelFile = turbo15
    ? fp8
      ? MOSS_TURBO_FP8
      : MOSS_TURBO_BF16
    : int8
      ? MOSS_UNET_INT8
      : MOSS_UNET_BF16;
  const cfg = fifty || turbo15 ? 3.0 : 1.0;
  const scheduler = fifty || turbo15 ? "sgm_uniform" : "simple";

  const prompt: Record<string, unknown> = {
    "1": {
      class_type: "UNETLoader",
      inputs: { unet_name: modelFile, weight_dtype: "default" },
    },
    "2": {
      class_type: "CLIPLoader",
      inputs: {
        clip_name: MOSS_CLIP,
        type: "moss_image",
        device: "default",
      },
    },
    "3": {
      class_type: "VAELoader",
      inputs: { vae_name: MOSS_VAE },
    },
    "4": {
      class_type: "CLIPTextEncode",
      inputs: { clip: ["2", 0], text: req.prompt },
    },
    "5": {
      class_type: "CLIPTextEncode",
      inputs: {
        clip: ["2", 0],
        text:
          req.negativePrompt ??
          "nsfw, worst quality, bad anatomy, watermark, jpeg artifact",
      },
    },
    "7": {
      class_type: "EmptyFlux2LatentImage",
      inputs: { width, height, batch_size: batch },
    },
    "8": {
      class_type: "KSampler",
      inputs: {
        model: fifty ? ["6", 0] : turbo15 ? ["1", 0] : ["6", 0],
        positive: ["4", 0],
        negative: ["5", 0],
        latent_image: ["7", 0],
        seed,
        steps,
        cfg,
        sampler_name: "euler",
        scheduler,
        denoise: 1.0,
      },
    },
    "9": {
      class_type: "VAEDecode",
      inputs: { samples: ["8", 0], vae: ["3", 0] },
    },
    "10": {
      class_type: "SaveImage",
      inputs: {
        images: ["9", 0],
        filename_prefix: `daguahub/${modelId}`,
      },
    },
  };

  if (fifty) {
    prompt["6"] = {
      class_type: "SkipLayerGuidanceDiTSimple",
      inputs: {
        model: ["1", 0],
        double_layers: "",
        single_layers: "22",
        start_percent: 0,
        end_percent: 1.0,
      },
    };
  } else if (!turbo15) {
    prompt["6"] = {
      class_type: "LoraLoaderModelOnly",
      inputs: {
        model: ["1", 0],
        lora_name: fourStep ? MOSS_LORA_4STEP : MOSS_LORA_8STEP,
        strength_model: 1.0,
      },
    };
  }

  return {
    prompt,
    meta: {
      modelFile,
      steps,
      width,
      height,
      turbo: turbo15 || fourStep,
      mode: "t2i",
    },
  };
}

export function buildMossEdit(
  req: GenerateImageRequest,
  referenceName?: string,
): BuiltWorkflow {
  if (!referenceName) throw new Error("moss edit requires a reference image");
  const width = snap(req.width ?? 1024, 16);
  const height = snap(req.height ?? 1024, 16);
  const steps = Math.max(
    1,
    Math.min(60, Math.round(req.steps ?? 30)),
  );
  const seed = req.seed ?? Math.floor(Math.random() * 2 ** 32);
  const negative =
    req.negativePrompt ??
    "nsfw, worst quality, bad anatomy, watermark, jpeg artifact";

  const prompt: Record<string, unknown> = {
    "1": {
      class_type: "UNETLoader",
      inputs: { unet_name: MOSS_UNET_INT8, weight_dtype: "default" },
    },
    "2": {
      class_type: "CLIPLoader",
      inputs: {
        clip_name: MOSS_CLIP_EDIT,
        type: "moss_image",
        device: "default",
      },
    },
    "3": {
      class_type: "VAELoader",
      inputs: { vae_name: MOSS_VAE_SMALL },
    },
    "4": {
      class_type: "LoraLoaderModelOnly",
      inputs: {
        model: ["1", 0],
        lora_name: MOSS_LORA_EDIT,
        strength_model: 1.0,
      },
    },
    "5": {
      class_type: "SkipLayerGuidanceDiTSimple",
      inputs: {
        model: ["4", 0],
        double_layers: "",
        single_layers: "22",
        start_percent: 0,
        end_percent: 1.0,
      },
    },
    "6": {
      class_type: "LoadImage",
      inputs: { image: referenceName },
    },
    "7": {
      class_type: "ImageScaleToTotalPixels",
      inputs: {
        image: ["6", 0],
        upscale_method: "lanczos",
        megapixels: 1.0,
        resolution_steps: 16,
      },
    },
    "8": {
      class_type: "TextEncodeMOSSImageEdit",
      inputs: {
        clip: ["2", 0],
        prompt: normalizeSimpleMentions(req.prompt),
        vae: ["3", 0],
        edit_format: "Moss-Image-Edit",
        "images.image_0": ["7", 0],
        image_strength: 1.0,
      },
    },
    "9": {
      class_type: "TextEncodeMOSSImageEdit",
      inputs: {
        clip: ["2", 0],
        prompt: negative,
        vae: ["3", 0],
        edit_format: "Moss-Image-Edit",
        "images.image_0": ["7", 0],
        image_strength: 1.0,
      },
    },
    "10": {
      class_type: "VAEEncode",
      inputs: { pixels: ["7", 0], vae: ["3", 0] },
    },
    "11": {
      class_type: "KSampler",
      inputs: {
        model: ["5", 0],
        positive: ["8", 0],
        negative: ["9", 0],
        latent_image: ["10", 0],
        seed,
        steps,
        cfg: 4.0,
        sampler_name: "euler",
        scheduler: "normal",
        denoise: 1.0,
      },
    },
    "12": {
      class_type: "VAEDecode",
      inputs: { samples: ["11", 0], vae: ["3", 0] },
    },
    "13": {
      class_type: "SaveImage",
      inputs: {
        images: ["12", 0],
        filename_prefix: "daguahub/moss-edit",
      },
    },
  };

  return {
    prompt,
    meta: {
      modelFile: MOSS_UNET_INT8,
      steps,
      width,
      height,
      turbo: false,
      mode: "i2i",
    },
  };
}

export function buildQwenT2I(req: GenerateImageRequest): BuiltWorkflow {
  const width = req.width ?? 1024;
  const height = req.height ?? 1024;
  const turbo = req.turbo ?? false;
  const steps = req.steps ?? (turbo ? 8 : 20);
  const seed = req.seed ?? Math.floor(Math.random() * 2 ** 32);
  const batch = Math.max(1, Math.min(4, Math.round(req.n ?? 1)));
  const modelFile =
    req.modelFile === "bf16"
      ? "qwen_image_2.1_bf16.safetensors"
      : QWEN_UNET;

  const prompt: Record<string, unknown> = {
    "1": {
      class_type: "UNETLoader",
      inputs: { unet_name: modelFile, weight_dtype: "default" },
    },
    "2": {
      class_type: "CLIPLoader",
      inputs: {
        clip_name: QWEN_CLIP,
        type: "qwen_image",
        device: "default",
      },
    },
    "3": {
      class_type: "VAELoader",
      inputs: { vae_name: QWEN_VAE },
    },
    "4": {
      class_type: "TextEncodeQwenImage21",
      inputs: {
        clip: ["2", 0],
        prompt: normalizeSimpleMentions(req.prompt),
        negative_prompt: req.negativePrompt ?? "",
        resolution: 1024,
      },
    },
    "5": {
      class_type: "EmptyLatentImage",
      inputs: { width, height, batch_size: batch },
    },
    "6": {
      class_type: "KSampler",
      inputs: {
        model: turbo ? ["10", 0] : ["1", 0],
        positive: ["4", 0],
        negative: ["4", 1],
        latent_image: ["5", 0],
        seed,
        steps,
        cfg: 1.0,
        sampler_name: "euler",
        scheduler: "simple",
        denoise: 1.0,
      },
    },
    "7": {
      class_type: "VAEDecode",
      inputs: { samples: ["6", 0], vae: ["3", 0] },
    },
    "8": {
      class_type: "SaveImage",
      inputs: {
        images: ["7", 0],
        filename_prefix: "daguahub/qwen21-t2i",
      },
    },
  };

  if (turbo) {
    prompt["10"] = {
      class_type: "LoraLoaderModelOnly",
      inputs: {
        model: ["1", 0],
        lora_name:
          "Qwen\\qwen_image_2.1_turbo_lora_avg_rank_178_bf16.safetensors",
        strength_model: 1.0,
      },
    };
  }

  return {
    prompt,
    meta: { modelFile, steps, width, height, turbo, mode: "t2i" },
  };
}

const KREA2_INT8 = "KREA\\krea2_turbo_int8_convrot.safetensors";
const KREA2_BF16 = "KREA\\Krae2-Turbo-bf16.safetensors";
const KREA2_CLIP = "KREA\\qwen3vl_4b_fp8_scaled.safetensors";
const KREA2_VAE = "KREA\\qwen_image_vae.safetensors";
const KREA2_WEIGHTS = "1.0,1.0,1.0,1.0,1.0,1.0,1.0,2.5,5.0,1.1,4.0,1.0";
const KREA2_LORAS: { name: string; strength: number }[] = [
  { name: "KREA\\krea2_10000.safetensors", strength: 0.6 },
  { name: "KREA\\krea2小志_xm_k20_texture.safetensors", strength: 0.6 },
  { name: "KREA\\krea2-Cc-MJ-风格滤镜.safetensors", strength: 0.7 },
  { name: "KREA\\Afterlight_v1.safetensors", strength: 0.5 },
  { name: "KREA\\krea2-Cc-MJ-影视柔光.safetensors", strength: 0.6 },
];

/**
 * KREA2 Turbo — native krea2 CLIP encoder + Qwen Image VAE + the author's
 * five-LoRA MJ look, with the 12-layer conditioning rebalance the workflow
 * depends on. INT8 is the default for 12 GB cards; BF16 is opt-in.
 */
export function buildKrea2T2I(req: GenerateImageRequest): BuiltWorkflow {
  const width = snap(req.width ?? 1024, 16);
  const height = snap(req.height ?? 1024, 16);
  const steps = Math.max(1, Math.min(30, Math.round(req.steps ?? 10)));
  const seed = req.seed ?? Math.floor(Math.random() * 2 ** 32);
  const batch = Math.max(1, Math.min(4, Math.round(req.n ?? 1)));
  const bf16 = /bf16/i.test(String(req.modelId ?? "")) || req.modelFile === "bf16";
  const modelFile = bf16 ? KREA2_BF16 : KREA2_INT8;

  const prompt: Record<string, unknown> = {
    "1": {
      class_type: "UNETLoader",
      inputs: { unet_name: modelFile, weight_dtype: "default" },
    },
    "2": {
      class_type: "CLIPLoader",
      inputs: { clip_name: KREA2_CLIP, type: "krea2", device: "default" },
    },
    "3": { class_type: "VAELoader", inputs: { vae_name: KREA2_VAE } },
    "4": {
      class_type: "CLIPTextEncode",
      inputs: { clip: ["2", 0], text: normalizeSimpleMentions(req.prompt) },
    },
    "5": {
      class_type: "CLIPTextEncode",
      inputs: { clip: ["2", 0], text: req.negativePrompt ?? "" },
    },
    "6": {
      class_type: "ConditioningKrea2Rebalance",
      inputs: {
        conditioning: ["4", 0],
        multiplier: 1.0,
        per_layer_weights: KREA2_WEIGHTS,
      },
    },
    "7": {
      class_type: "EmptyLatentImage",
      inputs: { width, height, batch_size: batch },
    },
    "13": {
      class_type: "KSampler",
      inputs: {
        model: ["12", 0],
        positive: ["6", 0],
        negative: ["5", 0],
        latent_image: ["7", 0],
        seed,
        steps,
        cfg: 1.0,
        sampler_name: "euler",
        scheduler: "simple",
        denoise: 1.0,
      },
    },
    "14": {
      class_type: "VAEDecode",
      inputs: { samples: ["13", 0], vae: ["3", 0] },
    },
    "15": {
      class_type: "SaveImage",
      inputs: { images: ["14", 0], filename_prefix: "daguahub/krea2-t2i" },
    },
  };

  let previous = ["1", 0];
  KREA2_LORAS.forEach((lora, index) => {
    const id = String(8 + index);
    prompt[id] = {
      class_type: "LoraLoaderModelOnly",
      inputs: {
        model: previous,
        lora_name: lora.name,
        strength_model: lora.strength,
      },
    };
    previous = [id, 0];
  });

  return {
    prompt,
    meta: { modelFile, steps, width, height, turbo: true, mode: "t2i" },
  };
}

export function buildQwenI2I(
  req: GenerateImageRequest,
  referenceNames: string[],
): BuiltWorkflow {
  const references = referenceNames.filter(Boolean).slice(0, 3);
  if (!references.length) throw new Error("i2i requires a reference image");

  // Qwen 2.1 aligns each reference to 2x2 latent patches (32 image pixels).
  const width = snap(req.width ?? 1024, 32);
  const height = snap(req.height ?? 1024, 32);
  const steps = req.steps ?? 20;
  const seed = req.seed ?? Math.floor(Math.random() * 2 ** 32);
  const batch = Math.max(1, Math.min(4, Math.round(req.n ?? 1)));
  const cfg = 1.0;

  const prompt: Record<string, unknown> = {
    "1": {
      class_type: "UNETLoader",
      inputs: { unet_name: QWEN_UNET, weight_dtype: "default" },
    },
    "2": {
      class_type: "CLIPLoader",
      inputs: {
        clip_name: QWEN_CLIP,
        type: "qwen_image",
        device: "default",
      },
    },
    "3": {
      class_type: "VAELoader",
      inputs: { vae_name: QWEN_VAE },
    },
    "6": {
      class_type: "TextEncodeQwenImage21",
      inputs: {
        clip: ["2", 0],
        prompt: normalizeQwen21Mentions(req.prompt),
        negative_prompt: req.negativePrompt ?? "",
        resolution: 0,
        vae: ["3", 0],
      },
    },
    "8": {
      class_type: "KSampler",
      inputs: {
        model: ["1", 0],
        positive: ["6", 0],
        negative: ["6", 1],
        latent_image: ["6", 2],
        seed,
        steps,
        cfg,
        sampler_name: "euler",
        scheduler: "simple",
        denoise: 1.0,
      },
    },
    "9": {
      class_type: "VAEDecode",
      inputs: { samples: ["8", 0], vae: ["3", 0] },
    },
    "10": {
      class_type: "SaveImage",
      inputs: {
        images: ["9", 0],
        filename_prefix: "daguahub/qwen21-i2i",
      },
    },
  };

  references.forEach((name, index) => {
    const loadId = String(20 + index);
    const scaleId = String(30 + index);
    prompt[loadId] = {
      class_type: "LoadImage",
      inputs: { image: name },
    };
    prompt[scaleId] = index === 0 ? {
      class_type: "ImageScale",
      inputs: {
        image: [loadId, 0],
        upscale_method: "lanczos",
        width,
        height,
        crop: "center",
      },
    } : {
      class_type: "ImageScaleToMaxDimension",
      inputs: { image: [loadId, 0], upscale_method: "lanczos", largest_size: 1024 },
    };
    (prompt["6"] as { inputs: Record<string, unknown> }).inputs[
      `images.image_${index + 1}`
    ] = [scaleId, 0];
  });

  if (batch > 1) {
    prompt["11"] = {
      class_type: "RepeatLatentBatch",
      inputs: { samples: ["6", 2], amount: batch },
    };
    (prompt["8"] as { inputs: Record<string, unknown> }).inputs.latent_image = [
      "11",
      0,
    ];
  }

  return {
    prompt,
    meta: {
      modelFile: QWEN_UNET,
      steps,
      width,
      height,
      turbo: false,
      mode: "i2i",
    },
  };
}

export function buildQwenInpaint(
  req: GenerateImageRequest,
  imageName: string,
  maskName: string,
  additionalReferenceNames: string[] = [],
): BuiltWorkflow {
  const width = snap(req.width ?? 1024, 16);
  const height = snap(req.height ?? 1024, 16);
  const steps = req.steps ?? 20;
  const seed = req.seed ?? Math.floor(Math.random() * 2 ** 32);
  const prompt: Record<string, unknown> = {
    "1": {
      class_type: "UNETLoader",
      inputs: { unet_name: QWEN_UNET, weight_dtype: "default" },
    },
    "2": {
      class_type: "CLIPLoader",
      inputs: {
        clip_name: QWEN_CLIP,
        type: "qwen_image",
        device: "default",
      },
    },
    "3": {
      class_type: "VAELoader",
      inputs: { vae_name: QWEN_VAE },
    },
    "6": {
      class_type: "TextEncodeQwenImage21",
      inputs: {
        clip: ["2", 0],
        prompt: normalizeQwen21Mentions(req.prompt),
        negative_prompt: req.negativePrompt ?? "",
        resolution: 0,
        "images.image_1": ["30", 0],
        vae: ["3", 0],
      },
    },
    "20": {
      class_type: "LoadImage",
      inputs: { image: imageName },
    },
    "21": {
      class_type: "LoadImageMask",
      inputs: { image: maskName, channel: "red" },
    },
    "30": {
      class_type: "ImageScaleToMaxDimension",
      inputs: { image: ["20", 0], upscale_method: "lanczos", largest_size: 1024 },
    },
    "8": {
      class_type: "KSampler",
      inputs: {
        model: ["1", 0],
        positive: ["6", 0],
        negative: ["6", 1],
        latent_image: ["6", 2],
        seed,
        steps,
        cfg: 1.0,
        sampler_name: "euler",
        scheduler: "simple",
        denoise: 1.0,
      },
    },
    "9": {
      class_type: "VAEDecode",
      inputs: { samples: ["8", 0], vae: ["3", 0] },
    },
    // Native 2.1 instruction edit, then composite only the requested region.
    // Keep untouched identity pixels out of the VAE round-trip.
    "23": {
      class_type: "ImageCompositeMasked",
      inputs: {
        destination: ["20", 0],
        source: ["9", 0],
        mask: ["21", 0],
        x: 0,
        y: 0,
        resize_source: true,
      },
    },
    "10": {
      class_type: "SaveImage",
      inputs: {
        images: ["23", 0],
        filename_prefix: "daguahub/qwen21-inpaint",
      },
    },
  };

  additionalReferenceNames.filter(Boolean).slice(0, 2).forEach((name, index) => {
    const id = String(40 + index);
    const scaleId = String(50 + index);
    prompt[id] = { class_type: "LoadImage", inputs: { image: name } };
    prompt[scaleId] = { class_type: "ImageScaleToMaxDimension", inputs: { image: [id, 0], upscale_method: "lanczos", largest_size: 1024 } };
    (prompt["6"] as { inputs: Record<string, unknown> }).inputs[`images.image_${index + 2}`] = [scaleId, 0];
  });

  return {
    prompt,
    meta: {
      modelFile: QWEN_UNET,
      steps,
      width,
      height,
      turbo: false,
      mode: "i2i",
    },
  };
}

export interface H3ReferenceMedia {
  images?: string[];
  videos?: string[];
  audios?: string[];
}

export function buildH3ReferenceVideo(
  req: GenerateImageRequest,
  media: H3ReferenceMedia,
): BuiltWorkflow {
  const images = (media.images ?? []).filter(Boolean).slice(0, 9);
  const videos = (media.videos ?? []).filter(Boolean).slice(0, 3);
  const audios = (media.audios ?? []).filter(Boolean).slice(0, 3);
  const useAudioDrive = req.workflowId === "h3-audio-drive";
  if (req.productionMode === "storyboard" && audios.length && !useAudioDrive)
    throw new Error("导演台声音由独立声轨制作，不能作为视频生成的音频参考。");
  if (useAudioDrive && !audios.length)
    throw new Error("h3-audio-drive requires one reference audio track");
  if (!images.length && !videos.length && !audios.length) {
    throw new Error("ref2v requires at least one image, video or audio reference");
  }

  const width = snap(req.width ?? 864, 32);
  const height = snap(req.height ?? 480, 32);
  const timing = resolveH3VideoTiming(req.duration, req.fps);
  const length = timing.generatedFrames;
  const fps = timing.nativeFps;
  const seed = req.seed ?? Math.floor(Math.random() * 2 ** 32);
  const usePika = req.workflowId === "h3-pika-ref";
  const profile = resolveH3Profile(req.h3Profile, "ref");
  const steps = profile?.steps ?? Math.max(4, Math.min(20, req.steps ?? (usePika ? 6 : 8)));
  const h3UnetOverride = req.h3Unet?.trim();
  const unetName = h3UnetOverride || (req.h3Nsfw ? H3_NSFW_UNET : H3_REF_UNET);
  const clipName = H3_CLIP;
  const loraStrength = 1.0;

  const nodes: Record<string, unknown> = {
    "1": {
      class_type: "UNETLoader",
      inputs: { unet_name: unetName, weight_dtype: "default" },
    },
    "2": {
      class_type: "CLIPLoader",
      inputs: {
        clip_name: clipName,
        type: "minimax",
        device: "default",
      },
    },
    "3": {
      class_type: "VAELoader",
      inputs: { vae_name: H3_VIDEO_VAE },
    },
    "4": {
      class_type: "VAELoader",
      inputs: { vae_name: H3_AUDIO_VAE },
    },
    "18": {
      class_type: "LoraLoaderModelOnly",
      inputs: {
        model: ["1", 0],
        lora_name: profile?.lora ?? (usePika ? PIKA_H3_REF_LORA : H3_LORA),
        strength_model: loraStrength,
      },
    },
    "5": {
      class_type: "MiniMaxH3MemoryEfficientSageAttentionPatch",
      inputs: { model: ["18", 0] },
    },
    "6": {
      class_type: "MiniMaxH3ReferenceToVideo",
      inputs: {
        clip: ["2", 0],
        vae: ["3", 0],
        audio_vae: ["4", 0],
        prompt: normalizeReferenceMentions(req.prompt),
        width,
        height,
        length,
        ref_image_size: "match",
      },
    },
    "7": {
      class_type: "RandomNoise",
      inputs: { noise_seed: seed },
    },
    "8": {
      class_type: "KSamplerSelect",
      inputs: { sampler_name: usePika ? "res_multistep" : "euler" },
    },
    "9": {
      class_type: "BasicScheduler",
      inputs: {
        model: ["5", 0],
        scheduler: usePika ? "simple" : "beta",
        steps,
        denoise: 1.0,
      },
    },
    "10": {
      class_type: "BasicGuider",
      inputs: { model: ["5", 0], conditioning: ["6", 0] },
    },
    "11": {
      class_type: "SamplerCustomAdvanced",
      inputs: {
        noise: ["7", 0],
        guider: ["10", 0],
        sampler: ["8", 0],
        sigmas: ["9", 0],
        latent_image: ["6", 1],
      },
    },
    "12": {
      class_type: "VAEDecodeTiled",
      inputs: {
        samples: ["11", 0],
        vae: ["3", 0],
        tile_size: 512,
        overlap: 64,
        temporal_size: 64,
        temporal_overlap: 8,
      },
    },
    "13": {
      class_type: "VAEDecodeAudio",
      inputs: { samples: ["11", 0], vae: ["4", 0] },
    },
    "14": {
      class_type: "CreateVideo",
      inputs: {
        images: ["12", 0],
        audio: ["13", 0],
        fps,
        bit_depth: 8,
      },
    },
    "15": {
      class_type: "SaveVideo",
      inputs: {
        video: ["14", 0],
        filename_prefix: "daguahub/h3-ref2v",
        format: "auto",
        codec: "auto",
      },
    },
  };

  if (!usePika && !profile) {
    delete nodes["18"];
    (nodes["5"] as { inputs: Record<string, unknown> }).inputs.model = ["1", 0];
  }

  if (profile) {
    nodes["19"] = { class_type: "MiniMaxH3SigmaShift", inputs: { model: ["5", 0], shift_video: profile.shiftVideo, shift_audio: profile.shiftAudio } };
    (nodes["10"] as { inputs: Record<string, unknown> }).inputs.model = ["19", 0];
    nodes["8"] = { class_type: "KSamplerSelect", inputs: { sampler_name: profile.sampler } };
    nodes["9"] = profile.manualSigmas ? { class_type: "ManualSigmas", inputs: { sigmas: profile.manualSigmas } }
      : { class_type: "BasicScheduler", inputs: { model: ["19", 0], scheduler: profile.scheduler, steps, denoise: 1 } };
  }

  images.forEach((name, index) => {
    const loadId = String(100 + index);
    nodes[loadId] = {
      class_type: "LoadImage",
      inputs: { image: name },
    };
    (nodes["6"] as { inputs: Record<string, unknown> }).inputs[
      `ref_images.ref_image_${index}`
    ] = [loadId, 0];
  });

  videos.forEach((name, index) => {
    const videoId = String(200 + index);
    nodes[videoId] = {
      class_type: "VHS_LoadVideo",
      inputs: {
        video: name,
        force_rate: 24,
        custom_width: width,
        custom_height: height,
        frame_load_cap: 0,
        skip_first_frames: 0,
        select_every_nth: 1,
        format: "None",
      },
    };
    (nodes["6"] as { inputs: Record<string, unknown> }).inputs[
      `ref_videos.ref_video_${index}`
    ] = [videoId, 0];
    if (req.productionMode !== "storyboard")
      (nodes["6"] as { inputs: Record<string, unknown> }).inputs[
        `ref_video_audios.ref_video_audio_${index}`
      ] = [videoId, 2];
  });

  audios.forEach((name, index) => {
    const audioId = String(300 + index);
    nodes[audioId] = {
      class_type: "LoadAudio",
      inputs: { audio: name },
    };
    (nodes["6"] as { inputs: Record<string, unknown> }).inputs[
      `ref_audios.ref_audio_${index}`
    ] = [audioId, 0];
  });

  if (useAudioDrive) {
    nodes["20"] = {
      class_type: "VRGDG_MiniMaxH3AudioDrive",
      inputs: {
        av_latent: ["6", 1],
        source_audio: ["300", 0],
        audio_vae: ["4", 0],
      },
    };
    (nodes["11"] as { inputs: Record<string, unknown> }).inputs.latent_image = ["20", 0];
    (nodes["14"] as { inputs: Record<string, unknown> }).inputs.audio = ["20", 1];
  }

  if (req.generateAudio === false) {
    delete nodes["13"];
    const videoNode = nodes["14"] as { inputs: Record<string, unknown> };
    delete videoNode.inputs.audio;
  }

  return {
    prompt: nodes,
    meta: {
      modelFile: unetName,
      steps,
      width,
      height,
      turbo: !!profile || usePika,
      mode: "ref2v",
      audioDrive: useAudioDrive,
    },
  };
}

export function buildYuE2Music(
  req: GenerateImageRequest,
  coverAudio?: string,
): BuiltWorkflow {
  const seed = req.seed ?? Math.floor(Math.random() * 2 ** 32);
  const style = String(req.musicStyle ?? req.prompt ?? "").trim();
  const lyrics = String(req.lyrics ?? "").trim();
  const maxDuration = Math.max(8, Math.min(600, Number(req.maxDuration ?? req.duration ?? 120)));
  const isCover = req.mode === "cover";
  if (isCover && !coverAudio) throw new Error("cover requires an audio reference");
  const cot = req.cot === "full" || req.cot === "melody" ? req.cot : "off";
  const prompt: Record<string, unknown> = {
    "1": {
      class_type: "CheckpointLoaderSimple",
      inputs: { ckpt_name: "yue2_3b_int8_convrot.safetensors" },
    },
    "2": {
      class_type: "YuE2GenerateMusic",
      inputs: {
        clip: ["1", 1],
        style,
        lyrics,
        abc: req.abc ?? "",
        seed,
        mode: cot === "melody" ? "melody" : "full",
        max_duration: maxDuration,
        temperature: 1,
        top_p: 0.95,
        top_k: 100,
        repetition_penalty: 1.2,
      },
    },
    "3": {
      class_type: "ConditioningZeroOut",
      inputs: { conditioning: ["2", 0] },
    },
    "4": {
      class_type: "EmptyYuE2LatentAudio",
      inputs: { seconds: maxDuration, batch_size: 1 },
    },
    "5": {
      class_type: "KSampler",
      inputs: {
        model: ["1", 0],
        positive: ["2", 0],
        negative: ["3", 0],
        latent_image: ["4", 0],
        seed,
        steps: Math.max(4, Math.min(64, Math.round(req.steps ?? 32))),
        cfg: 1,
        sampler_name: "dpm_2",
        scheduler: "sgm_uniform",
        denoise: 1,
      },
    },
    "6": {
      class_type: "VAEDecodeAudio",
      inputs: { samples: ["5", 0], vae: ["1", 2] },
    },
    "7": {
      class_type: "SaveAudio",
      inputs: { audio: ["6", 0], filename_prefix: "audio/yue2" },
    },
  };

  if (isCover) {
    prompt["8"] = {
      class_type: "LoadAudio",
      inputs: { audio: coverAudio },
    };
    prompt["9"] = {
      class_type: "AudioEncoderLoader",
      inputs: { audio_encoder_name: "sheetsage2_bf16.safetensors" },
    };
    prompt["10"] = {
      class_type: "SheetSage2AudioToABC",
      inputs: {
        audio_encoder: ["9", 0],
        audio: ["8", 0],
        mode: "melody",
      },
    };
    const musicInputs = (prompt["2"] as { inputs: Record<string, unknown> }).inputs;
    musicInputs.abc = ["10", 0];
    musicInputs.mode = "melody";
  } else if (cot !== "off") {
    prompt["8"] = {
      class_type: "YuE2GenerateABC",
      inputs: {
        clip: ["1", 1],
        style,
        lyrics,
        seed,
        mode: cot === "melody" ? "melody" : "full",
        max_abc_tokens: 8192,
        temperature: 0.7,
        top_p: 0.9,
        top_k: 30,
        repetition_penalty: 1.005,
        penalty_window: 100,
      },
    };
    (prompt["2"] as { inputs: Record<string, unknown> }).inputs.abc = ["8", 0];
  }

  return {
    prompt,
    meta: {
      modelFile: "yue2_3b_int8_convrot.safetensors",
      steps: Math.max(4, Math.min(64, Math.round(req.steps ?? 32))),
      width: 0,
      height: 0,
      turbo: false,
      mode: req.mode === "cover" ? "cover" : "t2m",
    },
  };
}

export function buildH3Video(
  req: GenerateImageRequest,
  firstFrameName?: string,
  lastFrameName?: string,
): BuiltWorkflow {
  const width = snap(req.width ?? 864, 32);
  const height = snap(req.height ?? 480, 32);
  const timing = resolveH3VideoTiming(req.duration, req.fps);
  const length = timing.generatedFrames;
  const fps = timing.nativeFps;
  const usePika = req.workflowId === "h3-pika";
  const profile = resolveH3Profile(req.h3Profile, "fl");
  const steps = profile?.steps ?? Math.max(4, Math.min(20, req.steps ?? (usePika ? 6 : 8)));
  const seed = req.seed ?? Math.floor(Math.random() * 2 ** 32);
  const h3UnetOverride = req.h3Unet?.trim();
  const unetName = h3UnetOverride || (req.h3Nsfw ? H3_NSFW_UNET : H3_UNET);
  const clipName = H3_CLIP;
  const loraStrength = 1.0;
  const prompt: Record<string, unknown> = {
    "1": {
      class_type: "UNETLoader",
      inputs: { unet_name: unetName, weight_dtype: "default" },
    },
    "2": {
      class_type: "CLIPLoader",
      inputs: {
        clip_name: clipName,
        type: "minimax",
        device: "default",
      },
    },
    "3": {
      class_type: "VAELoader",
      inputs: { vae_name: H3_VIDEO_VAE },
    },
    "4": {
      class_type: "VAELoader",
      inputs: { vae_name: H3_AUDIO_VAE },
    },
    "5": {
      class_type: "LoraLoaderModelOnly",
      inputs: {
        model: ["1", 0],
        lora_name: profile?.lora ?? (usePika ? PIKA_H3_FL2V_LORA : H3_LORA),
        strength_model: loraStrength,
      },
    },
    "6": {
      class_type: "MiniMaxH3MemoryEfficientSageAttentionPatch",
      inputs: { model: ["5", 0] },
    },
    "7": {
      class_type: "MiniMaxH3SigmaShift",
      inputs: {
        model: ["6", 0],
        shift_video: profile?.shiftVideo ?? 12.0,
        shift_audio: 3.0,
      },
    },
    "8": {
      class_type: "MiniMaxH3ImageToVideo",
      inputs: {
        clip: ["2", 0],
        vae: ["3", 0],
        prompt: req.negativePrompt?.trim()
          ? `${normalizeSimpleMentions(req.prompt)}\nAvoid: ${req.negativePrompt.trim()}`
          : normalizeSimpleMentions(req.prompt),
        width,
        height,
        length,
      },
    },
    "9": {
      class_type: "RandomNoise",
      inputs: { noise_seed: seed },
    },
    "10": {
      class_type: "KSamplerSelect",
      inputs: { sampler_name: profile?.sampler ?? (usePika ? "res_multistep" : "euler") },
    },
    "11": {
      class_type: "BasicScheduler",
      inputs: {
        model: ["7", 0],
        scheduler: profile?.scheduler ?? (usePika ? "simple" : "beta"),
        steps,
        denoise: 1.0,
      },
    },
    "12": {
      class_type: "BasicGuider",
      inputs: { model: ["7", 0], conditioning: ["8", 0] },
    },
    "13": {
      class_type: "SamplerCustomAdvanced",
      inputs: {
        noise: ["9", 0],
        guider: ["12", 0],
        sampler: ["10", 0],
        sigmas: ["11", 0],
        latent_image: ["8", 1],
      },
    },
    "14": {
      class_type: "VAEDecodeTiled",
      inputs: {
        samples: ["13", 0],
        vae: ["3", 0],
        tile_size: 512,
        overlap: 64,
        temporal_size: 64,
        temporal_overlap: 8,
      },
    },
    "15": {
      class_type: "VAEDecodeAudio",
      inputs: { samples: ["13", 0], vae: ["4", 0] },
    },
    "16": {
      class_type: "CreateVideo",
      inputs: {
        images: ["14", 0],
        audio: ["15", 0],
        fps,
        bit_depth: 8,
      },
    },
    "17": {
      class_type: "SaveVideo",
      inputs: {
        video: ["16", 0],
        filename_prefix: "daguahub/h3-video",
        format: "auto",
        codec: "auto",
      },
    },
  };

  if (profile?.manualSigmas) prompt["11"] = { class_type: "ManualSigmas", inputs: { sigmas: profile.manualSigmas } };

  if (firstFrameName) {
    prompt["20"] = {
      class_type: "LoadImage",
      inputs: { image: firstFrameName },
    };
    prompt["21"] = {
      class_type: "ImageScale",
      inputs: {
        image: ["20", 0],
        upscale_method: "lanczos",
        width,
        height,
        crop: "center",
      },
    };
    (prompt["8"] as { inputs: Record<string, unknown> }).inputs.first_frame = [
      "21",
      0,
    ];
  }

  if (lastFrameName) {
    prompt["22"] = {
      class_type: "LoadImage",
      inputs: { image: lastFrameName },
    };
    prompt["23"] = {
      class_type: "ImageScale",
      inputs: {
        image: ["22", 0],
        upscale_method: "lanczos",
        width,
        height,
        crop: "center",
      },
    };
    (prompt["8"] as { inputs: Record<string, unknown> }).inputs.last_frame = [
      "23",
      0,
    ];
  }

  if (req.generateAudio === false) {
    delete prompt["15"];
    const videoNode = prompt["16"] as { inputs: Record<string, unknown> };
    delete videoNode.inputs.audio;
  }

  return {
    prompt,
    meta: {
      modelFile: unetName,
      steps,
      width,
      height,
      turbo: true,
      mode: firstFrameName || lastFrameName ? "i2v" : "t2v",
      ...(lastFrameName ? { frameChain: true } : {}),
    },
  };
}
