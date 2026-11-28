import { describe, expect, it } from "vitest";
import { compileDirectorVideoPrompt, inspectDirectorShot, type DirectorVideoReference } from "./directorVideoPrompt.js";
import { applyStoryboardPolicy } from "./storyboardPolicy.js";

const frame: DirectorVideoReference = { kind: "frame", description: "opening" };
const defaults = { visual: "The woman sits on the upturned paw beside the broken window.", style: "Live-action.", identities: "", scene: "", videoCount: 0 };
describe("director H3 compilation and preflight", () => {
  it("uses a first-frame instruction and three fields, keeping all generated audio disabled", () => {
    const prompt = compileDirectorVideoPrompt({ ...defaults, references: [frame] });
    expect(prompt.startsWith("For the target video, at 0.00 seconds")).toBe(true);
    expect(prompt).toContain("integrated_multimodal_description: [Shot 1]");
    const request = applyStoryboardPolicy({ prompt, mode: "i2v", productionMode: "storyboard", generateAudio: true });
    expect(request.generateAudio).toBe(false);
    expect(request.prompt.split("overall_soundscape:")[1]).toBe(" N/A\n\nnon_diegetic_music: N/A");
    expect(request.prompt.indexOf("No subtitles")).toBeLessThan(request.prompt.indexOf("overall_soundscape:"));
    expect(applyStoryboardPolicy(request)).toEqual(request);
  });
  it("binds real slots and partially preserves scenes so breaking glass is allowed", () => {
    const prompt = compileDirectorVideoPrompt({ ...defaults, videoCount: 1, references: [frame,
      { kind: "identity", description: "blue-eyed cream cat" }, { kind: "scene", description: "office with a window" }] });
    const fields = [...prompt.matchAll(/^(\w+):/gm)].map(match => match[1]);
    expect(fields).toEqual(["subject_definitions", "summary", "retention_analysis", "detailed_description", "overall_soundscape", "non_diegetic_music"]);
    expect(prompt).toContain("<Subject 1> is the character identity and clothing referenced in <Picture 2>");
    expect(prompt).toContain("<Subject 2>: partially_preserved");
    expect(prompt).toContain("<Video 1>: weak_reference");
    expect(prompt).not.toContain("<Audio"); expect(prompt).not.toContain("<Picture 4>");
    const request = applyStoryboardPolicy({ prompt, mode: "ref2v", productionMode: "storyboard" });
    expect(request.prompt.endsWith("overall_soundscape: N/A\n\nnon_diegetic_music: N/A")).toBe(true);
  });
  it("rejects dangling references and native dialogue instead of sending them to the GPU", () => {
    for (const visual of ["Use <Picture 3>", "Use Picture 0", "Use <Video 1>", "Use <Audio 1>", "Use <Subject 2>", "she says <d>[Chinese] 回家</d>", "overall_soundscape: talking"])
      expect(() => compileDirectorVideoPrompt({ ...defaults, visual, references: [frame] })).toThrow();
  });
  it("rebuilds semantic mapping for each shot and accepts fewer than nine references", () => {
    const shotA = compileDirectorVideoPrompt({ ...defaults, references: [frame, { kind: "identity", description: "cat" }, { kind: "scene", description: "office" }] });
    const shotB = compileDirectorVideoPrompt({ ...defaults, references: [frame, { kind: "scene", description: "office" }] });
    expect(shotA).toContain("<Subject 2> is the environment");
    expect(shotB).toContain("<Subject 1> is the environment");
    expect(shotB).not.toContain("<Subject 2>");
  });
  it("groups multiple photos of one stable character into one subject", () => {
    const prompt = compileDirectorVideoPrompt({ ...defaults, references: [frame,
      { kind: "identity", entities: [{ key: "hero", description: "East Asian woman" }], description: "woman front" },
      { kind: "identity", entities: [{ key: "hero", description: "East Asian woman" }], description: "woman side" },
      { kind: "identity", entities: [{ key: "cat", description: "cream cat" }], description: "cat" }] });
    expect(prompt).toContain("<Subject 1> is the character identity and clothing referenced in <Picture 2>, <Picture 3>");
    expect(prompt).not.toContain("<Subject 3>");
    expect(prompt).toContain("<Subject 2> is the character");
    expect(prompt.match(/<Subject 1>: fully_preserved/g)).toHaveLength(1);
  });
  it("defines different people in a shared photo as separate subjects", () => {
    const prompt = compileDirectorVideoPrompt({ ...defaults, references: [frame,
      { kind: "identity", description: "two people", entities: [{ key: "hero", description: "black-haired woman on left" }, { key: "coworker", description: "blonde woman on right" }] }] });
    expect(prompt).toContain("<Subject 1> is the character identity and clothing referenced in <Picture 2>: black-haired woman on left");
    expect(prompt).toContain("<Subject 2> is the character identity and clothing referenced in <Picture 2>: blonde woman on right");
    expect(prompt.match(/is the character identity/g)).toHaveLength(2);
  });
  it("normalizes aliases before checking and validates other user-controlled descriptions", () => {
    expect(compileDirectorVideoPrompt({ ...defaults, visual: "Start from @图片1", references: [frame] })).toContain("Start from <Picture 1>");
    const prompt = compileDirectorVideoPrompt({ ...defaults, identities: "Identity from @图片2", scene: "Scene follows @图片1", references: [frame, { kind: "identity", description: "Cat from @图片2" }] });
    expect(prompt).toContain("Identity from <Picture 2>");
    expect(prompt).toContain("Cat from <Picture 2>");
    expect(prompt).not.toContain("@图片");
    expect(() => compileDirectorVideoPrompt({ ...defaults, visual: "Follow @视频1", references: [frame] })).toThrow("对应素材");
    expect(() => compileDirectorVideoPrompt({ ...defaults, identities: "<d>说话</d>", references: [frame] })).toThrow("对白");
    expect(() => compileDirectorVideoPrompt({ ...defaults, scene: "overall_soundscape: dialogue", references: [frame] })).toThrow("H3 字段");
  });
  it("injects native dialogue and real sound fields only when audio is supplied", () => {
    const prompt = compileDirectorVideoPrompt({ ...defaults, references: [frame], audio: { dialogue: "你准备好了吗？", soundscape: "rain on the window", music: "soft piano" } });
    expect(prompt).toContain("<d>[Chinese] 你准备好了吗？</d>");
    expect(prompt).toContain("overall_soundscape: rain on the window");
    expect(prompt).toContain("non_diegetic_music: soft piano");
    expect(prompt).toContain("Dialogue pacing:");
    expect(prompt).not.toContain("overall_soundscape: N/A");
    const silent = compileDirectorVideoPrompt({ ...defaults, references: [frame] });
    expect(silent).toContain("overall_soundscape: N/A");
    expect(silent).not.toContain("<d>");
    expect(silent).not.toContain("Dialogue pacing:");
  });
  it("warns about difficult geometry and Chinese without deleting negation, changing actions or capping cast", () => {
    const shot = { index: 7, duration: 2, promptVideo: "女主坐在猫爪上，掌心朝上，不要多余肢体", characters: ["a", "b", "c"] };
    const issues = inspectDirectorShot(shot);
    expect(issues.every(issue => issue.level === "warning")).toBe(true);
    expect(issues.some(issue => issue.message.includes("头爪比例"))).toBe(true);
    expect(compileDirectorVideoPrompt({ ...defaults, visual: shot.promptVideo, references: [frame] })).toContain(shot.promptVideo);
    expect(inspectDirectorShot({ ...shot, duration: .8 }).some(issue => issue.level === "error")).toBe(true);
  });
});
