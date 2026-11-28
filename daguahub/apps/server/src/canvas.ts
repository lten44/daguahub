import type { FastifyInstance } from "fastify";
import type { DatabaseSync } from "node:sqlite";
import { randomBytes } from "node:crypto";

/**
 * 画布状态域（canvas_state 表）：多画布列表 / 新建 / 改名 / 删除，以及单画布读取与保存。
 * 路由与返回值保持原样：GET/POST /api/canvases、PATCH/DELETE /api/canvases/:id、GET/PUT /api/canvas。
 * 表结构仍由 index.ts 建（数据库初始化集中在一处），这里只负责读写与路由。
 */

export function registerCanvas(app: FastifyInstance, db: DatabaseSync): void {
  const getCanvasStatement = db.prepare(
    "SELECT id, name, nodes_json, edges_json, updated_at FROM canvas_state WHERE id = ?",
  );
  const listCanvasStatement = db.prepare(
    "SELECT id, name, updated_at FROM canvas_state ORDER BY updated_at DESC",
  );
  const putCanvasStatement = db.prepare(`
  INSERT INTO canvas_state (id, name, nodes_json, edges_json, updated_at)
  VALUES (?, ?, ?, ?, ?)
  ON CONFLICT(id) DO UPDATE SET
    name = excluded.name,
    nodes_json = excluded.nodes_json,
    edges_json = excluded.edges_json,
    updated_at = excluded.updated_at
`);
  const createCanvasStatement = db.prepare(`
  INSERT INTO canvas_state (id, name, nodes_json, edges_json, updated_at)
  VALUES (?, ?, '[]', '[]', ?)
`);
  const renameCanvasStatement = db.prepare(
    "UPDATE canvas_state SET name = ? WHERE id = ?",
  );
  const deleteCanvasStatement = db.prepare("DELETE FROM canvas_state WHERE id = ?");

  function ensureCanvas() {
    const row = listCanvasStatement.get() as { id: string } | undefined;
    if (!row) {
      createCanvasStatement.run("main", "画布1", Date.now());
    }
  }

  function canvasIdFrom(value: unknown): string {
    return String(value ?? "").trim() || "main";
  }

  app.get("/api/canvases", async () => {
    ensureCanvas();
    const rows = listCanvasStatement.all() as {
      id: string;
      name: string;
      updated_at: number;
    }[];
    return {
      canvases: rows.map((row) => ({
        id: row.id,
        name: row.name,
        updatedAt: row.updated_at,
      })),
    };
  });

  app.post<{ Body: { name?: string } }>("/api/canvases", async (request) => {
    ensureCanvas();
    const id = `canvas-${randomBytes(5).toString("hex")}`;
    const name = String(request.body?.name ?? "").trim() || "新画布";
    createCanvasStatement.run(id, name, Date.now());
    return { id, name, updatedAt: Date.now() };
  });

  app.patch<{ Params: { id: string }; Body: { name?: string } }>(
    "/api/canvases/:id",
    async (request, reply) => {
      const name = String(request.body?.name ?? "").trim();
      if (!name) return reply.code(400).send({ error: "name is required" });
      const result = renameCanvasStatement.run(name, request.params.id);
      if (!result.changes) return reply.code(404).send({ error: "canvas not found" });
      return { ok: true };
    },
  );

  app.delete<{ Params: { id: string } }>(
    "/api/canvases/:id",
    async (request, reply) => {
      const rows = listCanvasStatement.all() as { id: string }[];
      if (rows.length <= 1) {
        return reply.code(400).send({ error: "at least one canvas is required" });
      }
      deleteCanvasStatement.run(request.params.id);
      return { ok: true };
    },
  );

  app.get<{ Querystring: { id?: string } }>("/api/canvas", async (request) => {
    ensureCanvas();
    const id = canvasIdFrom(request.query.id);
    const row = getCanvasStatement.get(id) as
      | {
          id: string;
          name: string;
          nodes_json: string;
          edges_json: string;
          updated_at: number;
        }
      | undefined;
    if (!row) return { id, name: "画布1", nodes: [], edges: [], updatedAt: null };
    return {
      id: row.id,
      name: row.name,
      nodes: JSON.parse(row.nodes_json),
      edges: JSON.parse(row.edges_json),
      updatedAt: row.updated_at,
    };
  });

  app.put<{
    Body: { id?: string; name?: string; nodes?: unknown[]; edges?: unknown[] };
  }>("/api/canvas", async (request, reply) => {
    const nodes = request.body?.nodes;
    const edges = request.body?.edges;
    if (!Array.isArray(nodes) || !Array.isArray(edges)) {
      return reply.code(400).send({ error: "nodes and edges arrays are required" });
    }
    const nodesJson = JSON.stringify(nodes);
    const edgesJson = JSON.stringify(edges);
    if (nodesJson.length + edgesJson.length > 8_000_000) {
      return reply.code(413).send({ error: "canvas is too large" });
    }
    const id = canvasIdFrom(request.body?.id);
    const existing = getCanvasStatement.get(id) as { name?: string } | undefined;
    const name =
      String(request.body?.name ?? "").trim() ||
      existing?.name ||
      (id === "main" ? "画布1" : "新画布");
    putCanvasStatement.run(id, name, nodesJson, edgesJson, Date.now());
    return { ok: true, id, name };
  });
}
