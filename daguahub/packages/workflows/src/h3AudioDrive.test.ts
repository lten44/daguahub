import { describe, expect, it } from "vitest";
import { buildH3ReferenceVideo } from "./index.js";

describe("H3 audio-driven dialogue video", () => {
  it("locks the source audio into the AV latent and reuses it for muxing", () => {
    const built = buildH3ReferenceVideo(
      { mode: "ref2v", prompt: "Lin Xia says <Audio 1>", workflowId: "h3-audio-drive" },
      { images: ["linxia.png"], audios: ["line.wav"] },
    );
    expect(built.prompt["300"]).toMatchObject({ class_type: "LoadAudio", inputs: { audio: "line.wav" } });
    expect(built.prompt["6"]).toMatchObject({
      inputs: { "ref_audios.ref_audio_0": ["300", 0] },
    });
    expect(built.prompt["20"]).toMatchObject({
      class_type: "VRGDG_MiniMaxH3AudioDrive",
      inputs: { av_latent: ["6", 1], source_audio: ["300", 0], audio_vae: ["4", 0] },
    });
    expect(built.prompt["11"]).toMatchObject({ inputs: { latent_image: ["20", 0] } });
    expect(built.prompt["14"]).toMatchObject({ inputs: { audio: ["20", 1] } });
  });

  it("requires an audio track", () => {
    expect(() => buildH3ReferenceVideo(
      { mode: "ref2v", prompt: "Lin Xia speaks", workflowId: "h3-audio-drive" },
      { images: ["linxia.png"] },
    )).toThrow("h3-audio-drive requires one reference audio track");
  });

  it("keeps the storyboard audio guard for normal video workflows", () => {
    expect(() => buildH3ReferenceVideo(
      { mode: "ref2v", prompt: "Lin Xia speaks", productionMode: "storyboard" },
      { images: ["linxia.png"], audios: ["line.wav"] },
    )).toThrow("独立声轨");
  });
});
