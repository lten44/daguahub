import { describe, expect, it } from "vitest";
import { buildQwenI2I, buildQwenInpaint } from "./index.js";

describe("Qwen masked repairs preserve the original outside the mask", () => {
  it("saves a composite over the original rather than the full VAE reconstruction", () => {
    const { prompt } = buildQwenInpaint({ prompt: "Replace the extra pink patches with white fur", mode: "i2i" }, "original.png", "mask.png");
    expect(prompt["20"]).toHaveProperty("inputs.image", "original.png");
    expect(prompt["21"]).toHaveProperty("inputs.channel", "red");
    expect(prompt["6"]).toHaveProperty("class_type", "TextEncodeQwenImage21");
    expect(prompt["6"]).toHaveProperty(["inputs", "images.image_1"], ["30", 0]);
    expect(prompt["8"]).toHaveProperty("inputs.latent_image", ["6", 2]);
    expect(prompt["22"]).toBeUndefined();
    expect(prompt["23"]).toEqual({
      class_type: "ImageCompositeMasked",
      inputs: { destination: ["20", 0], source: ["9", 0], mask: ["21", 0], x: 0, y: 0, resize_source: true },
    });
    expect(prompt["10"]).toHaveProperty("inputs.images", ["23", 0]);
  });
  it("retains additional identity references during a masked repair", () => {
    const { prompt } = buildQwenInpaint({ prompt: "@图片2 and <Picture 3> fix identity", mode: "i2i" }, "base.png", "mask.png", ["hero.png", "cat.png"]);
    expect(prompt["6"]).toMatchObject({ inputs: { prompt: "<image2> and <image3> fix identity", "images.image_2": ["50", 0], "images.image_3": ["51", 0] } });
    expect(prompt["40"]).toHaveProperty("inputs.image", "hero.png");
    expect(prompt["41"]).toHaveProperty("inputs.image", "cat.png");
  });
});

describe("Qwen 2.1 reference editing", () => {
  it("uses native 2.1 conditioning, indexed mentions and uncropped auxiliary references", () => {
    const { prompt, meta } = buildQwenI2I({ prompt: "@图片1 is the heroine; <Picture 2> is the cat; Picture 3 defines the pose", width: 576, height: 1024, mode: "i2i" }, ["hero.png", "cat.png", "square-pose.png"]);
    expect(prompt["6"]).toMatchObject({ class_type: "TextEncodeQwenImage21", inputs: {
      prompt: "<image1> is the heroine; <image2> is the cat; <image3> defines the pose",
      resolution: 0, "images.image_1": ["30", 0], "images.image_2": ["31", 0], "images.image_3": ["32", 0],
    } });
    expect(prompt["31"]).toEqual({ class_type: "ImageScaleToMaxDimension", inputs: { image: ["21", 0], upscale_method: "lanczos", largest_size: 1024 } });
    expect(prompt["32"]).toEqual({ class_type: "ImageScaleToMaxDimension", inputs: { image: ["22", 0], upscale_method: "lanczos", largest_size: 1024 } });
    expect(prompt["8"]).toMatchObject({ inputs: { positive: ["6", 0], negative: ["6", 1], latent_image: ["6", 2], cfg: 1 } });
    expect(meta).toMatchObject({ width: 576, height: 1024 });
  });
  it("repeats the native empty latent for a batch and reports 32 pixel alignment", () => {
    const { prompt, meta } = buildQwenI2I({ prompt: "edit", width: 577, height: 1009, n: 3 }, ["first.png"]);
    expect(meta).toMatchObject({ width: 576, height: 1024 });
    expect(prompt["11"]).toHaveProperty("inputs", { samples: ["6", 2], amount: 3 });
    expect(prompt["8"]).toHaveProperty("inputs.latent_image", ["11", 0]);
  });
});
