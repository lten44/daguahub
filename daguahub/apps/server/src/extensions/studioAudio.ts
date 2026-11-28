import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { FastifyInstance } from "fastify";

/**
 * 成片台音轨：项目级 BGM / 音效素材。
 *
 * 与 voices.ts 的台词配音分开管——台词是逐镜跟着镜头走的，BGM 与音效是整条片子的轨道。
 * 素材统一落在 data/audio/，合成成片时由 studioCut 混进去（音量、起点、淡入淡出、循环）。
 */

export type AudioKind = "bgm" | "sfx";

export interface StudioAudio {
  id: string;
  projectId: string;
  kind: AudioKind;
  name: string;
  fileName: string;
  mime: string;
  bytes: number;
  gainDb: number;
  startSec: number;
  loop: boolean;
  fadeIn: number;
  fadeOut: number;
  createdAt: number;
  url: string;
}

interface AudioRow {
  id: string;
  project_id: string;
  kind: string;
  name: string;
  file_name: string;
  mime: string;
  bytes: number;
  gain_db: number;
  start_sec: number;
  loop: number;
  fade_in: number;
  fade_out: number;
  created_at: number;
}

const MAX_BYTES = 40 * 1024 * 1024;

const MIME_BY_EXT: Record<string, string> = {
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".m4a": "audio/mp4",
  ".aac": "audio/aac",
  ".ogg": "audio/ogg",
  ".flac": "audio/flac",
};

function safeExt(mime: string, name: string): string {
  const byName = path.extname(name).toLowerCase();
  if (MIME_BY_EXT[byName]) return byName;
  const byMime: Record<string, string> = {
    "audio/mpeg": ".mp3",
    "audio/mp3": ".mp3",
    "audio/wav": ".wav",
    "audio/x-wav": ".wav",
    "audio/wave": ".wav",
    "audio/mp4": ".m4a",
    "audio/x-m4a": ".m4a",
    "audio/aac": ".aac",
    "audio/ogg": ".ogg",
    "audio/flac": ".flac",
  };
  return byMime[mime] ?? ".mp3";
}

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, num));
}

export interface RegisterStudioAudioOptions {
  dataDir: string;
}

