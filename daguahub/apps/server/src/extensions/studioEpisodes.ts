import type { StudioEpisode } from "@daguahub/core";
import type { FastifyInstance } from "fastify";
import type { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";

export type { StudioEpisode };

interface EpisodeInput {
  title?: unknown;
  synopsis?: unknown;
  content?: unknown;
}

const EPISODE_MARKER = /^\s*(?:第\s*([0-9一二三四五六七八九十百千]+)\s*[集话章回]|EP?\s*0*(\d{1,3})|Episode\s*0*(\d{1,3}))\s*[：:.、\-—]?\s*(.*)$/i;

/** 把整段剧本按「第N集 / EP01 / Episode 1」标记拆成分集；无标记则整篇作为第 1 集。 */
export function splitEpisodes(text: string): { title: string; content: string }[] {
  const lines = text.split(/\r?\n/);
  const result: { title: string; content: string[] }[] = [];
  let current: { title: string; content: string[] } | null = null;
  for (const line of lines) {
    const match = line.match(EPISODE_MARKER);
    if (match) {
      const tail = (match[4] ?? "").trim();
      if (current) result.push(current);
      const title = tail ? `第${result.length + 1}集 ${tail}` : `第${result.length + 1}集`;
      current = { title, content: [] };
    } else if (current) {
      current.content.push(line);
    } else if (line.trim()) {
      current = { title: "第1集", content: [line] };
    }
  }
  if (current) result.push(current);
  if (result.length === 0 && text.trim()) return [{ title: "第1集", content: text.trim() }];
  return result.map(item => ({ title: item.title, content: item.content.join("\n").trim() }));
}

function rowToEpisode(row: Record<string, unknown>): StudioEpisode {
  return {
    id: String(row.id),
    projectId: String(row.project_id),
    index: Number(row.ep_index),
    title: String(row.title ?? ""),
    synopsis: String(row.synopsis ?? ""),
    content: String(row.content ?? ""),
  };
}

function normalizeEpisode(raw: EpisodeInput, index: number) {
  return {
    title: typeof raw.title === "string" && raw.title.trim() ? raw.title.trim().slice(0, 120) : `第${index + 1}集`,
    synopsis: typeof raw.synopsis === "string" ? raw.synopsis.slice(0, 4000) : "",
    content: typeof raw.content === "string" ? raw.content.slice(0, 200000) : "",
    index,
  };
}

export function registerStudioEpisodes(app: FastifyInstance, db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS studio_episodes (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      ep_index INTEGER NOT NULL,
      title TEXT NOT NULL DEFAULT '',
      synopsis TEXT NOT NULL DEFAULT '',
      content TEXT NOT NULL DEFAULT '',
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_studio_episodes_project ON studio_episodes(project_id, ep_index);
  `);

  const projectExists = (id: string) => Boolean(db.prepare("SELECT id FROM studio_projects WHERE id = ?").get(id));
  const listEpisodes = (projectId: string): StudioEpisode[] =>
    (db.prepare("SELECT * FROM studio_episodes WHERE project_id = ? ORDER BY ep_index ASC").all(projectId) as unknown as Record<string, unknown>[]).map(rowToEpisode);

  app.get<{ Params: { id: string } }>("/api/studio/projects/:id/episodes", async (request, reply) => {
    if (!projectExists(request.params.id)) return reply.code(404).send({ error: "项目不存在" });
    return { episodes: listEpisodes(request.params.id) };
  });

  app.post<{ Params: { id: string }; Body: { text?: unknown } }>("/api/studio/projects/:id/episodes/split", async (request, reply) => {
    if (!projectExists(request.params.id)) return reply.code(404).send({ error: "项目不存在" });
    const text = typeof request.body?.text === "string" ? request.body.text : "";
    if (!text.trim()) return reply.code(400).send({ error: "缺少剧本正文" });
    return { episodes: splitEpisodes(text).map((item, index) => ({ index, ...item })) };
  });

  app.put<{ Params: { id: string }; Body: { episodes?: unknown } }>("/api/studio/projects/:id/episodes", async (request, reply) => {
    const projectId = request.params.id;
    if (!projectExists(projectId)) return reply.code(404).send({ error: "项目不存在" });
    const incoming = Array.isArray(request.body?.episodes) ? (request.body.episodes as EpisodeInput[]) : null;
    if (!incoming) return reply.code(400).send({ error: "episodes 必须是数组" });
    if (incoming.length > 200) return reply.code(400).send({ error: "分集数量超过上限（200）" });

    const now = Date.now();
    db.exec("BEGIN");
    try {
      db.prepare("DELETE FROM studio_episodes WHERE project_id = ?").run(projectId);
      const insert = db.prepare(
        "INSERT INTO studio_episodes (id, project_id, ep_index, title, synopsis, content, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      );
      incoming.forEach((raw, index) => {
        const episode = normalizeEpisode(raw, index);
        insert.run(randomUUID(), projectId, episode.index, episode.title, episode.synopsis, episode.content, now);
      });
      db.prepare("UPDATE studio_projects SET updated_at = ? WHERE id = ?").run(now, projectId);
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
    return { ok: true, episodes: listEpisodes(projectId) };
  });

  app.delete<{ Params: { id: string } }>("/api/studio/projects/:id/episodes", async (request, reply) => {
    if (!projectExists(request.params.id)) return reply.code(404).send({ error: "项目不存在" });
    db.prepare("DELETE FROM studio_episodes WHERE project_id = ?").run(request.params.id);
    return { ok: true };
  });
}
