import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { FastifyInstance } from "fastify";
import type { JobSnapshot } from "@daguahub/core";
import { z } from "zod";
export class GenerationNotSubmitted extends Error {}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") return "{" + Object.entries(value).sort(([a], [b]) => a.localeCompare(b))
    .map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(",") + "}";
  return JSON.stringify(value) ?? "null";
}
export function inputHash(value: unknown): string {
  return createHash("sha256").update(canonical(value)).digest("hex");
}

/** A durable intent is written BEFORE contacting Comfy. Ambiguous submissions never retry silently. */
export function registerGenerationIntents(app: FastifyInstance, db: DatabaseSync,
  lookup: (requestId: string) => JobSnapshot | undefined) {
  db.exec("CREATE TABLE IF NOT EXISTS generation_intents (id TEXT PRIMARY KEY, hash TEXT NOT NULL, job_id TEXT)");
  db.exec("CREATE TABLE IF NOT EXISTS generation_preflight (id TEXT PRIMARY KEY)");
  const row = z.object({ hash: z.string(), job_id: z.string().nullable() });
  const owners = new Map<string, string>();
  app.addHook("preHandler", async (request, reply) => {
    if (request.method !== "POST" || request.url !== "/api/generate") return;
    const body = z.object({ requestId: z.string().min(1).max(160).optional() }).passthrough().safeParse(request.body);
    if (!body.success) return reply.code(400).send({ error: "生成请求编号无效。" });
    const key = body.data.requestId;
    if (!key) return;
    const hash = inputHash(body.data);
    const previous = db.prepare("SELECT hash, job_id FROM generation_intents WHERE id = ?").get(key);
    if (previous) {
      const intent = row.parse(previous);
      if (intent.hash !== hash) return reply.code(409).send({ error: "同一请求编号不能用于不同内容。" });
      const job = lookup(key);
      if (job) return reply.send({ job });
      if (db.prepare("SELECT id FROM generation_preflight WHERE id = ?").get(key)) {
        if (owners.has(key)) return reply.code(409).send({ error: "同一请求正在准备，请等待原任务返回。" });
        owners.set(key, request.id); return;
      }
      return reply.code(409).send({ error: "此请求已有提交记录，但暂不能确认结果。已阻止重复生成；请在任务记录核对，不要更换编号重提。", code: "SUBMISSION_UNCERTAIN" });
    }
    db.prepare("INSERT INTO generation_intents (id, hash) VALUES (?, ?)").run(key, hash);
    db.prepare("INSERT INTO generation_preflight VALUES (?)").run(key);
    owners.set(key, request.id);
  });
  app.addHook("onResponse", async request => {
    const body = z.object({ requestId: z.string().optional() }).passthrough().safeParse(request.body);
    const key = body.success ? body.data.requestId : undefined;
    if (key && owners.get(key) === request.id) owners.delete(key);
  });
  app.addHook("onSend", async (request, reply, payload) => {
    const body = z.object({ requestId: z.string().optional() }).passthrough().safeParse(request.body);
    if (request.url === "/api/generate" && reply.statusCode >= 400 && body.success && body.data.requestId &&
      db.prepare("SELECT id FROM generation_preflight WHERE id = ?").get(body.data.requestId)) reply.header("X-Daguahub-Submission", "not-submitted");
    return payload;
  });
  return {
    submitting: (key: string | undefined) => { if (key) db.prepare("DELETE FROM generation_preflight WHERE id = ?").run(key); },
    complete: (key: string | undefined, jobId: string) => { if (key) db.prepare("UPDATE generation_intents SET job_id = ? WHERE id = ?").run(jobId, key); },
  };
}