export function registerStudioAudio(app: FastifyInstance, db: DatabaseSync, options: RegisterStudioAudioOptions) {
  const audioDir = path.join(options.dataDir, "audio");
  mkdirSync(audioDir, { recursive: true });

  db.exec(`CREATE TABLE IF NOT EXISTS studio_audio (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'bgm',
    name TEXT NOT NULL DEFAULT '',
    file_name TEXT NOT NULL,
    mime TEXT NOT NULL DEFAULT 'audio/mpeg',
    bytes INTEGER NOT NULL DEFAULT 0,
    gain_db REAL NOT NULL DEFAULT -12,
    start_sec REAL NOT NULL DEFAULT 0,
    loop INTEGER NOT NULL DEFAULT 0,
    fade_in REAL NOT NULL DEFAULT 0,
    fade_out REAL NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL DEFAULT 0
  )`);
  db.exec("CREATE INDEX IF NOT EXISTS idx_studio_audio_project ON studio_audio(project_id, created_at)");

  const toPublic = (row: AudioRow): StudioAudio => ({
    id: row.id,
    projectId: row.project_id,
    kind: row.kind === "sfx" ? "sfx" : "bgm",
    name: row.name,
    fileName: row.file_name,
    mime: row.mime,
    bytes: row.bytes,
    gainDb: row.gain_db,
    startSec: row.start_sec,
    loop: row.loop === 1,
    fadeIn: row.fade_in,
    fadeOut: row.fade_out,
    createdAt: row.created_at,
    url: `/api/studio/audio/${row.id}/file`,
  });

  const list = (projectId: string): StudioAudio[] => {
    const rows = db.prepare("SELECT * FROM studio_audio WHERE project_id = ? ORDER BY created_at ASC").all(projectId) as unknown as AudioRow[];
    return rows.map(toPublic);
  };

  /** 合成成片时用：拿到磁盘绝对路径，路径不存在就跳过。 */
  const filesFor = (projectId: string): { track: StudioAudio; file: string }[] => {
    const rows = db.prepare("SELECT * FROM studio_audio WHERE project_id = ? ORDER BY created_at ASC").all(projectId) as unknown as AudioRow[];
    return rows
      .map(row => ({ track: toPublic(row), file: path.join(audioDir, row.file_name) }))
      .filter(item => existsSync(item.file));
  };

  app.get<{ Params: { id: string } }>("/api/studio/projects/:id/audio", async request => ({
    tracks: list(request.params.id),
  }));

  app.post<{ Params: { id: string }; Body: { kind?: string; name?: string; dataBase64?: string; mime?: string; gainDb?: number; loop?: boolean; startSec?: number; fadeIn?: number; fadeOut?: number } }>(
    "/api/studio/projects/:id/audio",
    async (request, reply) => {
      const body = request.body ?? {};
      const raw = typeof body.dataBase64 === "string" ? body.dataBase64 : "";
      const base64 = raw.startsWith("data:") ? raw.slice(raw.indexOf(",") + 1) : raw;
      if (!base64) return reply.code(400).send({ error: "缺少音频数据" });
      let buffer: Buffer;
      try {
        buffer = Buffer.from(base64, "base64");
      } catch {
        return reply.code(400).send({ error: "音频数据不是合法 base64" });
      }
      if (!buffer.length) return reply.code(400).send({ error: "音频数据为空" });
      if (buffer.length > MAX_BYTES) return reply.code(413).send({ error: `音频超过 ${Math.round(MAX_BYTES / 1024 / 1024)}MB` });

      const kind: AudioKind = body.kind === "sfx" ? "sfx" : "bgm";
      const mime = typeof body.mime === "string" && body.mime ? body.mime : "audio/mpeg";
      const ext = safeExt(mime, typeof body.name === "string" ? body.name : "");
      const id = `au_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
      const fileName = `${id}${ext}`;
      writeFileSync(path.join(audioDir, fileName), buffer);
      const now = Date.now();
      db.prepare(
        `INSERT INTO studio_audio (id, project_id, kind, name, file_name, mime, bytes, gain_db, start_sec, loop, fade_in, fade_out, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        id,
        request.params.id,
        kind,
        (typeof body.name === "string" && body.name.trim()) || `音轨 ${fileName}`,
        fileName,
        mime,
        buffer.length,
        clampNumber(body.gainDb, -40, 12, kind === "bgm" ? -12 : -6),
        clampNumber(body.startSec, 0, 3600, 0),
        body.loop === undefined ? (kind === "bgm" ? 1 : 0) : body.loop ? 1 : 0,
        clampNumber(body.fadeIn, 0, 30, 0),
        clampNumber(body.fadeOut, 0, 30, 0),
        now,
      );
      const row = db.prepare("SELECT * FROM studio_audio WHERE id = ?").get(id) as unknown as AudioRow;
      return reply.send({ track: toPublic(row), bytes: buffer.length });
    },
  );

  app.patch<{ Params: { id: string; audioId: string }; Body: { gainDb?: number; startSec?: number; loop?: boolean; fadeIn?: number; fadeOut?: number; name?: string; kind?: string } }>(
    "/api/studio/projects/:id/audio/:audioId",
    async (request, reply) => {
      const row = db.prepare("SELECT * FROM studio_audio WHERE id = ? AND project_id = ?").get(request.params.audioId, request.params.id) as unknown as AudioRow | undefined;
      if (!row) return reply.code(404).send({ error: "音轨不存在" });
      const body = request.body ?? {};
      db.prepare("UPDATE studio_audio SET gain_db = ?, start_sec = ?, loop = ?, fade_in = ?, fade_out = ?, name = ?, kind = ? WHERE id = ?").run(
        body.gainDb === undefined ? row.gain_db : clampNumber(body.gainDb, -40, 12, row.gain_db),
        body.startSec === undefined ? row.start_sec : clampNumber(body.startSec, 0, 3600, row.start_sec),
        body.loop === undefined ? row.loop : body.loop ? 1 : 0,
        body.fadeIn === undefined ? row.fade_in : clampNumber(body.fadeIn, 0, 30, row.fade_in),
        body.fadeOut === undefined ? row.fade_out : clampNumber(body.fadeOut, 0, 30, row.fade_out),
        typeof body.name === "string" && body.name.trim() ? body.name.trim().slice(0, 120) : row.name,
        body.kind === "sfx" || body.kind === "bgm" ? body.kind : row.kind,
        row.id,
      );
      const fresh = db.prepare("SELECT * FROM studio_audio WHERE id = ?").get(row.id) as unknown as AudioRow;
      return reply.send({ track: toPublic(fresh) });
    },
  );

  app.delete<{ Params: { id: string; audioId: string } }>("/api/studio/projects/:id/audio/:audioId", async (request, reply) => {
    const row = db.prepare("SELECT * FROM studio_audio WHERE id = ? AND project_id = ?").get(request.params.audioId, request.params.id) as unknown as AudioRow | undefined;
    if (!row) return reply.code(404).send({ error: "音轨不存在" });
    db.prepare("DELETE FROM studio_audio WHERE id = ?").run(row.id);
    return reply.send({ ok: true });
  });

  app.get<{ Params: { id: string } }>("/api/studio/audio/:id/file", async (request, reply) => {
    const row = db.prepare("SELECT * FROM studio_audio WHERE id = ?").get(request.params.id) as unknown as AudioRow | undefined;
    if (!row) return reply.code(404).send({ error: "音轨不存在" });
    const file = path.join(audioDir, row.file_name);
    if (!existsSync(file)) return reply.code(404).send({ error: "音频文件已丢失" });
    const stat = statSync(file);
    return reply
      .header("content-type", row.mime || "audio/mpeg")
      .header("content-length", String(stat.size))
      .header("accept-ranges", "none")
      .header("cache-control", "no-store")
      .send(readFileSync(file));
  });

  return { list, filesFor };
}
