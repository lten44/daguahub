import { describe, expect, it } from "vitest";
import { miniMaxImageIssue } from "@daguahub/core";
import { buildMiniMaxImage } from "./index.js";

describe("MiniMax image verified delivery contract", () => {
  it("preserves native 4096 text output without a resize node and keeps editing constrained", () => {
    const request = { prompt: "one blue teapot", mode: "t2i" as const, width: 4096, height: 4096 };
    expect(miniMaxImageIssue(request)).toBeUndefined();
    const built = buildMiniMaxImage(request);
    expect(built.meta).toMatchObject({ width: 4096, height: 4096 });
    expect(built.prompt["4"]).toHaveProperty("inputs.width", 4096);
    expect(built.prompt["8"]).toHaveProperty("inputs.images", ["7", 0]);
    expect(miniMaxImageIssue({ ...request, mode: "i2i", referenceImageUrls: ["a.png"] })).toContain("仅开放");
  });
  it("uses formal conditioning latent and dedicated image VAE for one 6-step image", () => {
    const { prompt, meta } = buildMiniMaxImage({ prompt: "one blue teapot", mode: "t2i", width: 1024, height: 1024, seed: 112711 });
    expect(prompt["4"]).toEqual({ class_type: "MiniMaxH3ImageConditioning", inputs: {
      clip: ["2", 0], vae: ["3", 0], prompt: "one blue teapot", width: 1024, height: 1024,
    } });
    expect(prompt["6"]).toMatchObject({ inputs: { latent_image: ["4", 1], positive: ["4", 0], negative: ["5", 0],
      cfg: 1, steps: 6, seed: 112711, sampler_name: "euler", scheduler: "simple" } });
    expect(prompt["3"]).toHaveProperty("inputs.vae_name", "minimax_h3_image_vae_fp16.safetensors");
    expect(meta).toMatchObject({ steps: 6, width: 1024, height: 1024, mode: "t2i" });
    expect(Object.values(prompt).some(node => (node as { class_type: string }).class_type === "ModelSamplingH3")).toBe(false);
  });
  it("keeps the one reference intact and maps its visible ordinal to the formal image input", () => {
    const { prompt, meta } = buildMiniMaxImage({ prompt: "keep @图片1 shape, turn it green", mode: "i2i", seed: 2 }, ["teapot.png"]);
    expect(prompt["9"]).toEqual({ class_type: "LoadImage", inputs: { image: "teapot.png" } });
    expect(prompt["4"]).toHaveProperty(["inputs", "images.image_1"], ["9", 0]);
    expect(prompt["4"]).toHaveProperty("inputs.prompt", "keep <Picture 1> shape, turn it green");
    expect(meta).toMatchObject({ width: 2048, height: 2048, mode: "i2i" });
    expect(() => buildMiniMaxImage({ prompt: "edit", mode: "i2i" }, ["a.png", "b.png"])).toThrow("1张参考图");
    expect(() => buildMiniMaxImage({ prompt: "edit", mode: "i2i" }, [])).toThrow("1张参考图");
  });
  it("rejects unverified settings instead of changing models or silently dropping inputs", () => {
    const edit = { prompt: "edit", mode: "i2i" as const, referenceImageUrls: ["a.png"] };
    expect(miniMaxImageIssue({ ...edit, width: 1024, height: 1024 })).toContain("画质尚未通过");
    expect(miniMaxImageIssue({ prompt: "test", width: 1536, height: 1024 })).toContain("已实测");
    expect(miniMaxImageIssue({ ...edit, n: 2 })).toContain("1张");
    expect(miniMaxImageIssue({ ...edit, steps: 20 })).toContain("6步");
    expect(miniMaxImageIssue({ ...edit, maskImageUrl: "mask.png" })).toContain("遮罩");
    expect(miniMaxImageIssue({ ...edit, referenceAudioUrls: ["voice.wav"] })).toContain("声音");
    expect(miniMaxImageIssue({ ...edit, prompt: "edit @图片2" })).toContain("编号");
    expect(miniMaxImageIssue({ prompt: "test", referenceImageUrls: ["a.png"] })).toContain("切换单图编辑");
    expect(miniMaxImageIssue({ ...edit, referenceImageUrl: "a.png" })).toBeUndefined();
  });
});
