import type { TaskRole, TaskStatus, StudioTask } from "@daguahub/core";
import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { FastifyInstance } from "fastify";

/**
 * 分角色任务调度：把「谁来做、做完交给谁」落成 SQLite 表 + 服务端执行器。
 *
 * 为什么不用内存队列：一次成片要经过编剧→美术→配音→剪辑四道手，进程重启、页面刷新、
 * 换设备看进度都不能丢；任务之间的依赖（剪辑要等所有镜头出图）也只有落库才敢重启。
 */

export type { TaskRole };

export const ROLE_LABELS: Record<TaskRole, string> = {
  writer: "编剧",
  director: "导演",
  art: "美术",
  voice: "配音",
  editor: "剪辑",
};

export type { TaskStatus };

export type { StudioTask };

export interface TaskContext {
  task: StudioTask;
  db: DatabaseSync;
  app: FastifyInstance;
}

export interface TaskOutcome {
  summary?: string;
  data?: unknown;
}

export type TaskRunner = (context: TaskContext) => Promise<TaskOutcome>;

export interface TaskKind {
  role: TaskRole;
  label: string;
  run: TaskRunner;
}

export interface StudioTaskOptions {
  kinds: Record<string, TaskKind>;
  /** 轮询间隔，默认 900ms。 */
  tickMs?: number;
  /** 单个任务的租约，超时视为执行器掉线可回收，默认 90s。 */
  leaseMs?: number;
  /** 最多同时跑几个，默认 1（ComfyUI 单卡串行）。 */
  maxConcurrent?: number;
  /** 测试里关掉自动轮询，手动调 runOnce()。 */
  autoStart?: boolean;
}

export interface EnqueueInput {
  projectId: string;
  kind: string;
  episodeId?: string;
  title?: string;
  payload?: Record<string, unknown>;
  priority?: number;
  dependsOn?: string[];
  maxAttempts?: number;
}

export interface StudioTasks {
  kinds: { kind: string; role: TaskRole; label: string }[];
  enqueue: (input: EnqueueInput) => StudioTask;
  runOnce: () => Promise<number>;
  reclaim: () => number;
  stop: () => void;
}

const STATUSES: TaskStatus[] = ["queued", "running", "succeeded", "failed", "canceled"];
const TERMINAL: TaskStatus[] = ["succeeded", "failed", "canceled"];

