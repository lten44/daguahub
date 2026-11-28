import fs from "node:fs";
import type { FastifyInstance } from "fastify";
import { HUB_MODELS } from "../modelHubCatalog.js";
import { modelTargetPath, type DownloadManager } from "./downloads.js";
import type { GpuTier } from "../system/gpu.js";
import type { BundleInstallResult, BundleModelView, ModelBundleView } from "@daguahub/core";

/**
 * 装机档位 → 一组可勾选的模型。
 *
 * 只收 `runtime === "comfyui"` 的模型：llm/aixora 两个运行时后端还没接，
 * 「装完没处用」比「没得勾」更糟，所以这里根本不提供。
 */
export interface ModelBundle {
  tier: GpuTier;
  label: string;
  note: string;
  modelIds: string[];
}

export const BUNDLES: ModelBundle[] = [
  {
    tier: "cloud",
    label: "仅云端档",
    note: "不下载任何权重，出图出片全部走云端模型；显存小于 6GB 或没有独显时选它。",
    modelIds: [],
  },
  {
    tier: "light",
    label: "轻量档",
    note: "先让流程跑起来：SD1.5 + 放大模型，4GB 显存起步，出图快、风格偏旧。",
    modelIds: ["hub-sd15-pruned", "hub-sdxl-vae", "hub-realesrgan-x4"],
  },
  {
    tier: "standard",
    label: "标准档",
    note: "主力档：SDXL 写实通用，配 LCM-LoRA 能 4–8 步出图；8GB 显存够用。",
    modelIds: ["hub-sdxl-base", "hub-sdxl-vae", "hub-lcm-lora-sdxl", "hub-realesrgan-x4"],
  },
  {
    tier: "high",
    label: "高阶档",
    note: "画质档：Flux schnell 全家（含 T5 文本编码器），24GB 显存才舒服。",
    modelIds: ["hub-flux-schnell", "hub-t5xxl-fp8", "hub-clip-l", "hub-realesrgan-x4"],
  },
];

/** 一组档位视图：算出每个模型装没装、总共要下多少。纯函数，装没装由调用方查好传进来。 */
export function bundleViews(
  installedIds: ReadonlySet<string>,
  recommendedTier: GpuTier,
  bundles: ModelBundle[] = BUNDLES,
): ModelBundleView[] {
  return bundles.map(bundle => {
    const models = bundle.modelIds.flatMap(id => {
      const model = HUB_MODELS.find(entry => entry.id === id);
      if (!model) return [];
      return [{
        id: model.id,
        name: model.name,
        kind: model.kind,
        sizeGiB: model.sizeGiB ?? 0,
        installed: installedIds.has(model.id),
      }];
    });
    const totalGiB = round1(models.reduce((sum, model) => sum + model.sizeGiB, 0));
    const missingGiB = round1(models.filter(model => !model.installed).reduce((sum, model) => sum + model.sizeGiB, 0));
    return {
      tier: bundle.tier,
      label: bundle.label,
      note: bundle.note,
      recommended: bundle.tier === recommendedTier,
      totalGiB,
      missingGiB,
      models,
    };
  });
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

/** 已安装 = 目标文件在磁盘上存在。与下载队列用同一个路径算法。 */
export function installedModelIds(modelsDir: string, exists: (file: string) => boolean = fs.existsSync): Set<string> {
  const ids = new Set<string>();
  for (const model of HUB_MODELS) {
    try {
      if (exists(modelTargetPath(model.id, modelsDir))) ids.add(model.id);
    } catch {
      // 目录越界之类的问题不该把整个列表打挂，当成没装。
    }
  }
  return ids;
}

/** 勾选安装：只排队还没装、也没在队列里的；返回每个模型的下场（入队 / 跳过原因）。 */
export function installModels(
  manager: DownloadManager,
  modelIds: string[],
  options: { modelsDir: string; targetDir?: string; exists?: (file: string) => boolean },
): BundleInstallResult {
  const exists = options.exists ?? fs.existsSync;
  const base = options.targetDir ? options.targetDir : options.modelsDir;
  const active = new Set(manager.list().filter(item => item.status === "queued" || item.status === "running").map(item => item.modelId));
  const items: BundleInstallResult["items"] = [];
  const skipped: BundleInstallResult["skipped"] = [];
  for (const modelId of [...new Set(modelIds)]) {
    if (!HUB_MODELS.some(model => model.id === modelId)) {
      skipped.push({ modelId, reason: "未知模型" });
      continue;
    }
    if (exists(modelTargetPath(modelId, base))) {
      skipped.push({ modelId, reason: "已安装" });
      continue;
    }
    if (active.has(modelId)) {
      skipped.push({ modelId, reason: "已在下载队列" });
      continue;
    }
    const item = manager.enqueue({ modelId, targetDir: options.targetDir });
    active.add(modelId);
    items.push({ id: item.id, modelId: item.modelId, status: item.status });
  }
  return { items, skipped };
}

export function registerBundles(
  app: FastifyInstance,
  options: { modelsDir: string; manager: DownloadManager; recommendTier: () => GpuTier | Promise<GpuTier> },
): void {
  app.get("/api/model-hub/bundles", async () => {
    const tier = await options.recommendTier();
    return { tier, bundles: bundleViews(installedModelIds(options.modelsDir), tier) };
  });

  app.post("/api/model-hub/bundles/install", async (request, reply) => {
    const body = (request.body ?? {}) as { modelIds?: unknown; targetDir?: string };
    if (!Array.isArray(body.modelIds) || body.modelIds.length === 0) {
      reply.code(400);
      return { error: "modelIds 必填（数组，一次至少一个）" };
    }
    const modelIds = body.modelIds.filter((id): id is string => typeof id === "string" && id.trim().length > 0);
    if (modelIds.length === 0) {
      reply.code(400);
      return { error: "modelIds 里没有有效字符串" };
    }
    return installModels(options.manager, modelIds, { modelsDir: options.modelsDir, targetDir: body.targetDir });
  });
}
