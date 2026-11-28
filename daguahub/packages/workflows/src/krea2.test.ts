import { describe, expect, it } from "vitest";
import { buildKrea2T2I } from "./index.js";

type Node = { class_type: string; inputs: Record<string, unknown> };

function node(prompt: Record<string, unknown>, id: string): Node {
  return prompt[id] as Node;
}

describe("buildKrea2T2I", () => {
  it("builds the native krea2 chain with the five-LoRA stack", () => {
    const built = buildKrea2T2I({
      prompt: "rainy neon portrait",
      width: 768,
      height: 1024,
      seed: 12345,
      modelId: "krea2-turbo",
    });
    const prompt = built.prompt;

    expect(node(prompt, "1").inputs.unet_name).toBe(
      "KREA\\krea2_turbo_int8_convrot.safetensors",
    );
    expect(node(prompt, "2").inputs).toMatchObject({
      clip_name: "KREA\\qwen3vl_4b_fp8_scaled.safetensors",
      type: "krea2",
    });
    expect(node(prompt, "3").inputs.vae_name).toBe(
      "KREA\\qwen_image_vae.safetensors",
    );
    expect(node(prompt, "6").class_type).toBe("ConditioningKrea2Rebalance");
    expect(node(prompt, "6").inputs.per_layer_weights).toBe(
      "1.0,1.0,1.0,1.0,1.0,1.0,1.0,2.5,5.0,1.1,4.0,1.0",
    );
    expect(node(prompt, "7").inputs).toMatchObject({
      width: 768,
      height: 1024,
      batch_size: 1,
    });

    const loras = ["8", "9", "10", "11", "12"].map((id) => node(prompt, id));
    expect(loras.every((entry) => entry.class_type === "LoraLoaderModelOnly")).toBe(
      true,
    );
    expect(loras.map((entry) => entry.inputs.strength_model)).toEqual([
      0.6, 0.6, 0.7, 0.5, 0.6,
    ]);
    expect(node(prompt, "13").inputs).toMatchObject({
      model: ["12", 0],
      positive: ["6", 0],
      negative: ["5", 0],
      seed: 12345,
      steps: 10,
      cfg: 1,
      sampler_name: "euler",
      scheduler: "simple",
    });
    expect(built.meta).toMatchObject({
      modelFile: "KREA\\krea2_turbo_int8_convrot.safetensors",
      steps: 10,
      width: 768,
      height: 1024,
      turbo: true,
      mode: "t2i",
    });
  });

  it("switches to BF16 and snaps dimensions and batch bounds", () => {
    const built = buildKrea2T2I({
      prompt: "portrait",
      width: 1001,
      height: 777,
      n: 9,
      steps: 99,
      modelId: "krea2-turbo-bf16",
    });
    expect(node(built.prompt, "1").inputs.unet_name).toBe(
      "KREA\\Krae2-Turbo-bf16.safetensors",
    );
    expect(node(built.prompt, "7").inputs).toMatchObject({
      width: 1008,
      height: 784,
      batch_size: 4,
    });
    expect(built.meta).toMatchObject({ steps: 30, width: 1008, height: 784 });
  });
});
