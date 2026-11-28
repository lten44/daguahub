import { describe, expect, it } from "vitest";
import { applyStoryboardPolicy } from "./storyboardPolicy.js";

describe("storyboard production policy", () => {
  it("silences video even if a node requests native audio", () => {
    for (const mode of ["t2v", "i2v", "ref2v"] as const) {
      const request = applyStoryboardPolicy({ prompt: "A cat opens a door", mode, productionMode: "storyboard", generateAudio: true });
      expect(request.generateAudio).toBe(false);
      expect(request.prompt).toContain("No subtitles");
      expect(request.prompt).toContain("separate, timed tracks");
      expect(applyStoryboardPolicy(request)).toEqual(request);
    }
  });
  it("adds clean-frame instructions to images without generating dialogue", () => {
    const request = applyStoryboardPolicy({ prompt: "Office", mode: "t2i", productionMode: "storyboard" });
    expect(request.prompt).toContain("must never be drawn");
  });
  it("does not silence generic videos or music generation", () => {
    const generic = { prompt: "A speaker", mode: "t2v" as const, generateAudio: true };
    expect(applyStoryboardPolicy(generic)).toBe(generic);
    const music = { prompt: "Piano", mode: "t2m" as const, productionMode: "storyboard" as const };
    expect(applyStoryboardPolicy(music)).toBe(music);
  });
  it("keeps native H3 audio when explicitly opted in, still forcing clean frames", () => {
    for (const mode of ["t2v", "i2v", "ref2v"] as const) {
      const request = applyStoryboardPolicy({ prompt: "A cat opens a door", mode, productionMode: "storyboard", generateAudio: true, nativeAudio: true });
      expect(request.generateAudio).toBe(true);
      expect(request.prompt).toContain("No subtitles");
      expect(request.prompt).not.toContain("Silent footage only");
      expect(applyStoryboardPolicy(request)).toEqual(request);
    }
  });
});
