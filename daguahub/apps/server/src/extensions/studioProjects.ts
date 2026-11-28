import type { StudioProject, StudioSettings } from "@daguahub/core";
import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import type { DatabaseSync } from "node:sqlite";

/**
 * 短剧流水线项目库。
 *
 * 对应导演大师的「Projects + 每个项目下的选题/大纲/剧本/分集/分镜等阶段数据」。
 * 自用：无项目数量上限、无付费闸口。阶段产出以 (project_id, stage_key) 存储。
 */

export type { StudioProject };

export type { StudioSettings };

const DEFAULT_SETTINGS: StudioSettings = {
  providerId: "", temperature: 0.8, imageMode: "t2i", width: 1024, height: 1024,
  style: "", lighting: "", lens: "", composition: "", rhythm: "", negative: "",
  updatedAt: null,
};

/** 导演手法六个字段：老库靠 ALTER 补齐，避免升级后读不到列。 */
const DIRECTOR_COLUMNS = ["style", "lighting", "lens", "composition", "rhythm", "negative"] as const;

function ensureSchema(db: DatabaseSync): void {
  db.exec(`CREATE TABLE IF NOT EXISTS studio_settings (
    project_id TEXT PRIMARY KEY,
    provider_id TEXT NOT NULL DEFAULT '',
    temperature REAL NOT NULL DEFAULT 0.8,
    image_mode TEXT NOT NULL DEFAULT 't2i',
    width INTEGER NOT NULL DEFAULT 1024,
    height INTEGER NOT NULL DEFAULT 1024,
    style TEXT NOT NULL DEFAULT '',
    lighting TEXT NOT NULL DEFAULT '',
    lens TEXT NOT NULL DEFAULT '',
    composition TEXT NOT NULL DEFAULT '',
    rhythm TEXT NOT NULL DEFAULT '',
    negative TEXT NOT NULL DEFAULT '',
    updated_at INTEGER NOT NULL
  )`);
  const existing = new Set(
    (db.prepare("PRAGMA table_info(studio_settings)").all() as unknown as { name: string }[]).map(row => row.name),
  );
  for (const column of DIRECTOR_COLUMNS) {
    if (!existing.has(column)) db.exec(`ALTER TABLE studio_settings ADD COLUMN ${column} TEXT NOT NULL DEFAULT ''`);
  }
  db.exec(`CREATE TABLE IF NOT EXISTS studio_projects (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    note TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`);
  db.exec(`CREATE TABLE IF NOT EXISTS studio_stage_outputs (
    project_id TEXT NOT NULL,
    stage_key TEXT NOT NULL,
    content TEXT NOT NULL DEFAULT '',
    updated_at INTEGER NOT NULL,
    locked INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (project_id, stage_key)
  )`);
  // 阶段锁：锁住之后人和 Agent 都改不了，只能显式解锁。
  // 老库没有这一列，按 ALTER 补齐，避免升级后读不到。
  const stageColumns = new Set(
    (db.prepare("PRAGMA table_info(studio_stage_outputs)").all() as unknown as { name: string }[]).map(row => row.name),
  );
  if (!stageColumns.has("locked")) {
    db.exec("ALTER TABLE studio_stage_outputs ADD COLUMN locked INTEGER NOT NULL DEFAULT 0");
  }
}

function toProject(db: DatabaseSync, row: { id: string; title: string; note: string; created_at: number; updated_at: number }): StudioProject {
  const c = db.prepare("SELECT COUNT(*) AS n FROM studio_stage_outputs WHERE project_id=? AND TRIM(content)<>''").get(row.id) as { n: number } | undefined;
  return { id: row.id, title: row.title, note: row.note, createdAt: row.created_at, updatedAt: row.updated_at, stageCount: Number(c?.n ?? 0) };
}

function listProjects(db: DatabaseSync): StudioProject[] {
  const rows = db.prepare("SELECT * FROM studio_projects ORDER BY updated_at DESC").all() as unknown as {
    id: string; title: string; note: string; created_at: number; updated_at: number;
  }[];
  return rows.map(row => toProject(db, row));
}

