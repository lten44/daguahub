import { expect, it } from "vitest";
import Fastify from "fastify";
import { applyReferencePlan, applyShotSync, registerDirectorPlanning } from "./drama/directorPlanning.js";
import { directorConfig } from "./directorSchema.js";
import { outputLabel } from "./outputNaming.js";

const board = { title: "猫来接我", shots: [{ index: 1, start: 0, end: 2, duration: 2, action: "cat sits by door", dialogue: "女孩：回家啦", promptImage: "cat, blue collar" }],
  director: directorConfig.parse({ cast: [{ id: "girl", name: "女孩", description: "蓝衬衫", images: ["/api/assets/girl.png"], voice: "Huihui" }] }) };
const plan = { cast: [{ id: "girl", name: "女孩", description: "other" }, { id: "cat", name: "橘猫", description: "蓝项圈橘猫" }],
  scenes: [{ id: "door", name: "家门口", description: "暖光木门" }], shots: [{ index: 1, summary: "橘猫在门前等待女孩", characters: ["cat"], sceneId: "door" }] };
it("assigns stable cast/scenes without rewriting timing, prompts, dialogue or existing references/voice", () => {
  const result = applyReferencePlan(board, plan);
  expect(result.shots[0]).toMatchObject({ ...board.shots[0], summary: plan.shots[0].summary, characters: ["cat"], sceneId: "door" });
  expect(result.director?.cast[0]).toMatchObject(board.director.cast[0]);
  expect(applyReferencePlan(board, { ...plan, cast: [{ ...plan.cast[0], name: "另一个名字" }, plan.cast[1]] }).director?.cast[0].name).toBe("女孩");
  expect(() => applyReferencePlan(board, { ...plan, shots: [{ ...plan.shots[0], index: 2 }] })).toThrow("不匹配");
  expect(() => applyReferencePlan(board, { ...plan, cast: plan.cast.slice(1) })).toThrow("遗漏");
});
it("sends only script text/designs to AI and never local asset URLs or voice metadata", async () => {
  const app = Fastify(); let sent = "";
  registerDirectorPlanning(app, async text => { sent = text; return plan; });
  try {
    const response = await app.inject({ method: "POST", url: "/api/director/reference-plan", payload: board });
    expect(response.statusCode).toBe(200); expect(sent).not.toContain("/api/assets/"); expect(sent).not.toContain("Huihui");
    expect(sent).toContain("cat sits by door");
    expect(sent).toContain("统一写实电影摄影");
  } finally { await app.close(); }
});
it("keeps human-readable Chinese project names while removing path metacharacters", () => {
  expect(outputLabel('../猫来接我/角色:橘猫?')).toBe("--猫来接我-角色-橘猫-");
  expect(outputLabel("猫来接我-角色-橘猫")).toBe("猫来接我-角色-橘猫");
  expect(outputLabel("x".repeat(200))).toHaveLength(80);
});
const revisedShot = { index: 1, promptImage: "Coworker stands inside the office, facing the window.", promptVideo: "The coworker turns toward the window.", staging: "女同事在室内，巨猫在楼外，玻璃当前完整" };
it("reconciles selected prompts without changing script, dialogue, bindings, configuration or other shots", () => {
  const source = { ...board, shots: [{ ...board.shots[0], promptNeedsSync: true }, { ...board.shots[0], index: 2 }] };
  const result = applyShotSync(source, [1], { shots: [revisedShot] });
  expect(result.director).toEqual(source.director); expect(result.shots[1]).toEqual(source.shots[1]);
  expect(result.shots[0]).toMatchObject({ ...revisedShot, promptNeedsSync: false, action: source.shots[0].action, dialogue: source.shots[0].dialogue, duration: 2 });
  expect(() => applyShotSync(source, [1], { shots: [{ ...revisedShot, index: 2 }] })).toThrow("镜号不匹配");
  expect(() => applyShotSync(source, [1], { shots: [{ ...revisedShot, promptImage: "Use <Picture 99>" }] })).toThrow("格式");
  expect(() => applyShotSync(source, [1], { shots: [{ ...revisedShot, dialogue: "wrong" }] })).toThrow();
  expect(source.shots[0]).toMatchObject({ promptNeedsSync: true });
});
it("sync route sends text only, validates indices before AI, and leaves the source unchanged on failure", async () => {
  const app = Fastify(); let sent = ""; let calls = 0;
  registerDirectorPlanning(app, async text => { calls++; sent = text; return { shots: [revisedShot] }; });
  try {
    const response = await app.inject({ method: "POST", url: "/api/director/sync-shots", payload: { board, shots: [1] } });
    expect(response.statusCode).toBe(200); expect(response.json().shots[0].staging).toContain("楼外");
    expect(sent).not.toContain("/api/assets/"); expect(sent).not.toContain("Huihui"); expect(sent).toContain("蓝衬衫");
    expect((await app.inject({ method: "POST", url: "/api/director/sync-shots", payload: { board, shots: [9] } })).statusCode).toBe(400);
    expect(calls).toBe(1);
  } finally { await app.close(); }
});
