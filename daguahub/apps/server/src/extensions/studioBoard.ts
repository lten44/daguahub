import type { BoardRenderOutput, BoardShot } from "@daguahub/core";
import type { FastifyInstance } from "fastify";
import type { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";

export type { BoardShot };

interface ShotInput {
  shotSize?: unknown;
  cameraMove?: unknown;
  durationSec?: unknown;
  description?: unknown;
  dialogue?: unknown;
  videoPrompt?: unknown;
  characterId?: unknown;
  voiceId?: unknown;
  referencePath?: unknown;
  referenceCategory?: unknown;
}

function rowToShot(row: Record<string, unknown>): BoardShot {
  let renderOutputs: BoardRenderOutput[] = [];
  if (typeof row.render_outputs === "string" && row.render_outputs) {
    try {
      const parsed = JSON.parse(row.render_outputs);
      if (Array.isArray(parsed)) {
        renderOutputs = parsed.filter(
          (item): item is BoardRenderOutput => Boolean(item) && typeof item === "object",
        );
      }
    } catch {
      renderOutputs = [];
    }
  }
  return {
    id: String(row.id),
    projectId: String(row.project_id),
    episodeId: String(row.episode_id ?? ""),
    index: Number(row.shot_index),
    shotSize: String(row.shot_size ?? ""),
    cameraMove: String(row.camera_move ?? ""),
    durationSec: Number(row.duration_sec ?? 0),
    description: String(row.description ?? ""),
    dialogue: String(row.dialogue ?? ""),
    videoPrompt: String(row.video_prompt ?? ""),
    characterId: String(row.character_id ?? ""),
    voiceId: String(row.voice_id ?? ""),
    referencePath: String(row.reference_path ?? ""),
    referenceCategory: String(row.reference_category ?? "scenes"),
    renderJobId: String(row.render_job_id ?? ""),
    renderStatus: String(row.render_status ?? ""),
    renderOutputs,
  };
}

function normalizeShot(raw: ShotInput, index: number) {
  const duration = Number(raw.durationSec);
  return {
    shotSize: typeof raw.shotSize === "string" ? raw.shotSize.slice(0, 40) : "",
    cameraMove: typeof raw.cameraMove === "string" ? raw.cameraMove.slice(0, 60) : "",
    durationSec: Number.isFinite(duration) && duration > 0 ? Math.min(duration, 600) : 0,
    description: typeof raw.description === "string" ? raw.description.slice(0, 4000) : "",
    dialogue: typeof raw.dialogue === "string" ? raw.dialogue.slice(0, 4000) : "",
    videoPrompt: typeof raw.videoPrompt === "string" ? raw.videoPrompt.slice(0, 8000) : "",
    characterId: typeof raw.characterId === "string" ? raw.characterId.slice(0, 80) : "",
    voiceId: typeof raw.voiceId === "string" ? raw.voiceId.slice(0, 80) : "",
    referencePath: typeof raw.referencePath === "string" ? raw.referencePath.slice(0, 400) : "",
    referenceCategory: typeof raw.referenceCategory === "string" && raw.referenceCategory ? raw.referenceCategory.slice(0, 40) : "scenes",
    index,
  };
}

const SHOT_SIZE_PREFIX = /^(远景|全景|中景|近景|特写|大特写|中近景|中全景|俯拍|仰拍)\s*[：:，,]?\s*/;

/** 把一段分镜文本解析成镜头数组（与前端 BoardWorkspace.parseBoardText 同一规则）。 */
export function parseBoardText(text: string): ShotInput[] {
  const lines = String(text ?? "")
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(Boolean);
  return lines.map(line => {
    const cleaned = line.replace(/^(\d+[.、)]|镜\s*\d+[:：]?|镜头\s*\d+[:：]?)\s*/, "").trim();
    const bracket = cleaned.match(/^[【\[]([^】\]]{1,12})[】\]]\s*(.*)$/);
    const prefix = cleaned.match(SHOT_SIZE_PREFIX);
    if (bracket) return { shotSize: bracket[1], description: bracket[2] };
    if (prefix) return { shotSize: prefix[1], description: cleaned.slice(prefix[0].length) };
    return { description: cleaned };
  });
}

function ensureEpisodeColumn(db: DatabaseSync): void {
  const info = db.prepare("PRAGMA table_info(studio_shots)").all() as { name: string }[];
  if (!info.some(row => row.name === "episode_id")) {
    db.exec("ALTER TABLE studio_shots ADD COLUMN episode_id TEXT NOT NULL DEFAULT ''");
  }
}

export function hasStudioBoardTable(db: DatabaseSync): boolean {
  const row = db
    .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='studio_shots'")
    .get() as { name?: string } | undefined;
  return Boolean(row?.name);
}