export function registerStudioProjects(app: FastifyInstance, db: DatabaseSync): void {
  ensureSchema(db);

  app.get("/api/studio/projects", async () => ({ projects: listProjects(db) }));

  app.post("/api/studio/projects", async (request, reply) => {
    const body = (request.body ?? {}) as { title?: unknown; note?: unknown };
    const title = String(body.title ?? "").trim() || "未命名短剧";
    const now = Date.now();
    const id = randomUUID();
    db.prepare("INSERT INTO studio_projects (id, title, note, created_at, updated_at) VALUES (?, ?, ?, ?, ?)").run(
      id, title, String(body.note ?? ""), now, now,
    );
    const row = db.prepare("SELECT * FROM studio_projects WHERE id=?").get(id) as { id: string; title: string; note: string; created_at: number; updated_at: number };
    return reply.send({ project: toProject(db, row) });
  });

  app.put("/api/studio/projects/:id", async (request, reply) => {
    const { id } = request.params as { id: string };
    const existing = db.prepare("SELECT * FROM studio_projects WHERE id=?").get(id);
    if (!existing) return reply.code(404).send({ error: "project not found" });
    const body = (request.body ?? {}) as { title?: unknown; note?: unknown };
    const current = existing as { title: string; note: string };
    const title = body.title === undefined ? current.title : String(body.title ?? "").trim() || current.title;
    const note = body.note === undefined ? current.note : String(body.note ?? "");
    db.prepare("UPDATE studio_projects SET title=?, note=?, updated_at=? WHERE id=?").run(title, note, Date.now(), id);
    const row = db.prepare("SELECT * FROM studio_projects WHERE id=?").get(id) as { id: string; title: string; note: string; created_at: number; updated_at: number };
    return reply.send({ project: toProject(db, row) });
  });

  app.delete("/api/studio/projects/:id", async (request, reply) => {
    const { id } = request.params as { id: string };
    db.prepare("DELETE FROM studio_stage_outputs WHERE project_id=?").run(id);
    db.prepare("DELETE FROM studio_projects WHERE id=?").run(id);
    return reply.send({ ok: true });
  });

  app.get("/api/studio/projects/:id/outputs", async (request, reply) => {
    const { id } = request.params as { id: string };
    const exists = db.prepare("SELECT id FROM studio_projects WHERE id=?").get(id);
    if (!exists) return reply.code(404).send({ error: "project not found" });
    const rows = db.prepare("SELECT stage_key, content, locked FROM studio_stage_outputs WHERE project_id=?").all(id) as unknown as {
      stage_key: string;
      content: string;
      locked: number;
    }[];
    const outputs: Record<string, string> = {};
    const locks: Record<string, boolean> = {};
    for (const row of rows) {
      outputs[row.stage_key] = row.content;
      if (row.locked) locks[row.stage_key] = true;
    }
    return reply.send({ outputs, locks });
  });

  app.put("/api/studio/projects/:id/outputs/:stageKey", async (request, reply) => {
    const { id, stageKey } = request.params as { id: string; stageKey: string };
    const exists = db.prepare("SELECT id FROM studio_projects WHERE id=?").get(id);
    if (!exists) return reply.code(404).send({ error: "project not found" });
    const body = (request.body ?? {}) as { content?: unknown };
    const content = String(body.content ?? "");
    const lockRow = db.prepare("SELECT locked FROM studio_stage_outputs WHERE project_id=? AND stage_key=?").get(id, stageKey) as
      | { locked: number }
      | undefined;
    if (lockRow?.locked) {
      return reply.code(409).send({ error: "这个阶段已锁定，先解锁再改", locked: true });
    }
    const now = Date.now();
    db.prepare(
      "INSERT INTO studio_stage_outputs (project_id, stage_key, content, updated_at) VALUES (?, ?, ?, ?)" +
        " ON CONFLICT(project_id, stage_key) DO UPDATE SET content=excluded.content, updated_at=excluded.updated_at",
    ).run(id, stageKey, content, now);
    db.prepare("UPDATE studio_projects SET updated_at=? WHERE id=?").run(now, id);
    return reply.send({ ok: true, stageKey, updatedAt: now });
  });

  app.put("/api/studio/projects/:id/outputs/:stageKey/lock", async (request, reply) => {
    const { id, stageKey } = request.params as { id: string; stageKey: string };
    const exists = db.prepare("SELECT id FROM studio_projects WHERE id=?").get(id);
    if (!exists) return reply.code(404).send({ error: "project not found" });
    const body = (request.body ?? {}) as { locked?: unknown };
    const locked = body.locked === true || body.locked === 1 ? 1 : 0;
    const now = Date.now();
    // 锁与正文同行：没有产出也能先锁（内容是空串），解锁不丢字。
    db.prepare(
      "INSERT INTO studio_stage_outputs (project_id, stage_key, content, updated_at, locked) VALUES (?, ?, '', ?, ?)" +
        " ON CONFLICT(project_id, stage_key) DO UPDATE SET locked=excluded.locked, updated_at=excluded.updated_at",
    ).run(id, stageKey, now, locked);
    return reply.send({ ok: true, stageKey, locked: Boolean(locked) });
  });

  app.get("/api/studio/projects/:id/settings", async (request, reply) => {
    const { id } = request.params as { id: string };
    const exists = db.prepare("SELECT id FROM studio_projects WHERE id=?").get(id);
    if (!exists) return reply.code(404).send({ error: "project not found" });
    const row = db.prepare("SELECT * FROM studio_settings WHERE project_id=?").get(id) as
      | {
          provider_id: string; temperature: number; image_mode: string; width: number; height: number; updated_at: number;
          style: string; lighting: string; lens: string; composition: string; rhythm: string; negative: string;
        }
      | undefined;
    if (!row) return reply.send({ settings: { ...DEFAULT_SETTINGS } });
    return reply.send({
      settings: {
        providerId: row.provider_id,
        temperature: row.temperature,
        imageMode: row.image_mode,
        width: row.width,
        height: row.height,
        style: row.style ?? "",
        lighting: row.lighting ?? "",
        lens: row.lens ?? "",
        composition: row.composition ?? "",
        rhythm: row.rhythm ?? "",
        negative: row.negative ?? "",
        updatedAt: row.updated_at,
      } satisfies StudioSettings,
    });
  });

  app.put("/api/studio/projects/:id/settings", async (request, reply) => {
    const { id } = request.params as { id: string };
    const exists = db.prepare("SELECT id FROM studio_projects WHERE id=?").get(id);
    if (!exists) return reply.code(404).send({ error: "project not found" });
    const body = (request.body ?? {}) as Record<string, unknown>;
    const current = (db.prepare("SELECT * FROM studio_settings WHERE project_id=?").get(id) as
      | {
          provider_id: string; temperature: number; image_mode: string; width: number; height: number; updated_at: number;
          style: string; lighting: string; lens: string; composition: string; rhythm: string; negative: string;
        }
      | undefined) ?? {
      provider_id: "",
      temperature: DEFAULT_SETTINGS.temperature,
      image_mode: DEFAULT_SETTINGS.imageMode,
      width: DEFAULT_SETTINGS.width,
      height: DEFAULT_SETTINGS.height,
      style: "", lighting: "", lens: "", composition: "", rhythm: "", negative: "",
      updated_at: 0,
    };
    const temperatureRaw = body.temperature === undefined ? current.temperature : Number(body.temperature);
    const temperature = Number.isFinite(temperatureRaw) ? Math.min(2, Math.max(0, temperatureRaw)) : current.temperature;
    const width = body.width === undefined ? current.width : Math.round(Number(body.width)) || current.width;
    const height = body.height === undefined ? current.height : Math.round(Number(body.height)) || current.height;
    const providerId = body.providerId === undefined ? current.provider_id : String(body.providerId ?? "").slice(0, 80);
    const imageMode = body.imageMode === undefined ? current.image_mode : ["t2i", "i2i", "t2v", "i2v"].includes(String(body.imageMode)) ? String(body.imageMode) : current.image_mode;
    const text = (key: keyof typeof current, limit: number) =>
      body[key] === undefined ? String(current[key] ?? "") : String(body[key] ?? "").slice(0, limit);
    const style = text("style", 300);
    const lighting = text("lighting", 200);
    const lens = text("lens", 200);
    const composition = text("composition", 200);
    const rhythm = text("rhythm", 200);
    const negative = text("negative", 400);
    const now = Date.now();
    db.prepare(
      "INSERT INTO studio_settings (project_id, provider_id, temperature, image_mode, width, height, style, lighting, lens, composition, rhythm, negative, updated_at)" +
        " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)" +
        " ON CONFLICT(project_id) DO UPDATE SET provider_id=excluded.provider_id, temperature=excluded.temperature," +
        " image_mode=excluded.image_mode, width=excluded.width, height=excluded.height, style=excluded.style," +
        " lighting=excluded.lighting, lens=excluded.lens, composition=excluded.composition, rhythm=excluded.rhythm," +
        " negative=excluded.negative, updated_at=excluded.updated_at",
    ).run(id, providerId, temperature, imageMode, width, height, style, lighting, lens, composition, rhythm, negative, now);
    return reply.send({
      ok: true,
      settings: { providerId, temperature, imageMode, width, height, style, lighting, lens, composition, rhythm, negative, updatedAt: now } satisfies StudioSettings,
    });
  });
}
