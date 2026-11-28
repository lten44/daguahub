// 云端任务的状态机：内存 Map + AbortController。
//
// 为什么不落盘：云端任务的真相在厂商那边（task id），本地只需要记住「刚才那个 jobId
// 对应哪次请求」。进程重启后拿不回来也无所谓——用户重新点一次即可，不会丢素材
// （产物一生成就落到 library/generated 了）。
import { randomBytes } from "node:crypto";
import type { JobSnapshot, JobStatus } from "@daguahub/core";
import { CloudError, runCloudModel, type CloudRunOutput } from "./protocols.js";
import type { CloudModelConfig, CloudProviderConfig } from "./types.js";

export interface CloudJob extends JobSnapshot {
  progress: number;
  note?: string;
  providerId: string;
  modelId: string;
  kind: "image" | "video";
}

interface SubmitInput {
  provider: CloudProviderConfig;
  model: CloudModelConfig;
  prompt: string;
  width?: number;
  height?: number;
  n?: number;
  referenceImages?: string[];
  outputDir: string;
  /** 相对路径 → 前端能直接用的 URL（和本地产物同一个出口）。 */
  toUrl: (relative: string) => string;
}

const jobs = new Map<string, CloudJob>();
const aborts = new Map<string, AbortController>();
const MAX_KEPT = 60;

function trimHistory(): void {
  if (jobs.size <= MAX_KEPT) return;
  const finished = [...jobs.values()]
    .filter((job) => job.finishedAt)
    .sort((a, b) => (a.finishedAt ?? 0) - (b.finishedAt ?? 0));
  for (const job of finished.slice(0, jobs.size - MAX_KEPT)) jobs.delete(job.id);
}

export function listCloudJobs(): CloudJob[] {
  return [...jobs.values()].sort((a, b) => b.startedAt - a.startedAt);
}

export function getCloudJob(id: string): CloudJob | undefined {
  return jobs.get(id);
}

export function cancelCloudJob(id: string): CloudJob | undefined {
  const job = jobs.get(id);
  if (!job) return undefined;
  if (job.status === "queued" || job.status === "running") {
    aborts.get(id)?.abort();
    job.status = "canceled";
    job.finishedAt = Date.now();
    job.note = "已取消";
  }
  return job;
}

/** 提交一次云端生成，立刻返回 job（后台跑）。失败也写进 job，前端轮询就能看到原因。 */
export function submitCloudJob(input: SubmitInput): CloudJob {
  const id = `cloud-${randomBytes(5).toString("hex")}`;
  const controller = new AbortController();
  const job: CloudJob = {
    id,
    promptId: null,
    status: "queued",
    outputs: [],
    startedAt: Date.now(),
    progress: 0,
    providerId: input.provider.id,
    modelId: input.model.id,
    kind: input.model.kind,
  };
  jobs.set(id, job);
  aborts.set(id, controller);
  trimHistory();

  void (async () => {
    job.status = "running";
    try {
      const outputs: CloudRunOutput[] = await runCloudModel({
        provider: input.provider,
        model: input.model,
        prompt: input.prompt,
        width: input.width,
        height: input.height,
        n: input.n,
        referenceImages: input.referenceImages,
        outputDir: input.outputDir,
        signal: controller.signal,
        onProgress: (progress, note) => {
          job.progress = Math.max(job.progress, Math.min(99, progress));
          if (note) job.note = note;
        },
      });
      job.outputs = outputs.map((item) => ({
        filename: item.filename,
        subfolder: "",
        type: "output",
        url: input.toUrl(item.filename),
        kind: item.kind,
        width: item.width,
        height: item.height,
        duration: item.duration,
      }));
      job.progress = 100;
      // 取消可能发生在生成途中（cancelCloudJob 会把 status 改成 canceled）。
      // 这里按运行时的真实值判断，取消优先，别把已取消的任务改成成功。
      const current = job.status as JobStatus;
      job.status = current === "canceled" ? "canceled" : "succeeded";
      job.finishedAt = Date.now();
      job.note = undefined;
    } catch (error) {
      if (job.status === "canceled") {
        job.finishedAt = Date.now();
        return;
      }
      job.status = "failed";
      job.finishedAt = Date.now();
      if (error instanceof CloudError) {
        job.error = error.detail ? `${error.message}：${error.detail}` : error.message;
      } else {
        job.error = (error as Error)?.message || String(error);
      }
    } finally {
      aborts.delete(id);
    }
  })();

  return job;
}

/** 对外快照：多带 progress / note，前端进度条直接用。 */
export function cloudJobSnapshot(job: CloudJob): CloudJob {
  return { ...job, outputs: [...job.outputs] };
}

export function cloudJobStatusLabel(status: JobStatus): string {
  switch (status) {
    case "queued":
      return "排队中";
    case "running":
      return "生成中";
    case "succeeded":
      return "已完成";
    case "failed":
      return "失败";
    default:
      return "已取消";
  }
}
