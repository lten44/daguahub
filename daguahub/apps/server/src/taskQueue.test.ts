import Fastify from "fastify";
import { expect, it } from "vitest";
import type { DirectorRun, DirectorMediaJob, JobSnapshot } from "@daguahub/core";
import { directorConfig } from "./directorSchema.js";
import { buildTaskQueue, registerTaskQueue } from "./taskQueue.js";

const run: DirectorRun = { id: "r", projectId: "p", title: "项目", projectVersion: 1, createdAt: 1000, updatedAt: 2000, status: "running", purpose: "film", config: directorConfig.parse({}), shots: [], reviewed: [],
  steps: [{ id: "s1", kind: "image", shot: 1, status: "succeeded", jobId: "old" }, { id: "s2", kind: "video", shot: 1, status: "waiting", jobId: "new" }] };
const jobs = [{ id: "old", promptId: "a", status: "succeeded" as const, outputs: [], startedAt: 100, finishedAt: 500, request: { requestId: "source", prompt: "private prompt" } },
  { id: "new", promptId: "b", status: "queued" as const, outputs: [], startedAt: 1100, request: { requestId: "s2", prompt: "private prompt" } }];
it("reports real batch steps and queued work without duplicating children or counting reused generation time", () => {
  const snapshot = buildTaskQueue([run], [], jobs, 3000);
  expect(snapshot).toMatchObject({ active: 1, unfinished: 1, completed: 0 });
  expect(snapshot.items).toHaveLength(1);
  expect(snapshot.items[0]).toMatchObject({ completed: 1, total: 2, status: "running", steps: [{ reused: true, status: "completed" }, { status: "queued" }] });
  expect(snapshot.items[0].phase).toContain("排队"); expect(JSON.stringify(snapshot)).not.toContain("private prompt");
  const done = { ...run, status: "ready" as const, finishedAt: 2500, steps: run.steps.map(step => ({ ...step, status: "succeeded" as const })) };
  expect(buildTaskQueue([done], [], jobs, 90000).items[0].durationMs).toBe(1500);
  expect(buildTaskQueue([{ ...done, updatedAt: 80000 }], [], jobs, 99999).items[0].durationMs).toBe(1500);
});
it("does not invent completion times for legacy records or result checks that have not been accepted", () => {
  const legacy = { ...run, status: "ready" as const };
  expect(buildTaskQueue([legacy], [], [], 999999).items[0].durationMs).toBeUndefined();
  const actual = [{ ...jobs[1], status: "succeeded" as const, finishedAt: 1600 }];
  expect(buildTaskQueue([legacy], [], actual).items[0]).toMatchObject({ durationMs: 500, durationKind: "generation" });
  expect(buildTaskQueue([run], [], actual).items[0].steps?.[1].status).toBe("pending");
});
it("keeps unfinished records ahead of capped history and separates failed/canceled from completed", () => {
  const records: JobSnapshot[] = Array.from({ length: 70 }, (_, i) => ({ id: String(i), promptId: String(i), status: i < 50 ? "succeeded" : i < 60 ? "failed" : "canceled", outputs: [], startedAt: i + 1, finishedAt: i + 2 }));
  const result = buildTaskQueue([], [], [...records, { ...jobs[1], id: "active" }]);
  expect(result).toMatchObject({ active: 1, unfinished: 21, completed: 50, historyLimit: 40 });
  expect(result.items).toHaveLength(61); expect(result.items[0].status).toBe("queued");
  expect(result.items.filter(item => item.status === "completed")).toHaveLength(40);
  const broken = buildTaskQueue([], [], [{ ...jobs[0], status: "failed", error: '[["execution_error", {"traceback": "private path"}]]' }]).items[0];
  expect(broken.error).toContain("任务未完成"); expect(broken.error).not.toContain("private path");
});
it("deduplicates enhancement jobs/attempts and reports export timing only when recorded", () => {
  const media: DirectorMediaJob = { id: "m", runId: "r", kind: "export", status: "ready", createdAt: 2000 };
  expect(buildTaskQueue([run], [media], jobs).items.find(item => item.source === "media")?.durationMs).toBeUndefined();
  const timed = { ...media, finishedAt: 5000, output: { filename: "f.mp4", type: "upload", subfolder: "", url: "/api/assets/f.mp4" } };
  expect(buildTaskQueue([run], [timed], jobs).items.find(item => item.source === "media")).toMatchObject({ durationMs: 3000, resultUrl: "/api/assets/f.mp4", projectId: "p" });
  const enhancement: DirectorMediaJob = { ...media, id: "enhance", kind: "enhance", status: "running", enhancement: {
    sourceId: "m", sourceUrl: "/api/assets/f.mp4", sourceSha256: "0".repeat(64), width: 256, height: 256, fps: 24, frameCount: 60, duration: 2.5, hasAudio: false,
    chunks: [{ start: 0, end: 60, inputStart: 0, inputEnd: 60, requestId: "chunk", jobId: "new", phase: "waiting", attempts: [{ requestId: "prior", jobId: "old", status: "failed" }] }] } };
  const enhanced = buildTaskQueue([], [enhancement], jobs);
  expect(enhanced.items).toHaveLength(1);
  expect(enhanced.items[0]).toMatchObject({ kind: "成片 2 倍增强", status: "running", completed: 0, total: 1 });
  expect(buildTaskQueue([], [], [{ ...jobs[0], outputs: [{ filename: "f", type: "output", subfolder: "", url: "javascript:bad" }] }]).items[0].resultUrl).toBeUndefined();
});
it("serves a fresh uncached snapshot as the real task changes", async () => {
  const app = Fastify(); let current = run;
  registerTaskQueue(app, { runs: () => [current], media: () => [], jobs: () => jobs });
  try {
    const first = await app.inject({ method: "GET", url: "/api/task-queue" });
    expect(first.headers["cache-control"]).toBe("no-store"); expect(first.json().active).toBe(1);
    current = { ...run, status: "ready", finishedAt: 2000 };
    expect((await app.inject({ method: "GET", url: "/api/task-queue" })).json().active).toBe(0);
  } finally { await app.close(); }
});
it("rejects stale queue actions and dispatches only operations allowed by the current state", async () => {
  const app = Fastify(); let current = run; const actions: string[] = [];
  registerTaskQueue(app, { runs: () => [current], media: () => [], jobs: () => jobs }, async (_item, action) => { actions.push(action); return {}; });
  try {
    expect((await app.inject({ method: "POST", url: "/api/task-queue/director%3Ar/pause", payload: {} })).statusCode).toBe(200);
    expect(actions).toEqual(["pause"]);
    current = { ...run, status: "ready" };
    expect((await app.inject({ method: "POST", url: "/api/task-queue/director%3Ar/cancel", payload: {} })).statusCode).toBe(409);
    expect((await app.inject({ method: "POST", url: "/api/task-queue/director%3Ar/restart", payload: {} })).statusCode).toBe(200);
    expect(actions).toEqual(["pause", "restart"]);
  } finally { await app.close(); }
});
it("hides dismissed records and clears completed/canceled/failed tasks", async () => {
  const app = Fastify();
  const finished: JobSnapshot[] = [
    { id: "c1", promptId: "c1", status: "succeeded", outputs: [], startedAt: 10, finishedAt: 20 },
    { id: "x1", promptId: "x1", status: "canceled", outputs: [], startedAt: 11, finishedAt: 21 },
    { id: "f1", promptId: "f1", status: "failed", outputs: [], startedAt: 12, finishedAt: 22 },
  ];
  const dismissed = new Set<string>();
  registerTaskQueue(app, { runs: () => [], media: () => [], jobs: () => finished, dismissed: { list: () => [...dismissed], add: ids => { for (const id of ids) dismissed.add(id); } } });
  try {
    const cleared = await app.inject({ method: "POST", url: "/api/task-queue/clear", payload: {} });
    expect(cleared.statusCode).toBe(200);
    expect(cleared.json().cleared).toBe(3);
    const ids = (await app.inject({ method: "GET", url: "/api/task-queue" })).json().items.map((item: { id: string }) => item.id);
    expect(ids).not.toContain("generation:c1");
    expect(ids).not.toContain("generation:x1");
    expect(ids).not.toContain("generation:f1");
    expect(buildTaskQueue([], [], finished, Date.now(), ["generation:c1"]).items.map(item => item.id)).not.toContain("generation:c1");
  } finally { await app.close(); }
});
it("dismisses a single finished (failed) task via the dismiss action without needing an external handler", async () => {
  const app = Fastify();
  const failed: JobSnapshot[] = [{ id: "f1", promptId: "f1", status: "failed", outputs: [], startedAt: 12, finishedAt: 22 }];
  const dismissed = new Set<string>();
  registerTaskQueue(app, { runs: () => [], media: () => [], jobs: () => failed, dismissed: { list: () => [...dismissed], add: ids => { for (const id of ids) dismissed.add(id); } } });
  try {
    const item = buildTaskQueue([], [], failed).items[0];
    expect(item.actions).toContain("dismiss");
    const resp = await app.inject({ method: "POST", url: "/api/task-queue/generation%3Af1/dismiss", payload: {} });
    expect(resp.statusCode).toBe(200);
    expect(dismissed.has("generation:f1")).toBe(true);
    expect((await app.inject({ method: "GET", url: "/api/task-queue" })).json().items.map((entry: { id: string }) => entry.id)).not.toContain("generation:f1");
  } finally { await app.close(); }
});
