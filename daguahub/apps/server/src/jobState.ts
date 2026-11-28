import { randomUUID } from "node:crypto";
import { closeSync, fsyncSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { relayVsrX2, resolveH3VideoTiming, type GenerateImageRequest, type GenerateMode, type H3VideoTiming, type JobSnapshot, type JobOutput } from "@daguahub/core";
import { z } from "zod";

export interface JobRecord extends JobSnapshot {
  /** Keep native results alongside delivery copies for project cleanup and recovery. */
  sourceOutputs?: JobOutput[];
  request: GenerateImageRequest;
  promptId: string;
  startedAt: number;
  refreshing?: boolean;
  mode: GenerateMode;
  /** Present only for jobs submitted with the native-sampling/delivery pipeline. */
  videoTiming?: H3VideoTiming;
}

const mode = z.enum(["t2i", "i2i", "t2v", "i2v", "ref2v", "t2m", "cover", "upscale"]);
const enhancement = z.object({ sourceUrl: z.string(), sourceSha256: z.string().regex(/^[a-f0-9]{64}$/),
  width: z.number().int().positive(), height: z.number().int().positive(), fps: z.number().positive(),
  frameCount: z.number().int().positive(), duration: z.number().positive(), hasAudio: z.boolean(),
  factor: z.literal(2), model: z.literal(relayVsrX2.model), vae: z.literal(relayVsrX2.vae), revision: z.literal(relayVsrX2.revision) });
const videoTiming = z.object({
  requestedDuration: z.number().min(1).max(15), nativeFps: z.literal(24),
  generatedFrames: z.number().int().positive(), generatedDuration: z.number().positive(),
  fps: z.number().int().min(8).max(60), outputFrames: z.number().int().positive(), outputDuration: z.number().positive(),
}).refine(value => {
  const expected = resolveH3VideoTiming(value.requestedDuration, value.fps);
  return value.generatedFrames === expected.generatedFrames && value.generatedDuration === expected.generatedDuration &&
    value.outputFrames === expected.outputFrames && value.outputDuration === expected.outputDuration;
}, "视频时长计划不一致");
const output = z.object({
  filename: z.string(), subfolder: z.string(), type: z.string(), url: z.string(),
  kind: z.enum(["image", "video", "audio"]).optional(),
  width: z.number().finite().optional(), height: z.number().finite().optional(),
  duration: z.number().finite().optional(),
  fps: z.number().positive().finite().optional(), frameCount: z.number().int().positive().optional(),
}).passthrough();
const records = z.array(z.object({
  id: z.string().min(1), promptId: z.string().min(1),
  status: z.enum(["queued", "running", "succeeded", "failed", "canceled"]),
  outputs: z.array(output), error: z.string().optional(),
  sourceOutputs: z.array(output).optional(),
  startedAt: z.number().finite().nonnegative(), finishedAt: z.number().finite().nonnegative().optional(),
  request: z.object({ prompt: z.string() }).passthrough(), mode,
  videoTiming: videoTiming.optional(),
  enhancement: enhancement.optional(),
}).passthrough().refine(job =>
  ["queued", "running"].includes(job.status) ? job.finishedAt === undefined : job.finishedAt !== undefined,
  "任务状态与结束时间不一致",
).refine(job => job.mode !== "upscale" || !!job.enhancement && !job.videoTiming, "增强任务缺少来源或混用了生成时长计划"))
  .refine(jobs => new Set(jobs.map(job => job.id)).size === jobs.length, "任务编号重复");

function hasCode(error: unknown, code: string): boolean {
  return error instanceof Error && "code" in error && error.code === code;
}

// Same-directory temporary file -> flush -> close -> rename, following the
// write-file-atomic approach. This single-process Hub already writes synchronously.
function atomicWrite(file: string, text: string): void {
  const temporary = `${file}.${process.pid}.${randomUUID()}.tmp`;
  let fd: number | undefined;
  let created = false;
  try {
    fd = openSync(temporary, "wx", 0o600);
    created = true;
    writeFileSync(fd, text, "utf8");
    fsyncSync(fd);
    closeSync(fd);
    fd = undefined;
    renameSync(temporary, file);
  } catch (error) {
    const errors: unknown[] = [error];
    if (fd !== undefined) {
      try { closeSync(fd); } catch (closeError) { errors.push(closeError); }
    }
    if (created) {
      try { unlinkSync(temporary); } catch (cleanupError) {
        if (!hasCode(cleanupError, "ENOENT")) errors.push(cleanupError);
      }
    }
    if (errors.length > 1) throw new AggregateError(errors, "任务记录写入及临时文件清理失败");
    throw error;
  }
}

export const JOB_STATE_WARNING = "任务仍在跟踪，但任务记录未能保存。请勿重启工作台或重复提交，恢复存储后会重试保存。";

export class JobStateStore {
  private failed = false;
  get warning(): string | undefined { return this.failed ? JOB_STATE_WARNING : undefined; }

  constructor(private readonly file: string) {}

  load(): JobRecord[] {
    let raw: string;
    try { raw = readFileSync(this.file, "utf8"); }
    catch (error) {
      if (hasCode(error, "ENOENT")) return [];
      throw new Error("无法读取任务记录，已停止启动以保护原记录；请检查存储权限。", { cause: error });
    }
    try {
      const parsed = records.parse(JSON.parse(raw));
      return parsed.map(job => ({ ...job, refreshing: false }));
    } catch {
      // Do not include prompts or file contents in the diagnostic.
      throw new Error("任务记录损坏或格式无效，已停止启动以保护原记录；请先恢复有效记录。不能将其当作空历史覆盖。");
    }
  }

  save(jobs: Iterable<JobRecord>): void {
    try {
      const sorted = [...jobs].sort((a, b) => b.startedAt - a.startedAt);
      const active = sorted.filter(job => job.finishedAt === undefined);
      const completed = sorted.filter(job => job.finishedAt !== undefined).slice(0, 200);
      const snapshot = [...active, ...completed].map(job => ({ ...job, refreshing: false }));
      // Validate before replacing anything, including state produced by the Hub.
      const validated = records.parse(snapshot);
      atomicWrite(this.file, JSON.stringify(validated));
      this.failed = false;
    } catch (error) {
      this.failed = true;
      throw error;
    }
  }
}
