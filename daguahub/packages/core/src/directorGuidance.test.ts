import { expect, it } from "vitest";
import { directorRulesForShot, directorWritingGuidance } from "./directorGuidance.js";

it("selects a compact baseline and only the scene-specific director rules needed", () => {
  expect(directorRulesForShot({ action: "A cat sleeps." }).map(rule => rule.id)).toEqual(["identity", "space", "light"]);
  const rules = directorRulesForShot({ promptVideo: "A woman sits on the paw through the window.", characters: ["woman", "cat"] });
  expect(rules.map(rule => rule.id)).toEqual(["identity", "space", "light", "contact", "cast-position"]);
  expect(rules.some(rule => rule.id === "offscreen")).toBe(false);
});
it("asks for visible acting only when needed and respects shot coverage", () => {
  expect(directorRulesForShot({ action: "She feels nervous" }).find(rule => rule.id === "acting")?.warning).toContain("抽象");
  expect(directorRulesForShot({ action: "She is nervous, her brows lift" }).find(rule => rule.id === "acting")?.warning).toBeUndefined();
  expect(directorRulesForShot({ camera: "特写", action: "她眼神低垂" }).find(rule => rule.id === "acting")?.hint).toContain("不强制");
});
it("advises on off-screen actions and risky geometry without changing user content or diagnosing GPU stalls", () => {
  const action = "不要越轴，画外传来敲门声，她全蹲着从门缝塞照片";
  const shot = { action };
  expect(directorRulesForShot(shot).filter(rule => rule.warning).map(rule => rule.id)).toEqual(["positive-position", "offscreen", "complex-motion"]);
  expect(shot.action).toBe(action);
  expect(directorRulesForShot(shot).find(rule => rule.id === "complex-motion")?.warning).toContain("后台日志");
});
it("routes writing guidance by task, preserving local silent-video and story constraints", () => {
  const script = directorWritingGuidance("script"), references = directorWritingGuidance("references");
  expect(script).toContain("独立声轨"); expect(script).toContain("可见站位");
  expect(references).toContain("不能因场景气氛重新设计脸型");
  expect(references).not.toContain("复杂蹲姿");
  expect(script).toContain("不强加烟雾"); expect(script).toContain("不能机械删除");
  expect(directorWritingGuidance("analysis")).toContain("不凭单帧补故事");
  expect(directorWritingGuidance("analysis")).toContain("截图序列能支持");
});
