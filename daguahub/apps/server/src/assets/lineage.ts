import type { FastifyInstance } from "fastify";
import type { DatabaseSync } from "node:sqlite";
import type { LineageNode, LineageNodeKind } from "@daguahub/core";
import { ensureLineageTable } from "./lineageRecord.js";

/**
 * 全链路溯源（规划 3.9 的数据层）。
 *
 * 每个产物记一条 lineage 记录：它由谁生成（model/prompt/seed）、它的父节点是谁
 * （参考图、资产槽、小说阶段……）。界面层按父链往上走就是「成片 ← 剪辑工程 ← clip
 * ← job ← 提示词/参考图 ← 资产卡槽 ← 小说阶段」这条时间轴。
 *
 * 文件层（mp4 内嵌 metadata + .meta.json 边车）在成片渲染阶段（S6）接入；
 * 本阶段先把数据层与查询接口立起来，供资产抽屉先跑通。
 */

const KINDS: LineageNodeKind[] = ["export", "project", "clip", "job", "cast", "slot", "stage", "import"];

function isKind(value: unknown): value is LineageNodeKind {
  return typeof value === "string" && (KINDS as string[]).includes(value);
}

interface LineageRow {
  asset_key: string;
  kind: string;
  label: string;
  params_json: string;
  parent_keys_json: string;
  project_id: string;
  created_at: number;
}

function parseJson<T>(text: string, fallback: T): T {
  try {
    return JSON.parse(text) as T;
  } catch {
    return fallback;
  }
}

export function registerAssetLineage(app: FastifyInstance, db: DatabaseSync): void {
  ensureLineageTable(db);

  const loadGraph = (key: string): LineageNode[] => {
    const rows = db.prepare("SELECT * FROM asset_lineage").all() as unknown as LineageRow[];
    const byKey = new Map<string, LineageNode>();
    for (const row of rows) {
      byKey.set(row.asset_key, {
        key: row.asset_key,
        kind: (isKind(row.kind) ? row.kind : "job") as LineageNodeKind,
        label: row.label || row.asset_key,
        at: row.created_at,
        params: parseJson<Record<string, unknown>>(row.params_json, {}),
        parents: parseJson<string[]>(row.parent_keys_json, []),
        children: [],
      });
    }
    // 反向补 children，前端拿到一张双向图，向上向下都能走。
    for (const node of byKey.values()) {
      for (const parent of node.parents ?? []) {
        const target = byKey.get(parent);
        if (target) target.children = [...(target.children ?? []), node.key];
      }
    }
    // 从 key 向上收集祖先（最多 20 层，防脏数据死循环）。
    const seen = new Set<string>();
    const out: LineageNode[] = [];
    const walk = (from: string, depth: number) => {
      if (depth > 20 || seen.has(from)) return;
      seen.add(from);
      const node = byKey.get(from);
      if (!node) return;
      out.push(node);
      for (const parent of node.parents ?? []) walk(parent, depth + 1);
    };
    walk(key, 0);
    return out;
  };

  app.get("/api/assets/lineage", async (request, reply) => {
    const key = String((request.query as { key?: string } | undefined)?.key ?? "").trim();
    if (!key) return reply.code(400).send({ error: "缺少 key" });
    const row = db.prepare("SELECT asset_key FROM asset_lineage WHERE asset_key = ?").get(key);
    if (row) return { nodes: loadGraph(key) };
    // 卡片级查询（`asset:<cardId>`）没有自己的行，改按前缀收集所有槽位产物再合并。
    const children = db
      .prepare("SELECT asset_key FROM asset_lineage WHERE asset_key LIKE ? ORDER BY created_at DESC LIMIT 40")
      .all(`${key}:%`) as unknown as { asset_key: string }[];
    if (children.length === 0) return reply.code(404).send({ error: "没有这条产物的溯源记录", nodes: [] });
    const merged = new Map<string, LineageNode>();
    for (const child of children) {
      for (const node of loadGraph(child.asset_key)) {
        if (!merged.has(node.key)) merged.set(node.key, node);
      }
    }
    return { nodes: [...merged.values()] };
  });

  app.post("/api/assets/lineage/link", async (request, reply) => {
    const body = (request.body ?? {}) as {
      key?: unknown; kind?: unknown; label?: unknown; parents?: unknown;
      params?: unknown; projectId?: unknown;
    };
    const key = String(body.key ?? "").trim();
    if (!key) return reply.code(400).send({ error: "缺少 key" });
    const kind = isKind(body.kind) ? body.kind : "job";
    const label = String(body.label ?? "").slice(0, 200);
    const parents = Array.isArray(body.parents) ? body.parents.map(String).slice(0, 32) : [];
    const params = body.params && typeof body.params === "object" ? body.params : {};
    const projectId = String(body.projectId ?? "").slice(0, 120);
    db.prepare(
      `INSERT INTO asset_lineage (asset_key, kind, label, params_json, parent_keys_json, project_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(asset_key) DO UPDATE SET kind = excluded.kind, label = excluded.label,
         params_json = excluded.params_json, parent_keys_json = excluded.parent_keys_json,
         project_id = excluded.project_id`,
    ).run(key, kind, label, JSON.stringify(params), JSON.stringify(parents), projectId, Date.now());
    return { ok: true, nodes: loadGraph(key) };
  });

  // 剪辑工程级的溯源：某工程下所有产物按时间排开（S2 起 editor_projects 落库后自然有值）。
  app.get("/api/editor/projects/:id/lineage", async request => {
    const { id } = request.params as { id: string };
    const rows = db
      .prepare("SELECT * FROM asset_lineage WHERE project_id = ? ORDER BY created_at DESC")
      .all(id) as unknown as LineageRow[];
    return {
      nodes: rows.map(row => ({
        key: row.asset_key,
        kind: (isKind(row.kind) ? row.kind : "job") as LineageNodeKind,
        label: row.label || row.asset_key,
        at: row.created_at,
        params: parseJson<Record<string, unknown>>(row.params_json, {}),
        parents: parseJson<string[]>(row.parent_keys_json, []),
      })),
    };
  });
}
