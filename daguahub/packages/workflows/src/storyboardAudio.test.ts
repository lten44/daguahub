import { describe, expect, it } from "vitest";
import { applyStoryboardPolicy } from "@daguahub/core";
import { buildH3ReferenceVideo, buildH3Video } from "./index.js";

describe("storyboard videos contain no model-generated audio track", () => {
  it("removes audio decoding and mux inputs from both video paths", () => {
    for (const mode of ["i2v", "ref2v"] as const) {
      const request = applyStoryboardPolicy({ productionMode: "storyboard", mode, prompt: "Cat approaches a window",
        generateAudio: true, workflowId: mode === "i2v" ? "h3-pika" : "h3-pika-ref" });
      const built = mode === "i2v" ? buildH3Video(request, "frame.png")
        : buildH3ReferenceVideo(request, { images: ["cat.png", "office.png"] });
      const nodes = Object.values(built.prompt);
      expect(nodes.some(node => typeof node === "object" && node !== null && "class_type" in node && node.class_type === "VAEDecodeAudio")).toBe(false);
      const mux = nodes.find(node => typeof node === "object" && node !== null && "class_type" in node && node.class_type === "CreateVideo");
      expect(mux).toBeDefined();
      expect(mux).toHaveProperty("inputs.fps", 24);
      expect(mux).not.toHaveProperty("inputs.audio");
    }
  });
  it("isolates sound from continuity video inputs while preserving normal canvas references", () => {
    const base = { mode: "ref2v" as const, prompt: "Continue motion", workflowId: "h3-pika-ref" };
    const media = { images: ["cat.png"], videos: ["previous-with-dialogue.mp4"] };
    const storyboard = buildH3ReferenceVideo(applyStoryboardPolicy({ ...base, productionMode: "storyboard" }), media);
    expect(storyboard.prompt["6"]).toMatchObject({ inputs: { "ref_videos.ref_video_0": ["200", 0] } });
    expect(storyboard.prompt["6"]).not.toMatchObject({ inputs: { "ref_video_audios.ref_video_audio_0": expect.anything() } });
    const normal = buildH3ReferenceVideo(base, media);
    expect(normal.prompt["6"]).toMatchObject({ inputs: { "ref_video_audios.ref_video_audio_0": ["200", 2] } });
  });
  it("rejects an explicit audio reference in director footage", () => {
    expect(() => buildH3ReferenceVideo({ mode: "ref2v", prompt: "Cat", productionMode: "storyboard" },
      { images: ["cat.png"], audios: ["dialogue.wav"] })).toThrow("独立声轨");
  });
});
