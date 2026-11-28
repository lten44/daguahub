import { describe, it, expect } from "vitest";
import { describeGpu, detectGpu, parseSmiOutput, recommendTier, type GpuRunner } from "./gpu.js";

describe("GPU 探测与分档", () => {
  it("解析 nvidia-smi 的 CSV 行", () => {
    expect(parseSmiOutput("NVIDIA GeForce RTX 4090, 24564\n")).toEqual({ name: "NVIDIA GeForce RTX 4090", vramGb: 24 });
  });

  it("多卡取显存最大的一张，名字里的逗号不被切断", () => {
    const stdout = ["NVIDIA GeForce RTX 3060, 12288", "NVIDIA GeForce RTX 4090, 24564", "Tesla, V100, 16384"].join("\n");
    expect(parseSmiOutput(stdout)).toEqual({ name: "NVIDIA GeForce RTX 4090", vramGb: 24 });
  });

  it("空输出与坏行返回 null，不抛", () => {
    expect(parseSmiOutput("")).toBeNull();
    expect(parseSmiOutput("no gpu here")).toBeNull();
    expect(parseSmiOutput("NVIDIA RTX 4090, n/a")).toBeNull();
  });

  it("按显存落到四档", () => {
    expect(recommendTier(24).label).toBe("高阶档");
    expect(recommendTier(16).label).toBe("标准档");
    expect(recommendTier(8).label).toBe("轻量档");
    expect(recommendTier(3).label).toBe("仅云端档");
    expect(recommendTier(0).tier).toBe("cloud");
  });

  it("nvidia-smi 不存在时 detectGpu 返回 null（纯云端也能出片）", async () => {
    const runner: GpuRunner = async () => ({ code: 1, stdout: "", stderr: "not found" });
    expect(await detectGpu(runner)).toBeNull();
    const throwing: GpuRunner = async () => { throw new Error("EPERM"); };
    expect(await detectGpu(throwing)).toBeNull();
  });

  it("探测到显卡时把档位写进一句话摘要", async () => {
    const runner: GpuRunner = async () => ({ code: 0, stdout: "NVIDIA GeForce RTX 4070, 12282", stderr: "" });
    const gpu = await detectGpu(runner);
    expect(gpu).not.toBeNull();
    const summary = describeGpu(gpu);
    expect(summary.status).toBe("ok");
    expect(summary.detail).toContain("RTX 4070");
    expect(summary.detail).toContain("标准档");
    expect(describeGpu(null).fix).toContain("仅云端档");
  });
});
