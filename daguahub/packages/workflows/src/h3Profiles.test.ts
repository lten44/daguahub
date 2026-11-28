import { describe, expect, it } from "vitest";
import { h3ProfileIds, type GenerateImageRequest } from "@daguahub/core";
import { buildH3Video, buildH3ReferenceVideo } from "./index.js";

describe("curated H3 adapter sampling contracts", () => {
  for (const id of h3ProfileIds) for (const mode of ["fl", "ref"] as const) {
    it(`${id} pairs ${mode} weights, shifts and sampler without losing reference inputs`, () => {
      const req: GenerateImageRequest = { prompt: "A woman blinks", h3Profile: id, steps: 20, generateAudio: false, productionMode: "storyboard", duration: 5 };
      const result = mode === "fl" ? buildH3Video(req, "first.png") : buildH3ReferenceVideo(req, { images: ["first.png", "identity.png"], videos: ["previous.mp4"] });
      const pika = id === "pika-official-6", steps = id === "lightx2v-4" ? 4 : pika ? 6 : 8;
      expect(result.meta.steps).toBe(steps);
      expect(result.prompt[mode === "fl" ? "5" : "18"]).toMatchObject({ inputs: { strength_model: 1, lora_name: expect.stringContaining(pika ? `${mode}2va_comfy` : `${mode}2v_turbo_${steps}step`) } });
      expect(result.prompt[mode === "fl" ? "7" : "19"]).toMatchObject({ inputs: { shift_video: !pika && mode === "fl" ? 6 : 12, shift_audio: 3 } });
      expect(result.prompt[mode === "fl" ? "10" : "8"]).toMatchObject({ inputs: { sampler_name: pika ? "lcm" : "euler" } });
      const sigma = result.prompt[mode === "fl" ? "11" : "9"];
      expect(sigma).toMatchObject(pika ? { class_type: "ManualSigmas", inputs: { sigmas: "1, 0.972972973, 0.923076923, 0.8, 0.571428571, 0.333333333, 0" } }
        : { class_type: "BasicScheduler", inputs: { model: [mode === "fl" ? "7" : "19", 0], scheduler: "simple", steps } });
      if (mode === "fl") expect(result.prompt["8"]).toMatchObject({ inputs: { first_frame: ["21", 0] } });
      else {
        expect(result.prompt["6"]).toMatchObject({ inputs: { "ref_images.ref_image_1": ["101", 0], "ref_videos.ref_video_0": ["200", 0] } });
        expect(result.prompt["6"]).not.toMatchObject({ inputs: { "ref_video_audios.ref_video_audio_0": expect.anything() } });
      }
      expect(result.prompt[mode === "fl" ? "16" : "14"]).not.toHaveProperty("inputs.audio");
    });
  }
  it("preserves existing saved configurations when no profile is selected", () => {
    expect(buildH3Video({ prompt: "Legacy", workflowId: "h3-pika" }).prompt["10"]).toMatchObject({ inputs: { sampler_name: "res_multistep" } });
    expect(buildH3ReferenceVideo({ prompt: "Legacy" }, { images: ["a.png"] }).prompt["18"]).toBeUndefined();
  });
});