function ensureSchema(db: DatabaseSync) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS studio_tasks (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      episode_id TEXT NOT NULL DEFAULT '',
      kind TEXT NOT NULL,
      role TEXT NOT NULL,
      title TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'queued',
      priority INTEGER NOT NULL DEFAULT 0,
      attempts INTEGER NOT NULL DEFAULT 0,
      max_attempts INTEGER NOT NULL DEFAULT 2,
      depends_on TEXT NOT NULL DEFAULT '',
      payload TEXT NOT NULL DEFAULT '{}',
      result TEXT NOT NULL DEFAULT '',
      summary TEXT NOT NULL DEFAULT '',
      error TEXT NOT NULL DEFAULT '',
      not_before INTEGER NOT NULL DEFAULT 0,
      lease_until INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      started_at INTEGER NOT NULL DEFAULT 0,
      finished_at INTEGER NOT NULL DEFAULT 0,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_studio_tasks_project ON studio_tasks(project_id, status, priority DESC);
  `);
}

type Row = Record<string, unknown>;

function parseJson<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== "string" || !raw) return fallback;
  try {
    const parsed = JSON.parse(raw);
    return (parsed ?? fallback) as T;
  } catch {
    return fallback;
  }
}

export function rowToTask(row: Row): StudioTask {
  const role = String(row.role ?? "art");
  return {
    id: String(row.id),
    projectId: String(row.project_id ?? ""),
    episodeId: String(row.episode_id ?? ""),
    kind: String(row.kind ?? ""),
    role: (role in ROLE_LABELS ? role : "art") as TaskRole,
    title: String(row.title ?? ""),
    status: (STATUSES.includes(String(row.status) as TaskStatus) ? String(row.status) : "queued") as TaskStatus,
    priority: Number(row.priority ?? 0),
    attempts: Number(row.attempts ?? 0),
    maxAttempts: Number(row.max_attempts ?? 2),
    dependsOn: String(row.depends_on ?? "").split(",").map(id => id.trim()).filter(Boolean),
    payload: parseJson<Record<string, unknown>>(row.payload, {}),
    result: parseJson<unknown>(row.result, null),
    summary: String(row.summary ?? ""),
    error: String(row.error ?? ""),
    createdAt: Number(row.created_at ?? 0),
    startedAt: Number(row.started_at ?? 0),
    finishedAt: Number(row.finished_at ?? 0),
    updatedAt: Number(row.updated_at ?? 0),
  };
}

export function registerStudioTasks(
  app: FastifyInstance,
  db: DatabaseSync,
  options: StudioTaskOptions,
): StudioTasks {
  ensureSchema(db);

  const kinds = options.kinds;
  const tickMs = Math.max(200, Number(options.tickMs ?? 900));
  const leaseMs = Math.max(5000, Number(options.leaseMs ?? 90000));
  const maxConcurrent = Math.max(1, Number(options.maxConcurrent ?? 1));

  const readTask = (id: string) =>
    db.prepare("SELECT * FROM studio_tasks WHERE id = ?").get(id) as unknown as Row | undefined;

  const toTask = (row: Row | undefined) => (row ? rowToTask(row) : null);

  const countByProject = (projectId: string) => {
    const rows = db
      .prepare("SELECT role, status, COUNT(*) AS n FROM studio_tasks WHERE project_id = ? GROUP BY role, status")
      .all(projectId) as unknown as { role: string; status: string; n: number }[];
    const counts: Record<string, Record<string, number>> = {};
    for (const role of Object.keys(ROLE_LABELS)) {
      counts[role] = { queued: 0, running: 0, succeeded: 0, failed: 0, canceled: 0, total: 0 };
    }
    for (const row of rows) {
      const bucket = (counts[row.role] ??= { queued: 0, running: 0, succeeded: 0, failed: 0, canceled: 0, total: 0 });
      bucket[row.status] = (bucket[row.status] ?? 0) + Number(row.n ?? 0);
      bucket.total += Number(row.n ?? 0);
    }
    return counts;
  };

  const enqueue = (input: EnqueueInput): StudioTask => {
    const spec = kinds[input.kind];
    if (!spec) throw new Error(`未知任务类型 ${input.kind}`);
    const now = Date.now();
    const id = `tk_${randomUUID().replace(/-/g, "").slice(0, 16)}`;
    const dependsOn = (input.dependsOn ?? []).map(item => String(item).trim()).filter(Boolean);
    const task: StudioTask = {
      id,
      projectId: String(input.projectId),
      episodeId: String(input.episodeId ?? ""),
      kind: input.kind,
      role: spec.role,
      title: String(input.title ?? "").trim() || spec.label,
      status: "queued",
      priority: Number.isFinite(Number(input.priority)) ? Number(input.priority) : 0,
      attempts: 0,
      maxAttempts: Math.min(5, Math.max(1, Number(input.maxAttempts ?? 2))),
      dependsOn,
      payload: input.payload ?? {},
      result: null,
      summary: "",
      error: "",
      createdAt: now,
      startedAt: 0,
      finishedAt: 0,
      updatedAt: now,
    };
    db.prepare(
      `INSERT INTO studio_tasks (id, project_id, episode_id, kind, role, title, status, priority, attempts, max_attempts,
        depends_on, payload, result, summary, error, not_before, lease_until, created_at, started_at, finished_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 'queued', ?, 0, ?, ?, ?, '', '', '', 0, 0, ?, 0, 0, ?)`,
    ).run(
      task.id,
      task.projectId,
      task.episodeId,
      task.kind,
      task.role,
      task.title,
      task.priority,
      task.maxAttempts,
      dependsOn.join(","),
      JSON.stringify(task.payload),
      now,
      now,
    );
    return task;
  };

  /** 执行器掉线（进程重启/异常退出）后，把过期租约放回队列。 */
  const reclaim = () => {
    const now = Date.now();
    const stale = db
      .prepare("SELECT id, attempts, max_attempts FROM studio_tasks WHERE status = 'running' AND lease_until > 0 AND lease_until < ?")
      .all(now) as unknown as { id: string; attempts: number; max_attempts: number }[];
    let changed = 0;
    for (const row of stale) {
      const exhausted = Number(row.attempts ?? 0) >= Number(row.max_attempts ?? 1);
      db.prepare("UPDATE studio_tasks SET status = ?, lease_until = 0, updated_at = ?, error = ?, finished_at = ? WHERE id = ? AND status = 'running'")
        .run(exhausted ? "failed" : "queued", now, "执行器租约过期，已重新排队", exhausted ? now : 0, row.id);
      changed += 1;
    }
    return changed;
  };

  const finish = (task: StudioTask, status: TaskStatus, patch: { summary?: string; error?: string; data?: unknown } = {}) => {
    const now = Date.now();
    db.prepare(
      "UPDATE studio_tasks SET status = ?, summary = ?, error = ?, result = ?, finished_at = ?, lease_until = 0, updated_at = ? WHERE id = ?",
    ).run(
      status,
      String(patch.summary ?? task.summary ?? ""),
      String(patch.error ?? ""),
      patch.data === undefined ? JSON.stringify(task.result ?? null) : JSON.stringify(patch.data),
      now,
      now,
      task.id,
    );
  };

  const inFlight = new Set<string>();

  const runOnce = async (): Promise<number> => {
    reclaim();
    const budget = maxConcurrent - inFlight.size;
    if (budget <= 0) return 0;
    const now = Date.now();
    const rows = db
      .prepare(
        `SELECT * FROM studio_tasks
         WHERE status = 'queued' AND not_before <= ?
         ORDER BY priority DESC, created_at ASC LIMIT 40`,
      )
      .all(now) as unknown as Row[];

    let executed = 0;
    for (const row of rows) {
      if (executed >= budget) break;
      const task = rowToTask(row);
      if (inFlight.has(task.id)) continue;

      // 依赖没跑完就等；上游失败就直接连坐取消，别让下游空转。
      if (task.dependsOn.length) {
        const deps = task.dependsOn
          .map(id => toTask(readTask(id)))
          .filter((item): item is StudioTask => Boolean(item));
        const missing = task.dependsOn.filter(id => !deps.some(dep => dep.id === id));
        if (missing.length) {
          finish(task, "canceled", { error: `上游任务不存在：${missing.join("、")}` });
          continue;
        }
        const failed = deps.find(dep => dep.status === "failed" || dep.status === "canceled");
        if (failed) {
          finish(task, "canceled", { error: `上游任务失败：${failed.title || failed.kind}` });
          continue;
        }
        if (deps.some(dep => !TERMINAL.includes(dep.status))) continue;
      }

      const spec = kinds[task.kind];
      if (!spec) {
        finish(task, "failed", { error: `未知任务类型 ${task.kind}` });
        continue;
      }

      const claimed = db
        .prepare(
          `UPDATE studio_tasks SET status = 'running', attempts = attempts + 1, started_at = ?, lease_until = ?, updated_at = ?
           WHERE id = ? AND status = 'queued'`,
        )
        .run(now, now + leaseMs, now, task.id);
      if (Number(claimed.changes ?? 0) === 0) continue;

      const current = toTask(readTask(task.id));
      if (!current) continue;
      inFlight.add(task.id);
      executed += 1;

      const heartbeat = setInterval(() => {
        try {
          db.prepare("UPDATE studio_tasks SET lease_until = ? WHERE id = ? AND status = 'running'").run(Date.now() + leaseMs, task.id);
        } catch {
          /* 数据库已关就让它自然超时 */
        }
      }, Math.max(2000, Math.floor(leaseMs / 3)));
      heartbeat.unref?.();

      // 不 await：一次 tick 里按 budget 并行发起，各自落状态。
      void (async () => {
        try {
          const outcome = await spec.run({ task: current, db, app });
          finish(current, "succeeded", { summary: outcome?.summary ?? "", data: outcome?.data ?? null });
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          const attempts = current.attempts;
          if (attempts < current.maxAttempts) {
            const retryAt = Date.now() + 1500 * attempts;
            db.prepare("UPDATE studio_tasks SET status = 'queued', error = ?, not_before = ?, lease_until = 0, updated_at = ? WHERE id = ?")
              .run(message, retryAt, Date.now(), current.id);
          } else {
            finish(current, "failed", { error: message });
          }
        } finally {
          clearInterval(heartbeat);
          inFlight.delete(current.id);
        }
      })();
    }
    return executed;
  };

  const timer = options.autoStart === false ? null : setInterval(() => void runOnce().catch(() => undefined), tickMs);
  timer?.unref?.();
  const stop = () => {
    if (timer) clearInterval(timer);
  };
  app.addHook("onClose", async () => stop());

  const kindList = Object.entries(kinds).map(([kind, spec]) => ({ kind, role: spec.role, label: spec.label }));

  app.get<{ Params: { id: string }; Querystring: { status?: string; limit?: string } }>(
    "/api/studio/projects/:id/tasks",
    async request => {
      const { id } = request.params;
      const limit = Math.min(200, Math.max(1, Number(request.query.limit ?? 60) || 60));
      const status = typeof request.query.status === "string" ? request.query.status : "";
      const rows = status && STATUSES.includes(status as TaskStatus)
        ? db.prepare("SELECT * FROM studio_tasks WHERE project_id = ? AND status = ? ORDER BY created_at ASC LIMIT ?").all(id, status, limit)
        : db.prepare("SELECT * FROM studio_tasks WHERE project_id = ? ORDER BY created_at ASC LIMIT ?").all(id, limit);
      return {
        tasks: (rows as unknown as Row[]).map(rowToTask),
        counts: countByProject(id),
        roles: ROLE_LABELS,
        kinds: kindList,
      };
    },
  );

  app.get<{ Params: { id: string; taskId: string } }>("/api/studio/projects/:id/tasks/:taskId", async (request, reply) => {
    const task = toTask(readTask(String(request.params.taskId)));
    if (!task || task.projectId !== request.params.id) return reply.code(404).send({ error: "任务不存在" });
    return { task };
  });

  const createBody = (raw: unknown, projectId: string, fallbackDepends: string[] = []): EnqueueInput => {
    const body = (raw ?? {}) as Record<string, unknown>;
    const kind = String(body.kind ?? "").trim();
    if (!kind) throw new Error("缺少任务类型 kind");
    const dependsOn = Array.isArray(body.dependsOn)
      ? body.dependsOn.map(item => String(item))
      : fallbackDepends;
    return {
      projectId,
      kind,
      episodeId: typeof body.episodeId === "string" ? body.episodeId : "",
      title: typeof body.title === "string" ? body.title : "",
      payload: typeof body.payload === "object" && body.payload ? (body.payload as Record<string, unknown>) : {},
      priority: Number(body.priority ?? 0),
      dependsOn,
      maxAttempts: Number(body.maxAttempts ?? 2),
    };
  };

  app.post<{ Params: { id: string } }>("/api/studio/projects/:id/tasks", async (request, reply) => {
    try {
      const task = enqueue(createBody(request.body, request.params.id));
      return reply.code(201).send({ task });
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // 一次排一批：界面上「把待生成的镜头排进调度台，最后交给剪辑」就是这里。
  // dependsOn 可以写本批次里的下标（如剪辑依赖前面三个镜头 → [0,1,2]），落库时换成真实 id。
  app.post<{ Params: { id: string }; Body: { tasks?: unknown[] } }>(
    "/api/studio/projects/:id/tasks/batch",
    async (request, reply) => {
      const body = request.body ?? {};
      if (!Array.isArray(body.tasks) || body.tasks.length === 0) {
        return reply.code(400).send({ error: "tasks 不能为空" });
      }
      if (body.tasks.length > 40) return reply.code(400).send({ error: "一次最多排 40 个任务" });

      const created: StudioTask[] = [];
      const depRefs: number[][] = [];
      try {
        for (const raw of body.tasks) {
          const input = createBody(raw, request.params.id, []);
          const refs = Array.isArray((raw as Record<string, unknown>)?.dependsOn)
            ? ((raw as Record<string, unknown>).dependsOn as unknown[])
                .map(item => Number(item))
                .filter(item => Number.isInteger(item) && item >= 0)
            : [];
          // 先落成不带依赖的任务，拿到 id 后再补 depends_on（全程同步，不会被 tick 插队）。
          input.dependsOn = [];
          created.push(enqueue(input));
          depRefs.push(refs);
        }
        created.forEach((task, index) => {
          const ids = depRefs[index]
            .map(i => created[i]?.id)
            .filter((id): id is string => Boolean(id) && id !== task.id);
          if (!ids.length) return;
          db.prepare("UPDATE studio_tasks SET depends_on = ?, updated_at = ? WHERE id = ? AND status = 'queued'")
            .run(ids.join(","), Date.now(), task.id);
        });
      } catch (err) {
        // 校验失败不留半批脏数据：把已建的收回。
        for (const task of created) db.prepare("DELETE FROM studio_tasks WHERE id = ? AND status = 'queued'").run(task.id);
        return reply.code(400).send({ error: err instanceof Error ? err.message : String(err) });
      }
      return reply.code(201).send({
        tasks: created.map(task => toTask(readTask(task.id)) ?? task),
      });
    },
  );

  app.patch<{ Params: { taskId: string }; Body: { status?: unknown; priority?: unknown; title?: unknown } }>(
    "/api/studio/tasks/:taskId",
    async (request, reply) => {
      const task = toTask(readTask(String(request.params.taskId)));
      if (!task) return reply.code(404).send({ error: "任务不存在" });
      const body = request.body ?? {};
      const now = Date.now();
      if (typeof body.title === "string" && body.title.trim()) {
        db.prepare("UPDATE studio_tasks SET title = ?, updated_at = ? WHERE id = ?").run(body.title.trim().slice(0, 120), now, task.id);
      }
      if (body.priority !== undefined && Number.isFinite(Number(body.priority))) {
        db.prepare("UPDATE studio_tasks SET priority = ?, updated_at = ? WHERE id = ?").run(Number(body.priority), now, task.id);
      }
      if (body.status === "canceled") {
        if (task.status === "succeeded") return reply.code(400).send({ error: "已完成的任务不能取消" });
        db.prepare("UPDATE studio_tasks SET status = 'canceled', error = ?, finished_at = ?, updated_at = ?, lease_until = 0 WHERE id = ?")
          .run("手动取消", now, now, task.id);
      } else if (body.status === "queued") {
        if (task.status === "running") return reply.code(400).send({ error: "运行中的任务不能直接重排，先取消" });
        db.prepare("UPDATE studio_tasks SET status = 'queued', attempts = 0, error = '', finished_at = 0, not_before = 0, lease_until = 0, updated_at = ? WHERE id = ?")
          .run(now, task.id);
      }
      return { task: toTask(readTask(task.id)) };
    },
  );

  app.post<{ Params: { taskId: string } }>("/api/studio/tasks/:taskId/retry", async (request, reply) => {
    const task = toTask(readTask(String(request.params.taskId)));
    if (!task) return reply.code(404).send({ error: "任务不存在" });
    if (task.status === "running") return reply.code(400).send({ error: "任务正在执行，等它结束" });
    const now = Date.now();
    db.prepare("UPDATE studio_tasks SET status = 'queued', attempts = 0, error = '', finished_at = 0, not_before = 0, lease_until = 0, updated_at = ? WHERE id = ?")
      .run(now, task.id);
    return { task: toTask(readTask(task.id)) };
  });

  app.delete<{ Params: { taskId: string } }>("/api/studio/tasks/:taskId", async (request, reply) => {
    const task = toTask(readTask(String(request.params.taskId)));
    if (!task) return reply.code(404).send({ error: "任务不存在" });
    if (task.status === "running") return reply.code(400).send({ error: "任务正在执行，先取消再删除" });
    db.prepare("DELETE FROM studio_tasks WHERE id = ?").run(task.id);
    return { ok: true };
  });

  return { kinds: kindList, enqueue, runOnce, reclaim, stop };
}
