import type { FastifyInstance } from "fastify";
import type { DirectorRun, DirectorMediaJob, GenerateImageRequest, JobSnapshot, TaskQueueItem, TaskQueueSnapshot, TaskQueueStep, TaskQueueAction } from "@daguahub/core";
import { z } from "zod";

interface QueueGeneration extends JobSnapshot { mode?: string; request?: GenerateImageRequest }
export interface TaskQueueSources { runs: () => DirectorRun[]; media: () => DirectorMediaJob[]; jobs: () => QueueGeneration[]; dismissed?: { list: () => string[]; add: (ids: string[]) => void } }
const purposes = { references: "角色与场景参考图", images: "分镜图片", film: "分镜视频" };
const stepKinds = { image: "图片", video: "视频", music: "配乐" };
const activeStates = new Set(["running", "queued", "canceling"]);
function duration(start: number, end?: number): number | undefined {
  return end !== undefined && Number.isFinite(end) && end >= start ? end - start : undefined;
}

const localResult = (url?: string) => url?.startsWith("/api/assets/") || url?.startsWith("/api/preview?") ? url : undefined;
function queueError(error?: string): string | undefined {
  if (!error) return undefined;
  if (/fetch failed|ECONN|ETIMEDOUT/i.test(error)) return "生成服务连接中断，任务未完成；请查看与处理后核对原任务。";
  if (/traceback|exception_message|execution_error|^\s*\[|[A-Za-z]:[\\/]/i.test(error)) return "生成或结果检查未通过，任务未完成；请进入对应制作步骤查看与处理。";
  return error.replace(/^Error:\s*/, "").slice(0, 400);
}
/** Summaries omit full generation requests and source picture bindings. */
export function buildTaskQueue(runs: DirectorRun[], media: DirectorMediaJob[], jobs: QueueGeneration[], now = Date.now(), dismissed?: Iterable<string>): TaskQueueSnapshot {
  const byJob = new Map(jobs.map(job => [job.id, job]));
  const byRun = new Map(runs.map(run => [run.id, run]));
  const claimed = new Set<string>();
  const items: TaskQueueItem[] = runs.map(run => {
    let generatedMs = 0, knownGenerated = 0;
    const steps: TaskQueueStep[] = run.steps.map(step => {
      if (step.jobId) claimed.add(step.jobId);
      for (const attempt of step.attempts ?? []) if (attempt.jobId) claimed.add(attempt.jobId);
      const job = step.jobId ? byJob.get(step.jobId) : undefined;
      const reused = !!job && (job.startedAt < run.createdAt || !!job.request?.requestId && job.request.requestId !== step.id);
      const ms = job ? duration(job.startedAt, job.finishedAt) : undefined;
      if (!reused && ms !== undefined) { generatedMs += ms; knownGenerated++; }
      const status = step.status === "succeeded" ? "completed" : job?.status === "failed" || job?.status === "canceled" ? job.status :
        step.status === "pending" || job?.status === "succeeded" ? "pending" : step.status === "submitting" || job?.status === "queued" ? "queued" : "running";
      return { title: step.reference ? `${step.reference.name} · 参考图` : step.shot ? `镜 ${step.shot} · ${stepKinds[step.kind]}` : stepKinds[step.kind], status, reused, durationMs: ms };
    });
    const current = steps.find(step => step.status !== "completed");
    const status = run.status === "ready" ? "completed" : run.status;
    const completed = steps.filter(step => step.status === "completed").length;
    const wall = duration(run.createdAt, run.finishedAt);
    const runActions: TaskQueueAction[] = run.status === "running" ? ["pause", "cancel"] : run.status === "canceling" ? ["resume"] : ["ready", "canceled"].includes(run.status) ? ["restart"] :
      ["resume", "cancel", ...(run.status === "blocked" && !run.cancelRequested && run.steps.some(step => step.jobId && ["failed", "canceled"].includes(byJob.get(step.jobId)?.status ?? "") && step.status !== "succeeded") ? ["retry" as const] : [])];
    if (["failed", "blocked", "canceled"].includes(run.status) && !runActions.includes("dismiss")) runActions.push("dismiss");
    return { id: `director:${run.id}`, source: "director", runId: run.id, projectId: run.projectId, purpose: run.purpose ?? "film", title: run.title,
      kind: purposes[run.purpose ?? "film"], status, createdAt: run.createdAt, finishedAt: run.finishedAt,
      durationMs: status === "completed" ? wall ?? (knownGenerated ? generatedMs : undefined) : undefined,
      durationKind: wall !== undefined ? "wall" : knownGenerated ? "generation" : undefined,
      phase: current ? `${current.title} · ${current.status === "queued" ? "排队/准备中" : current.status === "pending" ? "等待执行或结果核对" : current.status === "failed" ? "生成失败" : current.status === "canceled" ? "已取消" : "生成中"}` : "生成已结束，质量确认仍在对应制作步骤中进行",
      completed, total: steps.length, error: queueError(run.error), steps,
      actions: runActions };
  });
  for (const job of media) {
    const run = byRun.get(job.runId);
    const chunks = job.enhancement?.chunks;
    for (const chunk of chunks ?? []) {
      if (chunk.jobId) claimed.add(chunk.jobId);
      for (const attempt of chunk.attempts ?? []) claimed.add(attempt.jobId);
    }
    const status = job.status === "ready" ? "completed" : job.status === "running" && job.cancelRequested ? "canceling" : job.status;
    const completed = status === "completed" ? (chunks?.length || 1) : chunks?.filter(chunk => chunk.phase === "ready").length ?? 0;
    items.push({ id: `media:${job.id}`, source: "media", runId: job.runId, projectId: run?.projectId, purpose: "film",
      title: run?.title ?? "历史成片", kind: job.kind === "audio" ? "配音与声音准备" : job.kind === "export" ? "合成成片" : "成片 2 倍增强",
      status, createdAt: job.createdAt, finishedAt: job.finishedAt, durationMs: status === "completed" ? duration(job.createdAt, job.finishedAt) : undefined, durationKind: "wall",
      completed, total: chunks?.length || 1, error: queueError(job.error), resultUrl: status === "completed" ? localResult(job.output?.url) : undefined,
      phase: status === "completed" ? "处理已结束" : chunks ? `分段增强 ${completed}/${chunks.length}；全部分段完成后合并成片` : job.kind === "audio" ? "准备与检查声音" : "合成与检查成片",
      actions: job.kind === "enhance" ? status === "running" ? ["cancel"] : status === "canceling" ? ["resume"] : status === "failed" || status === "canceled" ? ["resume", "retry", "dismiss"] : [] : ["failed", "canceled"].includes(status) ? ["dismiss"] : [] });
  }
  for (const job of jobs.filter(job => !claimed.has(job.id))) {
    items.push({ id: `generation:${job.id}`, source: "generation", title: job.request?.outputName || "画布 / 工作台生成任务",
      kind: job.mode === "upscale" ? "画质增强" : job.mode === "t2m" || job.mode === "cover" ? "音乐生成" : ["t2v", "i2v", "ref2v"].includes(job.mode ?? "") ? "视频生成" : "图片生成",
      status: job.status === "succeeded" ? "completed" : job.status, createdAt: job.startedAt, finishedAt: job.finishedAt,
      durationMs: job.status === "succeeded" ? duration(job.startedAt, job.finishedAt) : undefined, durationKind: "wall", completed: job.status === "succeeded" ? 1 : 0, total: 1,
      phase: job.status === "queued" ? "排队/准备中" : job.status === "running" ? "模型生成与结果检查中" : "生成已结束",
      error: queueError(job.error), resultUrl: job.status === "succeeded" ? localResult(job.outputs[0]?.url) : undefined,
      actions: job.status === "queued" || job.status === "running" ? ["cancel"] : job.status === "succeeded" ? (job.request ? ["restart"] : []) : ["dismiss", ...(job.request ? ["restart" as const] : [])] });
  }
  const hidden = new Set(dismissed ?? []);
  const ordered = items.filter(item => !hidden.has(item.id)).sort((a, b) => Number(activeStates.has(b.status)) - Number(activeStates.has(a.status)) || Number(b.status !== "completed") - Number(a.status !== "completed") || b.createdAt - a.createdAt);
  // Every unfinished task remains visible even when there are many historical results.
  const unfinished = ordered.filter(item => item.status !== "completed"), history = ordered.filter(item => item.status === "completed");
  return { items: [...unfinished, ...history.slice(0, 40)], active: ordered.filter(item => activeStates.has(item.status)).length,
    unfinished: unfinished.length, completed: history.length, updatedAt: now, historyLimit: 40 };
}
export function registerTaskQueue(app: FastifyInstance, sources: TaskQueueSources, action?: (item: TaskQueueItem, action: TaskQueueAction) => Promise<{ runId?: string; projectId?: string; purpose?: TaskQueueItem["purpose"] }>) {
  app.get("/api/task-queue", (_request, reply) => {
    reply.header("Cache-Control", "no-store");
    return buildTaskQueue(sources.runs(), sources.media(), sources.jobs(), Date.now(), sources.dismissed?.list());
  });
  app.post("/api/task-queue/clear", (_request, reply) => {
    reply.header("Cache-Control", "no-store");
    const current = buildTaskQueue(sources.runs(), sources.media(), sources.jobs(), Date.now(), sources.dismissed?.list());
    const ids = current.items.filter(item => item.status === "completed" || item.status === "canceled" || item.status === "failed").map(item => item.id);
    if (ids.length) sources.dismissed?.add(ids);
    return { cleared: ids.length, ...buildTaskQueue(sources.runs(), sources.media(), sources.jobs(), Date.now(), sources.dismissed?.list()) };
  });
  const processing = new Set<string>();
  app.post<{ Params: { id: string; action: string } }>("/api/task-queue/:id/:action", async (request, reply) => {
    const parsed = z.enum(["pause", "cancel", "resume", "retry", "restart", "dismiss"]).safeParse(request.params.action);
    const item = buildTaskQueue(sources.runs(), sources.media(), sources.jobs(), Date.now(), sources.dismissed?.list()).items.find(item => item.id === request.params.id);
    if (!parsed.success || !item || !item.actions?.includes(parsed.data)) return reply.code(409).send({ error: "任务状态已变化或不支持此操作，请刷新后再试。" });
    if (parsed.data === "dismiss") { sources.dismissed?.add([item.id]); return { ok: true, dismissed: true }; }
    if (!action) return reply.code(409).send({ error: "任务状态已变化或不支持此操作，请刷新后再试。" });
    if (processing.has(item.id)) return reply.code(409).send({ error: "此任务正在处理操作，请等待结果。" });
    processing.add(item.id);
    try { return { ok: true, ...await action(item, parsed.data) }; }
    catch (error) { app.log.warn({ err: error }, "queue action failed"); return reply.code(409).send({ error: "操作未完成，请查看最新任务状态与提示，未确认前不要重复生成。" }); }
    finally { processing.delete(item.id); }
  });
}
