import type { FastifyInstance } from "fastify";
import type { DatabaseSync } from "node:sqlite";
import type { AssetCard, AssetCardSummary, AssetKind, AssetSlot, AssetSlotKey, AssetUsage } from "@daguahub/core";
import { coverUrlOf, defaultSlots, isAssetKind, isSlotKeyOf, normalizeSlots, slotDefsFor } from "./slots.js";
import { buildSlotPrompt, pickAnchorSlot } from "./prompts.js";
import { jobLineageKey, recordLineage, slotLineageKey, urlLineageKey } from "./lineageRecord.js";

/**
 * 资产中枢：人物卡 / 场景卡 / 道具卡。
 *
 * 三条设计原则（见规划 3.8）：
 * 1) 一本账：卡片是唯一事实来源，导演台/生成面板/剪辑台都引用 `asset:<cardId>:<slotKey>`。
 * 2) 生成不由这里发起：本模块只负责「登记产物 + 规划要补哪几张」。真正的出图走现有
 *    `POST /api/generate` + JobSnapshot 链路，剪片/生成两侧共用一条任务队列和显存守卫。
 * 3) 锁槽不覆盖：status=locked 的槽位拒绝写入，避免跑歪的图把定妆图静默替换。
 */

export interface AssetCardsOptions {
  /** 当前画布节点/边里出现的 `asset:<id>` 引用要能反查，用于删除前拦截。 */
  dataDir?: string;
}

interface CardRow {
  id: string;
  kind: string;
  name: string;
  note: string;
  voice_id: string;
  slots_json: string;
  tags: string;
  cover_slot: string;
  prompt_template_id: string;
  revision: number;
  source: string;
  updated_at: number;
}

function toCard(row: CardRow): AssetCard {
  let slots: AssetSlot[] = [];
  try {
    slots = normalizeSlots(row.kind as AssetKind, JSON.parse(row.slots_json || "[]"));
  } catch {
    slots = defaultSlots(row.kind as AssetKind);
  }
  let tags: string[] = [];
  try {
    const parsed = JSON.parse(row.tags || "[]");
    if (Array.isArray(parsed)) tags = parsed.map(String).slice(0, 20);
  } catch {
    tags = [];
  }
  return {
    id: row.id,
    kind: row.kind as AssetKind,
    name: row.name,
    note: row.note,
    voiceId: row.voice_id || null,
    coverSlot: (row.cover_slot as AssetSlotKey) || null,
    promptTemplateId: row.prompt_template_id || null,
    slots,
    tags,
    revision: row.revision,
    source: row.source,
    updatedAt: row.updated_at,
  };
}

function toSummary(card: AssetCard): AssetCardSummary {
  return {
    id: card.id,
    kind: card.kind,
    name: card.name,
    note: card.note,
    coverUrl: coverUrlOf(card),
    slotCount: card.slots.length,
    filledCount: card.slots.filter(slot => Boolean(slot.url)).length,
    tags: card.tags,
    revision: card.revision,
    updatedAt: card.updatedAt,
  };
}

