import { describe, it, expect } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { BUNDLES, bundleViews, installedModelIds, installModels } from "./bundles.js";
import { createDownloadManager, modelTargetPath } from "./downloads.js";
import { HUB_MODELS } from "../modelHubCatalog.js";

function tmpModelsDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "dg-bundle-"));
}

const neverFetch = (async () => new Response("")) as unknown as typeof fetch;

// 入队的下载任务会在后台写 .part，删目录时可能撞上"刚新建的文件"。
// Linux 上这表现为 ENOTEMPTY（Windows 的 rmdir 更宽松，本地测不出来），所以重试几次。
async function cleanup(dir: string): Promise<void> {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
      return;
    } catch {
      await new Promise(resolve => setTimeout(resolve, 25));
    }
  }
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}

describe("装机档位与勾选安装", () => {
  it("四档各有一组，且只收 comfyui 运行时的模型", () => {
    expect(BUNDLES.map(bundle => bundle.tier)).toEqual(["cloud", "light", "standard", "high"]);
    const comfy = new Set(HUB_MODELS.filter(model => model.runtime === "comfyui").map(model => model.id));
    for (const bundle of BUNDLES) {
      for (const id of bundle.modelIds) {
        expect(comfy.has(id)).toBe(true);
      }
    }
    // 云端档不下载任何权重
    expect(BUNDLES[0].modelIds).toEqual([]);
  });

  it("档位视图算出总量、缺失量与推荐标记", () => {
    const views = bundleViews(new Set(["hub-sdxl-base"]), "standard");
    const standard = views.find(view => view.tier === "standard")!;
    expect(standard.recommended).toBe(true);
    expect(views.filter(view => view.recommended)).toHaveLength(1);
    // SDXL 6.94 + VAE 0.31 + LCM 0.13 + ESRGAN 0.06 = 7.44
    expect(standard.totalGiB).toBe(7.4);
    expect(standard.missingGiB).toBe(0.5);
    expect(standard.models.find(model => model.id === "hub-sdxl-base")!.installed).toBe(true);
    const cloud = views.find(view => view.tier === "cloud")!;
    expect(cloud.totalGiB).toBe(0);
    expect(cloud.models).toEqual([]);
  });

  it("已安装判定按「目标文件存在」，与下载队列同一路径算法", async () => {
    const dir = tmpModelsDir();
    const target = modelTargetPath("hub-sdxl-vae", dir);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, "x");
    const ids = installedModelIds(dir);
    expect(ids.has("hub-sdxl-vae")).toBe(true);
    expect(ids.has("hub-sdxl-base")).toBe(false);
    await cleanup(dir);
  });

  it("勾选安装：已装与重复的跳过，其余入队", async () => {
    const dir = tmpModelsDir();
    const installed = modelTargetPath("hub-sdxl-vae", dir);
    fs.mkdirSync(path.dirname(installed), { recursive: true });
    fs.writeFileSync(installed, "x");
    const manager = createDownloadManager(dir, { fetch: neverFetch });
    const result = installModels(manager, ["hub-sdxl-base", "hub-sdxl-vae", "hub-sdxl-base", "hub-nope"], { modelsDir: dir });
    expect(result.items.map(item => item.modelId)).toEqual(["hub-sdxl-base"]);
    expect(result.skipped).toEqual([
      { modelId: "hub-sdxl-vae", reason: "已安装" },
      { modelId: "hub-nope", reason: "未知模型" },
    ]);
    expect(manager.list()).toHaveLength(1);
    // 再勾一次同一个：已在队列里
    const again = installModels(manager, ["hub-sdxl-base"], { modelsDir: dir });
    expect(again.items).toHaveLength(0);
    expect(again.skipped[0].reason).toBe("已在下载队列");
    for (const item of manager.list()) manager.cancel(item.id);
    await cleanup(dir);
  });
});
