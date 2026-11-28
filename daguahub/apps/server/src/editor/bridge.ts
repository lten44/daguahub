import type { FastifyInstance } from "fastify";
import type { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import type { EditorClip, EditorDoc } from "@daguahub/core";
import { DEFAULT_FPS, EDITOR_VERSION, emptyDoc } from "./projects.js";
import { pipelineView } from "./stages.js";

interface ShotInput {
  title?: string;
  url?: string;
  durationSeconds?: number;
  note?: string;
}

function clampSeconds(value: unknown): number {
  const seconds = Number(value);
  if (!Number.isFinite(seconds) || seconds <= 0) return 3;
  return Math.min(15, Math.max(0.5, seconds));
}

/** 把一组镜头脚本转成剪辑工程文档：每个有 url 的镜头落成一个视频 clip，按顺序排开。 */
function docFromShots(shots: ShotInput[]): EditorDoc {
  const doc = emptyDoc();
  doc.version = EDITOR_VERSION;
  doc.fps = DEFAULT_FPS;
  const videoTrack = doc.tracks.find(track => track.kind === "video");
  if (!videoTrack) return doc;
  let cursor = 0;
  const clips: EditorClip[] = [];
  for (const [index, shot] of shots.entries()) {
    if (!shot.url) continue;
    const frames = Math.max(1, Math.round(clampSeconds(shot.durationSeconds) * DEFAULT_FPS));
    clips.push({
      id: `c${index + 1}`,
      source: { kind: "import", url: shot.url },
      in: 0,
      frames,
      start: cursor,
      note: shot.note ?? shot.title,
    });
    cursor += frames;
  }
  videoTrack.clips = clips;
  return doc;
}

export function registerEditorBridge(app: FastifyInstance, db: DatabaseSync): void {
  app.get("/api/editor/stages", async () => pipelineView());

  app.post("/api/editor/import-storyboard", async (request, reply) => {
    const body = (request.body ?? {}) as { name?: unknown; shots?: unknown };
    const shots = Array.isArray(body.shots) ? (body.shots as ShotInput[]) : [];
    if (shots.length === 0) return reply.code(400).send({ error: "shots 不能为空" });
    const name = String(body.name ?? "").trim() || "导入分镜";
    const doc = docFromShots(shots);
    const id = randomUUID();
    const now = Date.now();
    db.exec(`CREATE TABLE IF NOT EXISTS editor_projects (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, doc_json TEXT NOT NULL DEFAULT '{}',
      revision INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
    )`);
    db.prepare("INSERT INTO editor_projects (id, name, doc_json, revision, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?)").run(
      id,
      name.slice(0, 120),
      JSON.stringify(doc),
      now,
      now,
    );
    return { project: { id, name, revision: 1, doc, createdAt: now, updatedAt: now }, importedClipCount: doc.tracks[0]?.clips.length ?? 0 };
  });

  app.post("/api/editor/import-cast", async (request, reply) => {
    const body = (request.body ?? {}) as { cardIds?: unknown };
    const cardIds = Array.isArray(body.cardIds) ? body.cardIds.map(String) : [];
    if (cardIds.length === 0) return reply.code(400).send({ error: "cardIds 不能为空" });
    const references: { cardId: string; name: string; slotKey: string; url: string }[] = [];
    const statement = db.prepare("SELECT id, name, slots_json, cover_slot FROM asset_cards WHERE id = ?");
    for (const cardId of cardIds) {
      const row = statement.get(cardId) as { id: string; name: string; slots_json: string; cover_slot: string | null } | undefined;
      if (!row) continue;
      let slots: { key: string; url?: string }[] = [];
      try { slots = JSON.parse(row.slots_json) as { key: string; url?: string }[]; } catch { slots = []; }
      const chosen = slots.find(slot => slot.key === row.cover_slot && slot.url) ?? slots.find(slot => slot.url);
      if (chosen?.url) references.push({ cardId: row.id, name: row.name, slotKey: chosen.key, url: chosen.url });
    }
    return { references };
  });
}