function newId(): string {
  return `ac_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
}

/** 在落库的 JSON 与现有画布里找出引用了某张卡的记录（删除前拦截用）。 */
function collectUsage(db: DatabaseSync, cardId: string): AssetUsage {
  const needle = `asset:${cardId}`;
  const refs: { key: string; label: string; source: string }[] = [];

  const canvases = db.prepare("SELECT id, name, nodes_json, edges_json FROM canvas_state").all() as unknown as {
    id: string; name: string; nodes_json: string; edges_json: string;
  }[];
  for (const canvas of canvases) {
    const text = `${canvas.nodes_json ?? ""}${canvas.edges_json ?? ""}`;
    if (text.includes(needle)) {
      refs.push({ key: `canvas:${canvas.id}`, label: `画布「${canvas.name || canvas.id}」`, source: "canvas" });
    }
  }

  const lineage = db
    .prepare("SELECT asset_key, label FROM asset_lineage WHERE parent_keys_json LIKE ?")
    .all(`%${needle}%`) as unknown as { asset_key: string; label: string }[];
  for (const row of lineage) {
    refs.push({ key: row.asset_key, label: row.label || row.asset_key, source: "lineage" });
  }
  return { cardId, refs };
}

export function registerAssetCards(app: FastifyInstance, db: DatabaseSync, _options: AssetCardsOptions = {}): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS asset_cards (
      id TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      name TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      voice_id TEXT NOT NULL DEFAULT '',
      slots_json TEXT NOT NULL DEFAULT '[]',
      tags TEXT NOT NULL DEFAULT '[]',
      cover_slot TEXT NOT NULL DEFAULT '',
      prompt_template_id TEXT NOT NULL DEFAULT '',
      revision INTEGER NOT NULL DEFAULT 1,
      source TEXT NOT NULL DEFAULT '',
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_asset_cards_kind ON asset_cards(kind, updated_at DESC);
  `);

  app.get("/api/assets/casts", async request => {
    const query = (request.query ?? {}) as { kind?: string; q?: string };
    const clauses: string[] = [];
    const params: unknown[] = [];
    if (isAssetKind(query.kind)) {
      clauses.push("kind = ?");
      params.push(query.kind);
    }
    const keyword = String(query.q ?? "").trim();
    if (keyword) {
      clauses.push("(name LIKE ? OR note LIKE ?)");
      params.push(`%${keyword}%`, `%${keyword}%`);
    }
    const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
    const rows = db
      .prepare(`SELECT * FROM asset_cards ${where} ORDER BY updated_at DESC`)
      .all(...(params as never[])) as unknown as CardRow[];
    return { cards: rows.map(row => toSummary(toCard(row))) };
  });

  app.post("/api/assets/casts", async (request, reply) => {
    const body = (request.body ?? {}) as { kind?: unknown; name?: unknown; note?: unknown; tags?: unknown };
    const kind = body.kind;
    if (!isAssetKind(kind)) return reply.code(400).send({ error: "kind 必须是 character / scene / prop / other" });
    const name = String(body.name ?? "").trim();
    if (!name) return reply.code(400).send({ error: "卡片名称不能为空" });
    const id = newId();
    const now = Date.now();
    const slots = defaultSlots(kind);
    const tags = Array.isArray(body.tags) ? body.tags.map(String).slice(0, 20) : [];
    db.prepare(
      "INSERT INTO asset_cards (id, kind, name, note, voice_id, slots_json, tags, cover_slot, prompt_template_id, revision, source, updated_at) VALUES (?, ?, ?, ?, '', ?, ?, '', '', 1, 'manual', ?)",
    ).run(id, kind, name.slice(0, 80), String(body.note ?? "").slice(0, 500), JSON.stringify(slots), JSON.stringify(tags), now);
    const row = db.prepare("SELECT * FROM asset_cards WHERE id = ?").get(id) as unknown as CardRow;
    return { card: toCard(row) };
  });

  app.get("/api/assets/casts/:id", async (request, reply) => {
    const { id } = request.params as { id: string };
    const row = db.prepare("SELECT * FROM asset_cards WHERE id = ?").get(id) as unknown as CardRow | undefined;
    if (!row) return reply.code(404).send({ error: "卡片不存在" });
    return { card: toCard(row), usage: collectUsage(db, id) };
  });

  app.put("/api/assets/casts/:id", async (request, reply) => {
    const { id } = request.params as { id: string };
    const existing = db.prepare("SELECT * FROM asset_cards WHERE id = ?").get(id) as unknown as CardRow | undefined;
    if (!existing) return reply.code(404).send({ error: "卡片不存在" });
    const body = (request.body ?? {}) as {
      name?: unknown; note?: unknown; voiceId?: unknown; coverSlot?: unknown;
      tags?: unknown; slots?: unknown; revision?: unknown;
    };
    if (body.revision !== undefined && Number(body.revision) !== existing.revision) {
      return reply.code(409).send({ error: "卡片已被其它窗口修改，请重新打开", revision: existing.revision });
    }
    const kind = existing.kind as AssetKind;
    const name = body.name === undefined ? existing.name : String(body.name).trim();
    if (!name) return reply.code(400).send({ error: "卡片名称不能为空" });
    const note = body.note === undefined ? existing.note : String(body.note).slice(0, 500);
    const voiceId = body.voiceId === undefined ? existing.voice_id : String(body.voiceId ?? "").slice(0, 120);
    const coverSlot =
      body.coverSlot === undefined
        ? existing.cover_slot
        : isSlotKeyOf(kind, body.coverSlot) ? String(body.coverSlot) : "";
    const tags = body.tags === undefined ? existing.tags : JSON.stringify(Array.isArray(body.tags) ? body.tags.map(String).slice(0, 20) : []);
    const slots = body.slots === undefined ? existing.slots_json : JSON.stringify(normalizeSlots(kind, body.slots));
    const now = Date.now();
    db.prepare(
      "UPDATE asset_cards SET name = ?, note = ?, voice_id = ?, slots_json = ?, tags = ?, cover_slot = ?, revision = revision + 1, updated_at = ? WHERE id = ?",
    ).run(name.slice(0, 80), note, voiceId, slots, tags, coverSlot, now, id);
    const row = db.prepare("SELECT * FROM asset_cards WHERE id = ?").get(id) as unknown as CardRow;
    return { card: toCard(row) };
  });

  app.delete("/api/assets/casts/:id", async (request, reply) => {
    const { id } = request.params as { id: string };
    const row = db.prepare("SELECT id FROM asset_cards WHERE id = ?").get(id);
    if (!row) return reply.code(404).send({ error: "卡片不存在" });
    const usage = collectUsage(db, id);
    if (usage.refs.length) {
      return reply.code(409).send({ error: "这张卡仍被引用，先解除引用再删除", usage });
    }
    db.prepare("DELETE FROM asset_cards WHERE id = ?").run(id);
    return { ok: true };
  });

  // 登记一张已经生成好的图到某个槽位（生成走 /api/generate，本接口只落账）。
  app.post("/api/assets/casts/:id/views", async (request, reply) => {
    const { id } = request.params as { id: string };
    const existing = db.prepare("SELECT * FROM asset_cards WHERE id = ?").get(id) as unknown as CardRow | undefined;
    if (!existing) return reply.code(404).send({ error: "卡片不存在" });
    const card = toCard(existing);
    const body = (request.body ?? {}) as {
      slotKey?: unknown; url?: unknown; jobId?: unknown; seed?: unknown; prompt?: unknown; status?: unknown;
    };
    if (!isSlotKeyOf(card.kind, body.slotKey)) {
      return reply.code(400).send({ error: `槽位不合法，${card.kind} 可用槽位：${slotDefsFor(card.kind).map(d => d.key).join(", ")}` });
    }
    const key = body.slotKey as AssetSlotKey;
    const slot = card.slots.find(item => item.key === key);
    if (!slot) return reply.code(400).send({ error: "槽位不存在" });
    if (slot.status === "locked") return reply.code(409).send({ error: "该槽位已锁定，先解锁再替换" });
    const url = String(body.url ?? "").trim();
    if (!url) return reply.code(400).send({ error: "url 不能为空（生成完成后把结果 URL 传进来）" });
    const status = body.status === "approved" || body.status === "locked" ? body.status : "draft";
    const now = Date.now();
    const versions = [{ url, seed: typeof body.seed === "number" ? body.seed : null, at: now }, ...(slot.versions ?? [])].slice(0, 5);
    const nextSlots = card.slots.map(item =>
      item.key === key
        ? {
            ...item,
            url,
            status,
            jobId: body.jobId ? String(body.jobId) : null,
            seed: typeof body.seed === "number" ? body.seed : null,
            prompt: body.prompt === undefined ? item.prompt : String(body.prompt).slice(0, 2000),
            versions,
            updatedAt: now,
          }
        : item,
    );
    const coverSlot = card.coverSlot || (key as string);
    db.prepare("UPDATE asset_cards SET slots_json = ?, cover_slot = ?, revision = revision + 1, updated_at = ? WHERE id = ?").run(
      JSON.stringify(nextSlots),
      coverSlot,
      now,
      id,
    );
    const row = db.prepare("SELECT * FROM asset_cards WHERE id = ?").get(id) as unknown as CardRow;
    // 槽位即产物：记一条溯源，父节点是生成它的 job（没有 job 就指向来源图 URL）。
    try {
      const jobId = body.jobId ? String(body.jobId) : "";
      recordLineage(db, {
        key: slotLineageKey(id, key as string),
        kind: "slot",
        label: `${card.name} · ${slot.label}`,
        params: {
          cardId: id,
          cardKind: card.kind,
          slotKey: key,
          url,
          prompt: body.prompt === undefined ? slot.prompt : String(body.prompt),
          seed: typeof body.seed === "number" ? body.seed : undefined,
        },
        parents: jobId ? [jobLineageKey(jobId)] : [urlLineageKey(url)],
      });
    } catch {
      // 溯源写入失败不影响槽位本身。
    }
    return { card: toCard(row) };
  });

  // 规划「补齐」：算出还缺哪些槽、每个槽该用什么参考图和提示词。真正的出图由前端
  // 拿这份 plan 依次投递 /api/generate（串行 1 并发，交给 vramGuard 兜底）。
  app.post("/api/assets/casts/:id/fill", async (request, reply) => {
    const { id } = request.params as { id: string };
    const row = db.prepare("SELECT * FROM asset_cards WHERE id = ?").get(id) as unknown as CardRow | undefined;
    if (!row) return reply.code(404).send({ error: "卡片不存在" });
    const card = toCard(row);
    const body = (request.body ?? {}) as { slots?: unknown };
    const wanted = Array.isArray(body.slots) ? body.slots.map(String) : [];
    const defs = slotDefsFor(card.kind);
    // 参考图：按定义顺序取第一个有图的槽当锚点（人物 front、场景 angle_front、道具 hero 优先）。
    const anchorUrl = pickAnchorSlot(card, defs.map(def => def.key))?.url || coverUrlOf(card);
    const plan = defs
      .filter(def => (wanted.length ? wanted.includes(def.key) : true))
      .filter(def => !card.slots.find(slot => slot.key === def.key)?.url)
      .map(def => ({
        slotKey: def.key,
        label: def.label,
        prompt: buildSlotPrompt({ name: card.name, note: card.note, kind: card.kind, slotKey: def.key, label: def.label }),
        referenceUrl: anchorUrl,
      }));
    return { card, plan, anchorUrl };
  });

  app.get("/api/assets/casts/:id/usage", async (request, reply) => {
    const { id } = request.params as { id: string };
    const row = db.prepare("SELECT id FROM asset_cards WHERE id = ?").get(id);
    if (!row) return reply.code(404).send({ error: "卡片不存在" });
    return { usage: collectUsage(db, id) };
  });
}
