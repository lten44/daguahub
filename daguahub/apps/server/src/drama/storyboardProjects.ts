import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { directorConfig } from "../directorSchema.js";

const shot = z.object({
  index: z.number().int().positive(),
  start: z.number().finite().nonnegative(),
  end: z.number().finite().nonnegative(),
  duration: z.number().finite().positive(),
  frameUrl: z.string().optional(), shotSize: z.string().optional(),
  camera: z.string().optional(), action: z.string().optional(),
  promptImage: z.string().optional(), promptVideo: z.string().optional(),
  dialogue: z.string().optional(), transition: z.string().optional(),
  continuity: z.string().optional(), refs: z.array(z.string()).optional(),
  confidence: z.number().finite().optional(),
  characters: z.array(z.string()).optional(),
  sceneId: z.string().optional(),
  useSceneReference: z.boolean().optional(),
  staging: z.string().max(4000).optional(), promptNeedsSync: z.boolean().optional(),
}).passthrough().refine(value => value.end > value.start, "镜头结束时间须晚于开始时间");

export const storyboardDocument = z.object({
  id: z.string().optional(), title: z.string().max(500).optional(),
  source: z.object({ duration: z.number().optional(), width: z.number().optional(),
    height: z.number().optional(), fps: z.number().optional() }).passthrough().optional(),
  format: z.object({ aspect: z.string().optional(), fps: z.number().optional(),
    width: z.number().optional(), height: z.number().optional() }).passthrough().optional(),
  styleBible: z.record(z.string(), z.unknown()).optional(),
  hardwarePlan: z.record(z.string(), z.unknown()).optional(),
  shots: z.array(shot).min(1).max(200),
  director: directorConfig.optional(),
}).passthrough().refine(value => new Set(value.shots.map(item => item.index)).size === value.shots.length,
  "镜号不能重复");

const deliveryPolicy = {
  subtitles: false, nativeVideoAudio: "mute", dialogue: "separate",
  soundEffects: "separate", ambience: "separate", music: "separate", visualTextReviewRequired: true,
} as const;

const rowSchema = z.object({ id: z.string(), version: z.number(),
  title: z.string(), document_json: z.string(), updated_at: z.number() });

export function registerStoryboardProjects(app: FastifyInstance, db: DatabaseSync): void {
  // New storage only: existing canvas/reference data is not migrated or overwritten.
  db.exec(`CREATE TABLE IF NOT EXISTS storyboard_projects (
    id TEXT PRIMARY KEY, title TEXT NOT NULL, version INTEGER NOT NULL,
    document_json TEXT NOT NULL, updated_at INTEGER NOT NULL
  )`);
  const read = db.prepare("SELECT * FROM storyboard_projects WHERE id = ?");
  const list = db.prepare("SELECT id, title, version, updated_at FROM storyboard_projects ORDER BY updated_at DESC");
  const insert = db.prepare("INSERT INTO storyboard_projects VALUES (?, ?, 1, ?, ?)");
  const update = db.prepare(`UPDATE storyboard_projects SET title = ?, version = version + 1,
    document_json = ?, updated_at = ? WHERE id = ? AND version = ?`);
  const toProject = (raw: unknown) => {
    const row = rowSchema.parse(raw);
    return { id: row.id, title: row.title, version: row.version, updatedAt: row.updated_at,
      storyboard: storyboardDocument.parse(JSON.parse(row.document_json)), deliveryPolicy };
  };
  app.get("/api/storyboard/projects", async () => ({ projects: list.all().map(raw => {
    const row = rowSchema.omit({ document_json: true }).parse(raw);
    return { id: row.id, title: row.title, version: row.version, updatedAt: row.updated_at };
  }) }));
  app.post("/api/storyboard/projects", async (request, reply) => {
    const parsed = storyboardDocument.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "分镜数据无效，请检查镜号和时间。" });
    const id = randomUUID();
    insert.run(id, parsed.data.title || "未命名分镜", JSON.stringify(parsed.data), Date.now());
    return reply.code(201).send(toProject(read.get(id)));
  });
  app.get<{ Params: { id: string } }>("/api/storyboard/projects/:id", async (request, reply) => {
    const row = read.get(request.params.id);
    return row ? toProject(row) : reply.code(404).send({ error: "分镜项目不存在。" });
  });
  app.put<{ Params: { id: string } }>("/api/storyboard/projects/:id", async (request, reply) => {
    const parsed = z.object({ version: z.number().int().positive(), storyboard: storyboardDocument }).safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "分镜保存数据无效。" });
    if (!read.get(request.params.id)) return reply.code(404).send({ error: "分镜项目不存在。" });
    const changed = update.run(parsed.data.storyboard.title || "未命名分镜", JSON.stringify(parsed.data.storyboard),
      Date.now(), request.params.id, parsed.data.version);
    if (!changed.changes) return reply.code(409).send({ error: "项目已在其他窗口更新。当前编辑已保留，请另存项目或重新加载后合并。" });
    return toProject(read.get(request.params.id));
  });
}
