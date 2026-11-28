import { expect, it } from "vitest";
import type { DirectorConfig, DirectorShot } from "./director.js";
import { directorImagePlan } from "./directorImagePrompt.js";

const config: DirectorConfig = { width: 480, height: 864, fps: 24, seed: 1, imageWorkflow: "qwen-standard", videoWorkflow: "h3-pika", style: "",
  cast: [{ id: "girl", name: "女同事", description: "东亚女性，黑色齐肩发，蓝衬衫", images: ["/api/assets/girl.png"] }],
  scenes: [{ id: "office", name: "办公室", description: "高楼办公室", images: ["/api/assets/office.png"] }], sceneImages: ["/api/assets/office.png"], continuity: "references", musicPrompt: "", cues: [] };
const shot: DirectorShot = { index: 1, duration: 2, characters: ["girl"], sceneId: "office", promptImage: "coworker, blonde hair", refs: ["/api/assets/pose.png"], staging: "巨猫身体在楼外，女同事在室内，爪垫朝上" };
it("keeps actual ordered bindings, all reference roles, and current identity/spatial authority together", () => {
  const plan = directorImagePlan(config, shot);
  expect(plan.references.map(item => item.url)).toEqual(["/api/assets/girl.png", "/api/assets/office.png", "/api/assets/pose.png"]);
  expect(plan.references[1].label).toContain("通用场景"); expect(plan.references[2].label).toContain("动作与构图");
  expect(plan).toMatchObject({ modelId: "qwen21-edit", workflowId: undefined, error: "" });
  expect(plan.prompt).toContain("东亚女性，黑色齐肩发"); expect(plan.prompt).toContain("优先于旧镜头描述中的族裔、发色、衣着");
  expect(plan.prompt).toContain("巨猫身体在楼外");
  expect(directorImagePlan(config, { ...shot, useSceneReference: false }).references.map(item => item.url)).toEqual(["/api/assets/girl.png", "/api/assets/pose.png"]);
});
it("injects explicit face-to-face blocking into a two-character dialogue storyboard prompt", () => {
  const twoCast: DirectorConfig = {
    ...config,
    cast: [
      { id: "linxia", name: "林夏", description: "年轻女性，黑色短发，深色外套", images: ["/api/assets/linxia.png"] },
      { id: "laozhou", name: "老周", description: "面馆老板，灰白短发，围裙", images: ["/api/assets/laozhou.png"] },
    ],
  };
  const plan = directorImagePlan(twoCast, { ...shot, characters: ["linxia", "laozhou"], dialogue: "林夏：周叔，今天有长寿面吗？", refs: [] });
  expect(plan.prompt).toContain("Conversation blocking");
  expect(plan.prompt).toContain("林夏 is on screen-left");
  expect(plan.prompt).toContain("老周 is on screen-right");
  expect(plan.prompt).toContain("facing each other");
});
it("rejects excess references, unresolved design edits and unsupported MiniMax sizes before submission", () => {
  expect(directorImagePlan({ ...config, imageEditModel: "moss-edit" }, shot).error).toContain("当前有 3 张");
  expect(directorImagePlan(config, { ...shot, refs: [...shot.refs!, "/api/assets/extra.png"] }).error).toContain("当前有 4 张");
  expect(directorImagePlan(config, { ...shot, promptNeedsSync: true }).error).toContain("同步提示词");
  expect(directorImagePlan({ ...config, imageWorkflow: "minimax-image-text" }, { ...shot, characters: [], useSceneReference: false, refs: [] }).error).toContain("1024 方图");
  expect(directorImagePlan({ ...config, imageEditModel: "moss-edit" }, { ...shot, useSceneReference: false, refs: [] }).modelId).toBe("moss-edit");
});
