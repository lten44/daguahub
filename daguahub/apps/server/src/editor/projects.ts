import type { FastifyInstance } from "fastify";
import type { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import type { EditorClip, EditorDoc, EditorProjectRecord, EditorProjectSummary, EditorTextStyle, EditorTrack, EditorTransition } from "@daguahub/core";

/**
 * 剪辑台工程：一个工程 = 一份时间线文档（帧为单位，fps 默认 24）。
 *
 * 为什么独立建表、不塞进画布节点 data：
 *  - 画布 `PUT /api/canvas` 有 8MB 整画布预算，长片时间线会直接把它撑爆；
 *  - 剪辑工程的读写频率远高于画布（每次拖片段都存），需要 revision 乐观锁单独管；
 *  - 导演台 / 生成面板 / 成片导出都要读同一份工程，塞节点里等于只有画布能看到。
 */

export const EDITOR_VERSION = 1;
export const DEFAULT_FPS = 24;

interface ProjectRow {
  id: string;
  name: string;
  doc_json: string;
  revision: number;
  created_at: number;
  updated_at: number;
}

/** 空工程：一视频轨 + 一音频轨，和 FreeVideo 的 emptyProject 同构。 */
export function emptyDoc(): EditorDoc {
  return {
    version: EDITOR_VERSION,
    fps: DEFAULT_FPS,
    width: 1344,
    height: 768,
    tracks: [
      { id: "v1", kind: "video", clips: [] },
      { id: "a1", kind: "audio", clips: [] },
    ],
  };
}

/** 只保留认识的字段，挡住前端塞进来的野数据。 */
export function sanitizeDoc(input: unknown): EditorDoc {
  const base = emptyDoc();
  if (!input || typeof input !== "object") return base;
  const raw = input as Partial<EditorDoc>;
  const fps = Number(raw.fps);
  const tracks = Array.isArray(raw.tracks)
    ? raw.tracks
        .filter(track => track && typeof track === "object")
        .slice(0, 12)
        .map((track, index) => sanitizeTrack(track, index))
    : base.tracks;
  return {
    version: EDITOR_VERSION,
    fps: Number.isFinite(fps) && fps >= 1 && fps <= 120 ? fps : DEFAULT_FPS,
    width: clampInt(raw.width, 16, 8192, base.width),
    height: clampInt(raw.height, 16, 8192, base.height),
    tracks: tracks.length ? tracks : base.tracks,
  };
}

function sanitizeTrack(track: Partial<EditorTrack>, index: number): EditorTrack {
  const kind = track.kind === "audio" || track.kind === "text" || track.kind === "subtitle" ? track.kind : "video";
  const clips = Array.isArray(track.clips) ? track.clips.filter(clip => clip && typeof clip === "object").slice(0, 500).map(sanitizeClip) : [];
  return { id: typeof track.id === "string" && track.id ? track.id : `t${index + 1}`, kind, clips };
}

function sanitizeClip(clip: Partial<EditorClip>): EditorClip {
  const source = clip.source && typeof clip.source === "object" ? clip.source : { kind: "import" as const };
  return {
    id: typeof clip.id === "string" && clip.id ? clip.id : `c${randomUUID().slice(0, 8)}`,
    source: {
      kind: source.kind === "work" || source.kind === "generated" ? source.kind : "import",
      id: typeof source.id === "string" ? source.id : undefined,
      url: typeof source.url === "string" ? source.url : undefined,
    },
    in: clampInt(clip.in, 0, Number.MAX_SAFE_INTEGER, 0),
    frames: clampInt(clip.frames, 1, Number.MAX_SAFE_INTEGER, 1),
    start: clampInt(clip.start, 0, Number.MAX_SAFE_INTEGER, 0),
    speed: typeof clip.speed === "number" && clip.speed >= 0.25 && clip.speed <= 4 ? clip.speed : undefined,
    reverse: clip.reverse === true || undefined,
    speedAudio: clip.speedAudio === "mute" ? "mute" : clip.speedAudio === "follow" ? "follow" : undefined,
    volume: typeof clip.volume === "number" && clip.volume >= 0 && clip.volume <= 2 ? clip.volume : undefined,
    text: typeof clip.text === "string" ? clip.text.slice(0, 8000) : undefined,
    textStyle: sanitizeTextStyle(clip.textStyle),
    transition: sanitizeTransition(clip.transition),
    note: typeof clip.note === "string" ? clip.note.slice(0, 500) : undefined,
    link: typeof clip.link === "string" ? clip.link : undefined,
    jobId: typeof clip.jobId === "string" ? clip.jobId : undefined,
  };
}

function clampInt<T extends number>(value: unknown, min: number, max: number, fallback: T): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

const TEXT_POSITIONS = new Set(["top", "middle", "bottom"]);

/** 字幕样式只保留能影响烧录的字段：多余键丢掉，越界值夹回去。 */
function sanitizeTextStyle(style: EditorTextStyle | undefined): EditorTextStyle | undefined {
  if (!style || typeof style !== "object") return undefined;
  const size = typeof style.size === "number" && Number.isFinite(style.size) ? clampInt(style.size, 8, 200, 0) : undefined;
  const color = typeof style.color === "string" && /^#[0-9a-fA-F]{3,8}$/.test(style.color) ? style.color : undefined;
  const position = typeof style.position === "string" && TEXT_POSITIONS.has(style.position) ? style.position as EditorTextStyle["position"] : undefined;
  const bold = style.bold === true ? true : undefined;
  const next: EditorTextStyle = {};
  if (size) next.size = size;
  if (color) next.color = color;
  if (position) next.position = position;
  if (bold) next.bold = bold;
  return Object.keys(next).length > 0 ? next : undefined;
}

const TRANSITION_TYPES = new Set(["fade", "fadeblack", "fadewhite"]);
/** 转场上限 2 秒（按 24fps 就是 48 帧），再长就盖掉整段画面了。 */
const TRANSITION_MAX_FRAMES = 48;

function sanitizeTransition(transition: EditorTransition | undefined): EditorTransition | undefined {
  if (!transition || typeof transition !== "object") return undefined;
  const type = typeof transition.type === "string" && TRANSITION_TYPES.has(transition.type)
    ? transition.type as EditorTransition["type"]
    : "fade";
  const frames = clampInt(transition.frames, 1, TRANSITION_MAX_FRAMES, 0);
  if (!frames) return undefined;
  return { type, frames };
}

export function docDurationFrames(doc: EditorDoc): number {
  let end = 0;
  for (const track of doc.tracks) {
    for (const clip of track.clips) end = Math.max(end, clip.start + clip.frames);
  }
  return end;
}

function toRecord(row: ProjectRow): EditorProjectRecord {
  let doc: EditorDoc;
  try {
    doc = sanitizeDoc(JSON.parse(row.doc_json || "{}"));
  } catch {
    doc = emptyDoc();
  }
  return { id: row.id, name: row.name, doc, revision: row.revision, createdAt: row.created_at, updatedAt: row.updated_at };
}

function toSummary(row: ProjectRow, doc: EditorDoc): EditorProjectSummary {
  const videoTrack = doc.tracks.find(track => track.kind === "video");
  const cover = videoTrack?.clips.slice().sort((a, b) => a.start - b.start).find(clip => clip.source.url);
  return {
    id: row.id,
    name: row.name,
    durationFrames: docDurationFrames(doc),
    trackCount: doc.tracks.length,
    clipCount: doc.tracks.reduce((sum, track) => sum + track.clips.length, 0),
    coverUrl: cover?.source.url,
    revision: row.revision,
    updatedAt: row.updated_at,
  };
}

export function registerEditorProjects(app: FastifyInstance, db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS editor_projects (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      doc_json TEXT NOT NULL DEFAULT '{}',
      revision INTEGER NOT NULL DEFAULT 1,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_editor_projects_updated ON editor_projects(updated_at DESC);
  `);

  const load = (id: string) => db.prepare("SELECT * FROM editor_projects WHERE id = ?").get(id) as unknown as ProjectRow | undefined;

  app.get("/api/editor/projects", async () => {
    const rows = db.prepare("SELECT * FROM editor_projects ORDER BY updated_at DESC").all() as unknown as ProjectRow[];
    return { projects: rows.map(row => toSummary(row, toRecord(row).doc)) };
  });

  app.post("/api/editor/projects", async (request, reply) => {
    const body = (request.body ?? {}) as { name?: unknown; doc?: unknown };
    const name = String(body.name ?? "").trim() || "未命名剪辑";
    const doc = body.doc ? sanitizeDoc(body.doc) : emptyDoc();
    const id = randomUUID();
    const now = Date.now();
    db.prepare("INSERT INTO editor_projects (id, name, doc_json, revision, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?)").run(
      id,
      name.slice(0, 120),
      JSON.stringify(doc),
      now,
      now,
    );
    const row = load(id);
    if (!row) return reply.code(500).send({ error: "created but not readable" });
    return { project: toRecord(row) };
  });

  app.get("/api/editor/projects/:id", async (request, reply) => {
    const { id } = request.params as { id: string };
    const row = load(id);
    if (!row) return reply.code(404).send({ error: "project not found" });
    return { project: toRecord(row) };
  });

  app.put("/api/editor/projects/:id", async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as { name?: unknown; doc?: unknown; revision?: unknown };
    const row = load(id);
    if (!row) return reply.code(404).send({ error: "project not found" });
    const expected = Number(body.revision);
    if (Number.isFinite(expected) && expected !== row.revision) {
      return reply.code(409).send({ error: "revision conflict", revision: row.revision, project: toRecord(row) });
    }
    const doc = body.doc ? sanitizeDoc(body.doc) : toRecord(row).doc;
    const name = body.name === undefined ? row.name : String(body.name).slice(0, 120);
    const now = Date.now();
    db.prepare("UPDATE editor_projects SET name = ?, doc_json = ?, revision = ?, updated_at = ? WHERE id = ?").run(
      name,
      JSON.stringify(doc),
      row.revision + 1,
      now,
      id,
    );
    const next = load(id);
    if (!next) return reply.code(500).send({ error: "updated but not readable" });
    return { project: toRecord(next) };
  });

  app.delete("/api/editor/projects/:id", async (request, reply) => {
    const { id } = request.params as { id: string };
    const result = db.prepare("DELETE FROM editor_projects WHERE id = ?").run(id);
    if (!result.changes) return reply.code(404).send({ error: "project not found" });
    return { ok: true };
  });

  app.post("/api/editor/projects/:id/duplicate", async (request, reply) => {
    const { id } = request.params as { id: string };
    const row = load(id);
    if (!row) return reply.code(404).send({ error: "project not found" });
    const newId = randomUUID();
    const now = Date.now();
    const copied = toRecord(row).doc;
    db.prepare("INSERT INTO editor_projects (id, name, doc_json, revision, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?)").run(
      newId,
      `${row.name} (副本)`.slice(0, 120),
      JSON.stringify(copied),
      now,
      now,
    );
    const created = load(newId);
    if (!created) return reply.code(500).send({ error: "duplicated but not readable" });
    return { project: toRecord(created) };
  });
}