export function registerStudioBoard(app: FastifyInstance, db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS studio_shots (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      episode_id TEXT NOT NULL DEFAULT '',
      shot_index INTEGER NOT NULL,
      shot_size TEXT NOT NULL DEFAULT '',
      camera_move TEXT NOT NULL DEFAULT '',
      duration_sec REAL NOT NULL DEFAULT 0,
      description TEXT NOT NULL DEFAULT '',
      dialogue TEXT NOT NULL DEFAULT '',
      video_prompt TEXT NOT NULL DEFAULT '',
      character_id TEXT NOT NULL DEFAULT '',
      voice_id TEXT NOT NULL DEFAULT '',
      reference_path TEXT NOT NULL DEFAULT '',
      reference_category TEXT NOT NULL DEFAULT 'scenes',
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_studio_shots_project ON studio_shots(project_id, episode_id, shot_index);
  `);
  ensureEpisodeColumn(db);
  // 让分镜表总是带齐生成字段（旧库 ALTER 补齐）
  const cols = (db.prepare("PRAGMA table_info(studio_shots)").all() as { name: string }[]).map(row => row.name);
  if (!cols.includes("render_job_id")) db.exec("ALTER TABLE studio_shots ADD COLUMN render_job_id TEXT NOT NULL DEFAULT ''");
  if (!cols.includes("render_status")) db.exec("ALTER TABLE studio_shots ADD COLUMN render_status TEXT NOT NULL DEFAULT ''");
  if (!cols.includes("render_outputs")) db.exec("ALTER TABLE studio_shots ADD COLUMN render_outputs TEXT NOT NULL DEFAULT ''");
  if (!cols.includes("render_updated_at")) db.exec("ALTER TABLE studio_shots ADD COLUMN render_updated_at INTEGER NOT NULL DEFAULT 0");
  if (!cols.includes("character_id")) db.exec("ALTER TABLE studio_shots ADD COLUMN character_id TEXT NOT NULL DEFAULT ''");
  if (!cols.includes("voice_id")) db.exec("ALTER TABLE studio_shots ADD COLUMN voice_id TEXT NOT NULL DEFAULT ''");
  if (!cols.includes("reference_path")) db.exec("ALTER TABLE studio_shots ADD COLUMN reference_path TEXT NOT NULL DEFAULT ''");
  if (!cols.includes("reference_category")) db.exec("ALTER TABLE studio_shots ADD COLUMN reference_category TEXT NOT NULL DEFAULT 'scenes'");

  const projectExists = (id: string) =>
    Boolean(db.prepare("SELECT id FROM studio_projects WHERE id = ?").get(id));

  const listShots = (projectId: string, episodeId: string): BoardShot[] => {
    const rows = db
      .prepare("SELECT * FROM studio_shots WHERE project_id = ? AND episode_id = ? ORDER BY shot_index ASC")
      .all(projectId, episodeId) as unknown as Record<string, unknown>[];
    return rows.map(rowToShot);
  };

  const resolveEpisode = (query: unknown): string => (typeof query === "string" ? query : "");

  const replaceShots = (projectId: string, episodeId: string, incoming: ShotInput[]): void => {
    const now = Date.now();
    // PUT 是「整集重写」：行会被删了重建。但出图进度不在正文里，必须先按镜号把旧行的
    // render_* 抄回来，否则改一句台词就会把整集已生成的画面记录清空。
    const previous = new Map(
      (db.prepare("SELECT * FROM studio_shots WHERE project_id = ? AND episode_id = ? ORDER BY shot_index ASC").all(projectId, episodeId) as unknown as Record<string, unknown>[])
        .map(row => [Number(row.shot_index), row]),
    );
    db.exec("BEGIN");
    try {
      db.prepare("DELETE FROM studio_shots WHERE project_id = ? AND episode_id = ?").run(projectId, episodeId);
      const insert = db.prepare(
        "INSERT INTO studio_shots (id, project_id, episode_id, shot_index, shot_size, camera_move, duration_sec, description, dialogue, video_prompt, character_id, voice_id, reference_path, reference_category, render_job_id, render_status, render_outputs, render_updated_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      );
      incoming.forEach((raw, index) => {
        const shot = normalizeShot(raw, index);
        const old = previous.get(index);
        insert.run(
          randomUUID(),
          projectId,
          episodeId,
          shot.index,
          shot.shotSize,
          shot.cameraMove,
          shot.durationSec,
          shot.description,
          shot.dialogue,
          shot.videoPrompt,
          shot.characterId,
          shot.voiceId,
          shot.referencePath,
          shot.referenceCategory,
          String(old?.render_job_id ?? ""),
          String(old?.render_status ?? ""),
          typeof old?.render_outputs === "string" ? old.render_outputs : "",
          Number(old?.render_updated_at ?? 0),
          now,
        );
      });
      db.prepare("UPDATE studio_projects SET updated_at = ? WHERE id = ?").run(now, projectId);
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  };

  app.get<{ Params: { id: string }; Querystring: { episodeId?: string } }>("/api/studio/projects/:id/shots", async (request, reply) => {
    if (!projectExists(request.params.id)) return reply.code(404).send({ error: "项目不存在" });
    return { shots: listShots(request.params.id, resolveEpisode(request.query?.episodeId)) };
  });

  app.put<{ Params: { id: string }; Querystring: { episodeId?: string }; Body: { shots?: unknown; episodeId?: unknown } }>(
    "/api/studio/projects/:id/shots",
    async (request, reply) => {
      const projectId = request.params.id;
      if (!projectExists(projectId)) return reply.code(404).send({ error: "项目不存在" });
      const incoming = Array.isArray(request.body?.shots) ? (request.body.shots as ShotInput[]) : null;
      if (!incoming) return reply.code(400).send({ error: "shots 必须是数组" });
      if (incoming.length > 500) return reply.code(400).send({ error: "镜头数量超过上限（500）" });
      const episodeId = resolveEpisode(request.query?.episodeId ?? request.body?.episodeId);

      replaceShots(projectId, episodeId, incoming);
      return { ok: true, shots: listShots(projectId, episodeId) };
    },
  );

  // 单镜局部更新：只改传进来的字段，不碰 render_*，供调度台回填 voiceId 等小改动。
  // （PUT 是整集重写，用它写一个字段会把整集镜头 id 全部换掉，下游引用就断了。）
  const PATCH_COLUMNS: Record<string, { column: string; limit: number }> = {
    shotSize: { column: "shot_size", limit: 40 },
    cameraMove: { column: "camera_move", limit: 60 },
    description: { column: "description", limit: 4000 },
    dialogue: { column: "dialogue", limit: 4000 },
    videoPrompt: { column: "video_prompt", limit: 8000 },
    characterId: { column: "character_id", limit: 80 },
    voiceId: { column: "voice_id", limit: 80 },
    referencePath: { column: "reference_path", limit: 400 },
    referenceCategory: { column: "reference_category", limit: 40 },
  };

  app.patch<{ Params: { id: string; shotId: string }; Body: Record<string, unknown> }>(
    "/api/studio/projects/:id/shots/:shotId",
    async (request, reply) => {
      const projectId = request.params.id;
      if (!projectExists(projectId)) return reply.code(404).send({ error: "项目不存在" });
      const existing = db.prepare("SELECT id FROM studio_shots WHERE id = ? AND project_id = ?").get(request.params.shotId, projectId);
      if (!existing) return reply.code(404).send({ error: "镜头不存在" });

      const body = request.body ?? {};
      const sets: string[] = [];
      // 只会放字符串与数字；声明成 unknown[] 的话展开传给 .run() 过不了类型检查。
      const values: (string | number)[] = [];
      for (const [key, rule] of Object.entries(PATCH_COLUMNS)) {
        if (!(key in body)) continue;
        const raw = body[key];
        if (key === "durationSec") {
          const num = Number(raw);
          sets.push("duration_sec = ?");
          values.push(Number.isFinite(num) && num > 0 ? Math.min(num, 600) : 0);
          continue;
        }
        sets.push(`${rule.column} = ?`);
        values.push(typeof raw === "string" ? raw.slice(0, rule.limit) : "");
      }
      if (!sets.length) return reply.code(400).send({ error: "没有可更新的字段" });
      sets.push("updated_at = ?");
      values.push(Date.now(), request.params.shotId);
      db.prepare(`UPDATE studio_shots SET ${sets.join(", ")} WHERE id = ?`).run(...values);
      const row = db.prepare("SELECT * FROM studio_shots WHERE id = ?").get(request.params.shotId) as unknown as Record<string, unknown>;
      return { ok: true, shot: rowToShot(row) };
    },
  );

  app.post<{ Params: { id: string }; Body: { episodeId?: unknown; text?: unknown } }>(
    "/api/studio/projects/:id/shots/import",
    async (request, reply) => {
      const projectId = request.params.id;
      if (!projectExists(projectId)) return reply.code(404).send({ error: "项目不存在" });
      const text = typeof request.body?.text === "string" ? request.body.text : "";
      if (!text.trim()) return reply.code(400).send({ error: "text 不能为空" });
      const episodeId = resolveEpisode(request.body?.episodeId);
      const parsed = parseBoardText(text);
      if (parsed.length === 0) return reply.code(400).send({ error: "未解析出任何镜头" });
      if (parsed.length > 500) return reply.code(400).send({ error: "镜头数量超过上限（500）" });
      replaceShots(projectId, episodeId, parsed);
      return { ok: true, imported: parsed.length, shots: listShots(projectId, episodeId) };
    },
  );

  app.delete<{ Params: { id: string }; Querystring: { episodeId?: string } }>("/api/studio/projects/:id/shots", async (request, reply) => {
    if (!projectExists(request.params.id)) return reply.code(404).send({ error: "项目不存在" });
    db.prepare("DELETE FROM studio_shots WHERE project_id = ? AND episode_id = ?").run(request.params.id, resolveEpisode(request.query?.episodeId));
    return { ok: true };
  });
}
