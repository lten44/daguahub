import { expect, it } from "vitest";
import { storyboardCanvasPlan } from "./storyboardCanvasPlan";
import { defaultDirector } from "./directorApi";
it("retains square output, FPS, image workflow and role references in canvas drafts", () => {
  const shot = { index: 1, start: 0, end: 2, duration: 2, action: "cat at door", characters: ["cat"] };
  const director = { ...defaultDirector, width: 512, height: 512, fps: 30, h3Profile: "lightx2v-4" as const, imageWorkflow: "qwen-turbo" as const, style: "warm light",
    cast: [{ id: "cat", name: "cat", description: "blue collar", images: ["/api/assets/cat.png"] }] };
  const plan = storyboardCanvasPlan(shot, { shots: [shot], director });
  expect(plan.image).toMatchObject({ width: 512, height: 512, referenceUrls: ["/api/assets/cat.png"], mode: "i2i", modelId: "qwen21-edit" });
  expect(plan.image.prompt).toContain("blue collar"); expect(plan.video).toMatchObject({ h3Profile: "lightx2v-4", steps: 4, fps: 30, width: 512, height: 512, mode: "i2v", generateAudio: false });
  expect(storyboardCanvasPlan({ ...shot, characters: [] }, { shots: [shot], director }).image).toMatchObject({ mode: "t2i", workflowId: "qwen-turbo", modelId: "qwen21-fast" });
});
it("keeps identity and pose references while omitting disabled scene images", () => {
  const shot = { index: 1, start: 0, end: 2, duration: 2, action: "cat on paw", characters: ["cat"], sceneId: "office", useSceneReference: false, refs: ["/api/assets/pose.png"] };
  const director = { ...defaultDirector, cast: [{ id: "cat", name: "cat", description: "white fur", images: ["/api/assets/cat.png"] }], scenes: [{ id: "office", name: "office", description: "blue-grey office", images: ["/api/assets/office.png"] }] };
  const plan = storyboardCanvasPlan(shot, { shots: [shot], director });
  expect(plan.image.referenceUrls).toEqual(["/api/assets/cat.png", "/api/assets/pose.png"]);
  expect(plan.image.prompt).toContain("blue-grey office"); expect(plan.image.prompt).toContain("写实");
  expect(plan.image.prompt).toContain('<Picture 1>：角色“cat”'); expect(plan.image.prompt).toContain("动作与构图参考");
});
