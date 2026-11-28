import { describe, it, expect } from "vitest";
import Fastify from "fastify";
import { DatabaseSync } from "node:sqlite";
import { registerAssets } from "./index.js";

function make() {
  const db = new DatabaseSync(":memory:");
  const app = Fastify();
  db.exec("CREATE TABLE IF NOT EXISTS canvas_state (id TEXT, name TEXT, nodes_json TEXT, edges_json TEXT)");
  registerAssets(app, db, {});
  return { app, db };
}

async function createCard(app: ReturnType<typeof make>["app"], payload: Record<string, unknown>) {
  const res = await app.inject({ method: "POST", url: "/api/assets/casts", payload });
  return res;
}

describe("资产中枢 asset cards", () => {
  it("创建人物卡默认给 5 个视角槽，revision=1", async () => {
    const { app } = make();
    const res = await createCard(app, { kind: "character", name: "薛莎" });
    expect(res.statusCode).toBe(200);
    const card = (res.json() as { card: any }).card;
    expect(card.slots.map((s: any) => s.key)).toEqual(["front", "three_quarter", "side", "back", "face"]);
    expect(card.slots.every((s: any) => s.url === "")).toBe(true);
    expect(card.revision).toBe(1);
  });

  it("kind 非法返回 400", async () => {
    const { app } = make();
    const res = await createCard(app, { kind: "monster", name: "x" });
    expect(res.statusCode).toBe(400);
  });

  it("列表按 kind 过滤、按名称搜索", async () => {
    const { app } = make();
    await createCard(app, { kind: "character", name: "薛莎" });
    await createCard(app, { kind: "scene", name: "雨夜街头" });
    const onlyScene = await app.inject({ method: "GET", url: "/api/assets/casts?kind=scene" });
    expect((onlyScene.json() as { cards: any[] }).cards.map(c => c.name)).toEqual(["雨夜街头"]);
    const search = await app.inject({ method: "GET", url: "/api/assets/casts?q=薛" });
    expect((search.json() as { cards: any[] }).cards.length).toBe(1);
  });

  it("登记槽位后 filledCount/封面/版本正确", async () => {
    const { app } = make();
    const card = ((await createCard(app, { kind: "character", name: "薛莎" })).json() as { card: any }).card;
    const res = await app.inject({
      method: "POST",
      url: `/api/assets/casts/${card.id}/views`,
      payload: { slotKey: "front", url: "/api/library/file?source=generate&path=a.png", seed: 42 },
    });
    expect(res.statusCode).toBe(200);
    const updated = (res.json() as { card: any }).card;
    const front = updated.slots.find((s: any) => s.key === "front");
    expect(front.url).toContain("a.png");
    expect(front.seed).toBe(42);
    expect(front.versions.length).toBe(1);
    expect(updated.coverSlot).toBe("front");
    const list = await app.inject({ method: "GET", url: "/api/assets/casts" });
    expect((list.json() as { cards: any[] }).cards[0].filledCount).toBe(1);
  });

  it("锁定槽位后拒绝覆盖（409）", async () => {
    const { app } = make();
    const card = ((await createCard(app, { kind: "scene", name: "街道" })).json() as { card: any }).card;
    await app.inject({
      method: "POST", url: `/api/assets/casts/${card.id}/views`,
      payload: { slotKey: "angle_front", url: "/x.png", status: "locked" },
    });
    const again = await app.inject({
      method: "POST", url: `/api/assets/casts/${card.id}/views`,
      payload: { slotKey: "angle_front", url: "/y.png" },
    });
    expect(again.statusCode).toBe(409);
  });

  it("槽位不属于该 kind 返回 400", async () => {
    const { app } = make();
    const card = ((await createCard(app, { kind: "prop", name: "怀表" })).json() as { card: any }).card;
    const res = await app.inject({
      method: "POST", url: `/api/assets/casts/${card.id}/views`,
      payload: { slotKey: "face", url: "/x.png" },
    });
    expect(res.statusCode).toBe(400);
  });

  it("fill 只规划缺失槽位，并给出参考图与提示词", async () => {
    const { app } = make();
    const card = ((await createCard(app, { kind: "character", name: "薛莎", note: "短发女记者" })).json() as { card: any }).card;
    await app.inject({
      method: "POST", url: `/api/assets/casts/${card.id}/views`,
      payload: { slotKey: "front", url: "/front.png" },
    });
    const res = await app.inject({ method: "POST", url: `/api/assets/casts/${card.id}/fill`, payload: {} });
    const body = res.json() as { plan: any[]; anchorUrl: string };
    expect(body.anchorUrl).toContain("front.png");
    expect(body.plan.map(p => p.slotKey)).toEqual(["three_quarter", "side", "back", "face"]);
    expect(body.plan[0].prompt).toContain("短发女记者");
  });

  it("revision 不一致时 PUT 返回 409（乐观锁）", async () => {
    const { app } = make();
    const card = ((await createCard(app, { kind: "character", name: "薛莎" })).json() as { card: any }).card;
    const res = await app.inject({
      method: "PUT", url: `/api/assets/casts/${card.id}`,
      payload: { name: "薛莎2", revision: 99 },
    });
    expect(res.statusCode).toBe(409);
  });

  it("被画布引用的卡片删除返回 409 并列出引用", async () => {
    const { app, db } = make();
    const card = ((await createCard(app, { kind: "character", name: "薛莎" })).json() as { card: any }).card;
    db.prepare("INSERT INTO canvas_state (id, name, nodes_json, edges_json) VALUES (?, ?, ?, ?)").run(
      "main", "画布1", JSON.stringify([{ data: { reference: `asset:${card.id}:front` } }]), "[]",
    );
    const res = await app.inject({ method: "DELETE", url: `/api/assets/casts/${card.id}` });
    expect(res.statusCode).toBe(409);
    expect((res.json() as { usage: any }).usage.refs[0].source).toBe("canvas");
  });

  it("无引用时删除成功并从列表消失", async () => {
    const { app } = make();
    const card = ((await createCard(app, { kind: "other", name: "logo" })).json() as { card: any }).card;
    const del = await app.inject({ method: "DELETE", url: `/api/assets/casts/${card.id}` });
    expect(del.statusCode).toBe(200);
    const list = await app.inject({ method: "GET", url: "/api/assets/casts" });
    expect((list.json() as { cards: any[] }).cards.length).toBe(0);
  });

  it("溯源：登记父子链后能沿父链向上查到，未登记返回 404", async () => {
    const { app } = make();
    await app.inject({
      method: "POST", url: "/api/assets/lineage/link",
      payload: { key: "stage:novel-1", kind: "stage", label: "小说·人物画像" },
    });
    await app.inject({
      method: "POST", url: "/api/assets/lineage/link",
      payload: { key: "cast:ac_1:front", kind: "slot", label: "薛莎·正面", parents: ["stage:novel-1"] },
    });
    const res = await app.inject({ method: "GET", url: "/api/assets/lineage?key=cast:ac_1:front" });
    expect(res.statusCode).toBe(200);
    expect((res.json() as { nodes: any[] }).nodes.map(n => n.key)).toEqual(["cast:ac_1:front", "stage:novel-1"]);
    const missing = await app.inject({ method: "GET", url: "/api/assets/lineage?key=nope" });
    expect(missing.statusCode).toBe(404);
  });
});
