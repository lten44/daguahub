import type { HubModel } from "../modelHubCatalog.js";
import type { HardwareSummary } from "../extensions/modelHub.js";
import { hardwareTier, type HardwareTier } from "../extensions/modelHub.js";
import type { ModelRecommendation, ModelRecommendResult, ModelRecommendStatus } from "@daguahub/core";

type RecommendResult = ModelRecommendResult;
type RecommendStatus = ModelRecommendStatus;

/**
 * 按本机显存给每个模型打三态徽章。
 * 规则（写死在这里，便于单测；将来要调只改这一处）：
 *  - 显存 < 模型 minVram → unsupported
 *  - minVram ≤ 显存 < minVram * 1.15 → degraded（能跑但要降档/更慢）
 *  - 否则 smooth
 * 纯函数，不读硬件、不碰磁盘。
 */
export function recommendModels(hardware: Pick<HardwareSummary, "vramMiB">, models: HubModel[]): RecommendResult {
  const vramMiB = Math.max(0, Math.round(hardware.vramMiB));
  const tier = hardwareTier(vramMiB);
  const list: ModelRecommendation[] = models.map(model => {
    const need = Math.round(model.minVramGiB * 1024);
    let status: RecommendStatus = "smooth";
    let reason = `显存 ${model.minVramGiB}GB 起，本机 ${(vramMiB / 1024).toFixed(1)}GB，可流畅运行`;
    if (vramMiB < need) {
      status = "unsupported";
      reason = `需要 ${model.minVramGiB}GB 显存，本机只有 ${(vramMiB / 1024).toFixed(1)}GB`;
    } else if (vramMiB < Math.round(need * 1.15)) {
      status = "degraded";
      reason = `刚好够 ${model.minVramGiB}GB，建议用 int8 / 半分辨率预览`;
    }
    return {
      id: model.id,
      name: model.name,
      vendor: model.vendor,
      kind: model.kind,
      runtime: model.runtime,
      sizeGiB: model.sizeGiB,
      minVramGiB: model.minVramGiB,
      license: model.license,
      status,
      reason,
    };
  });
  return { tier, vramMiB, models: list };
}
