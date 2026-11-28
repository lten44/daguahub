import { describe, it, expect } from "vitest";
import type { HubModel, ModelRecommendation } from "@daguahub/core";
import { recommendModels } from "./recommend.js";

function model(overrides: Partial<HubModel>): HubModel {
  return {
    id: "m",
    name: "模型",
    vendor: "测试",
    kind: "checkpoint",
    tasks: ["image"],
    repo: "owner/name",
    relativePath: "checkpoints/x.safetensors",
    sizeGiB: 4,
    minVramGiB: 8,
    license: "Apache-2.0",
    note: "",
    runtime: "comfyui",
    ...overrides,
  };
}

describe("recommendModels", () => {
  it("显存足够时标 smooth", () => {
    const result = recommendModels({ vramMiB: 24 * 1024 }, [model({ minVramGiB: 8 })]);
    expect(result.models[0].status).toBe("smooth");
    expect(result.tier).toBe("ultra");
  });

  it("刚好卡线标 degraded", () => {
    const result = recommendModels({ vramMiB: 8 * 1024 }, [model({ minVramGiB: 8 })]);
    expect(result.models[0].status).toBe("degraded");
    expect(result.models[0].reason).toContain("int8");
  });

  it("显存不足标 unsupported 并说明差多少", () => {
    const result = recommendModels({ vramMiB: 6 * 1024 }, [model({ minVramGiB: 8 })]);
    expect(result.models[0].status).toBe("unsupported");
    expect(result.models[0].reason).toContain("8GB");
  });

  it("无独显（0 显存）全部不支持", () => {
    const result = recommendModels({ vramMiB: 0 }, [model({ minVramGiB: 8 })]);
    expect(result.models[0].status).toBe("unsupported");
    expect(result.tier).toBe("cpu");
  });

  it("多个模型各自独立判断", () => {
    const result = recommendModels({ vramMiB: 12 * 1024 }, [
      model({ id: "a", minVramGiB: 8 }),
      model({ id: "b", minVramGiB: 12 }),
      model({ id: "c", minVramGiB: 24 }),
    ]);
    expect(result.models.map((item: ModelRecommendation) => item.status)).toEqual(["smooth", "degraded", "unsupported"]);
  });
});
