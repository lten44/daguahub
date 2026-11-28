import { describe, it, expect } from "vitest";
import Fastify from "fastify";
import { DatabaseSync } from "node:sqlite";
import { registerEditorBridge } from "./bridge.js";

function make() {
  const db = new DatabaseSync(":memory:");
  const app = Fastify();
  registerEditorBridge(app, db);
  return { app, db };
}

describe("创作流水线桥（S5）", () => {
  it("stages 返回 8 个生产阶段并覆盖 27 个技能阶段", async () => {
    const { app } = make();
    const res = await app.inject({ method: "GET", url: "/api/editor/stages" });
    expect(res.statusCode).toBe(200);
    const data = res.json() as { groups: unknown[]; stages: { key: string; group: string }[] };
    expect(data.groups).toHaveLength(8);
    expect(data.stages).toHaveLength(27);
    expect(data.stages.every(stage => typeof stage.group === "string")).toBe(true);
  });

  it("import-storyboard 按镜头生成视频轨 clip 并累计起点", async () => {
    const { app } = make();
    const res = await app.inject({
      method: "POST",
      url: "/api/editor/import-storyboard",
      payload: { name: "测试导入", shots: [{ url: "/a.mp4", durationSeconds: 2 }, { title: "无地址" }, { url: "/b.mp4", durationSeconds: 3 }] },
    });
    expect(res.statusCode).toBe(200);
    const data = res.json() as { project: { doc: { tracks: { kind: string; clips: { start: number; frames: number }[] }[] } }; importedClipCount: number };
    expect(data.importedClipCount).toBe(2);
    const video = data.project.doc.tracks.find(track => track.kind === "video");
    expect(video?.clips.map(clip => clip.start)).toEqual([0, 48]);
    expect(video?.clips.map(clip => clip.frames)).toEqual([48, 72]);
  });

  it("import-storyboard 空分镜返回 400", async () => {
    const { app } = make();
    const res = await app.inject({ method: "POST", url: "/api/editor/import-storyboard", payload: { shots: [] } });
    expect(res.statusCode).toBe(400);
  });

  it("import-cast 取封面槽或多个槽里的第一张图", async () => {
    const { app, db } = make();
    db.exec(`CREATE TABLE IF NOT EXISTS asset_cards (id TEXT, kind TEXT, name TEXT, note TEXT, voice_id TEXT, slots_json TEXT, tags TEXT, cover_slot TEXT, prompt_template_id TEXT, revision INTEGER, source TEXT, updated_at INTEGER)`);
    db.prepare("INSERT INTO asset_cards (id, kind, name, slots_json, cover_slot, revision, updated_at) VALUES (?, ?, ?, ?, ?, 1, ?)").run(
      "card-1", "character", "薛芃",
      JSON.stringify([{ key: "front", label: "正面", url: "/front.png" }, { key: "face", label: "面部", url: "/face.png" }]),
      "face", Date.now(),
    );
    const res = await app.inject({ method: "POST", url: "/api/editor/import-cast", payload: { cardIds: ["card-1", "missing"] } });
    expect(res.statusCode).toBe(200);
    const data = res.json() as { references: { cardId: string; slotKey: string; url: string }[] };
    expect(data.references).toHaveLength(1);
    expect(data.references[0]).toMatchObject({ cardId: "card-1", slotKey: "face", url: "/face.png" });
  });
});
