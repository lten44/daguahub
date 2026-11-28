import type { FastifyInstance } from "fastify";
import type { DatabaseSync } from "node:sqlite";
import { HUB_MODELS } from "../modelHubCatalog.js";
import { detectHardware } from "../extensions/modelHub.js";
import { recommendModels } from "./recommend.js";
import { createDownloadManager } from "./downloads.js";
import { registerModelRoots } from "./roots.js";
import { registerBundles } from "./bundles.js";
import { detectGpu, recommendTier, type GpuTier } from "../system/gpu.js";

export interface ModelHubExtrasOptions {
  modelsDir: string;
  /** 便携版 ComfyUI 主程序目录，采纳模型时写 extra_model_paths.yaml 用。 */
  comfyAppDir: string;
  db: DatabaseSync;
}

/** 模型中心 2.0：推荐徽章 + 下载队列 + 多路径复用 + 装机档位勾选安装。只增不改旧 /api/model-hub。 */
export function registerModelHubExtras(app: FastifyInstance, options: ModelHubExtrasOptions): void {
  const manager = createDownloadManager(options.modelsDir);
  registerModelRoots(app, options.db, { modelsDir: options.modelsDir, comfyAppDir: options.comfyAppDir });

  // nvidia-smi 一次约 200ms，档位判定缓存一分钟，避免每次开模型中心都去敲显卡。
  let tierCache: { at: number; tier: GpuTier } | null = null;
  async function currentTier(): Promise<GpuTier> {
    if (tierCache && Date.now() - tierCache.at < 60_000) return tierCache.tier;
    const gpu = await detectGpu();
    const tier: GpuTier = gpu ? recommendTier(gpu.vramGb).tier : "cloud";
    tierCache = { at: Date.now(), tier };
    return tier;
  }
  registerBundles(app, { modelsDir: options.modelsDir, manager, recommendTier: currentTier });

  app.get("/api/model-hub/recommend", async () => {
    const hardware = detectHardware();
    return recommendModels(hardware, HUB_MODELS);
  });

  app.get("/api/model-hub/downloads", async () => ({ items: manager.list() }));

  app.post("/api/model-hub/downloads", async (request, reply) => {
    const body = (request.body ?? {}) as { modelId?: string; url?: string; targetDir?: string };
    if (!body.modelId || typeof body.modelId !== "string") {
      reply.code(400);
      return { error: "modelId 必填" };
    }
    try {
      return { item: manager.enqueue({ modelId: body.modelId, url: body.url, targetDir: body.targetDir }) };
    } catch (err) {
      reply.code(400);
      return { error: err instanceof Error ? err.message : String(err) };
    }
  });

  app.get("/api/model-hub/downloads/:id", async (request, reply) => {
    const { id } = request.params as { id: string };
    const item = manager.get(id);
    if (!item) {
      reply.code(404);
      return { error: "下载任务不存在" };
    }
    return { item };
  });

  app.delete("/api/model-hub/downloads/:id", async (request, reply) => {
    const { id } = request.params as { id: string };
    const item = manager.cancel(id);
    if (!item) {
      reply.code(404);
      return { error: "下载任务不存在" };
    }
    return { item };
  });

  app.post("/api/model-hub/downloads/:id/retry", async (request, reply) => {
    const { id } = request.params as { id: string };
    const item = manager.retry(id);
    if (!item) {
      reply.code(404);
      return { error: "下载任务不存在" };
    }
    return { item };
  });
}
