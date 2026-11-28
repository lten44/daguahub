import type { FastifyInstance } from "fastify";
import type { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type { EditorDoc, EditorRenderJob, EditorProjectRecord } from "@daguahub/core";
import { ffmpegBin, runFfmpegCapture, type EditorMediaOptions } from "./media.js";
import { docDurationFrames } from "./projects.js";
import { recordLineage, urlLineageKey, writeSidecar } from "../assets/lineageRecord.js";
import { resolveFontFile, textClips } from "./text.js";
import { buildArgs, listClips } from "./filters.js";

/**
 * 成片渲染：按视频轨时间线顺序拼接（支持转场/变速/倒放）+ 可选音频轨混入 + 文字/字幕烧录。
 * 明确边界：音频不参与 xfade（转场只做画面），多轨合成与画中画未接。
 * 参数拼装在 filters.ts，这里只负责排队、跑进程、落库与写边车。
 */

const jobs = new Map<string, EditorRenderJob>();

async function runJob(jobId: string, project: EditorProjectRecord, clipIds: string[] | undefined, db: DatabaseSync, options: EditorMediaOptions) {
  const job = jobs.get(jobId);
  if (!job) return;
  try {
    const clips = listClips(project.doc, clipIds);
    const outDir = path.join(options.generatedDir, "editor");
    fs.mkdirSync(outDir, { recursive: true });
    const outFile = path.join(outDir, `${jobId}.mp4`);
    // 文字轨要烧进画面：先确认有字体，缺字体就明确失败，不悄悄丢掉观众要看的字幕。
    const texts = textClips(project.doc);
    const fontFile = texts.length > 0 ? resolveFontFile() : null;
    if (texts.length > 0 && !fontFile) {
      job.status = "failed";
      job.error = "工程里有字幕/文字，但找不到可用的中文字体；请设置 DAGUAHUB_FONT 指向一个 ttf 文件";
      job.finishedAt = Date.now();
      return;
    }
    const textOptions =
      texts.length > 0 && fontFile
        ? {
            tempDir: outDir,
            fontFile,
            writeText: (file: string, text: string) => fs.writeFileSync(file, text, "utf8"),
          }
        : undefined;
    const built = buildArgs(project.doc, clips, options, outFile, textOptions);
    if (built.error) {
      job.status = "failed";
      job.error = built.error;
      job.finishedAt = Date.now();
      return;
    }
    job.status = "running";
    job.progress = 0.2;
    const result = await runFfmpegCapture(ffmpegBin(), built.args, false, 30 * 60_000);
    if (result.code !== 0 || !fs.existsSync(outFile)) {
      job.status = "failed";
      job.error = result.stderr.slice(-800) || "ffmpeg failed";
      job.finishedAt = Date.now();
      return;
    }
    job.status = "done";
    job.progress = 1;
    job.url = `/api/library/file?source=generate&path=${encodeURIComponent(`editor/${jobId}.mp4`)}`;
    job.finishedAt = Date.now();
    // 溯源：成片 ← 工程 ← 每个素材片段；边车写进同目录，拖回工作台也能认出出处。
    try {
      const parentKeys = [`project:${project.id}`];
      for (const clip of [...clips.video, ...clips.audio]) {
        const url = clip.source.url;
        if (url) parentKeys.push(urlLineageKey(url));
      }
      recordLineage(db, {
        key: `project:${project.id}`,
        kind: "project",
        label: project.name,
        params: { fps: project.doc.fps, width: project.doc.width, height: project.doc.height },
        projectId: project.id,
      });
      recordLineage(db, {
        key: `export:${jobId}`,
        kind: "export",
        label: project.name,
        params: {
          jobId,
          clipCount: clips.video.length + clips.audio.length,
          durationFrames: docDurationFrames(project.doc),
          url: job.url,
        },
        parents: parentKeys,
        projectId: project.id,
      });
      await writeSidecar(outFile, {
        jobId,
        mode: "editor-render",
        note: `剪辑工程《${project.name}》`,
        at: job.finishedAt,
        status: "succeeded",
      }).catch(() => undefined);
    } catch {
      /* 溯源表缺失时不影响出片 */
    }
  } catch (error) {
    job.status = "failed";
    job.error = String(error);
    job.finishedAt = Date.now();
  }
}

export function registerEditorRender(app: FastifyInstance, db: DatabaseSync, options: EditorMediaOptions): void {
  app.post("/api/editor/render", async (request, reply) => {
    const body = (request.body ?? {}) as { projectId?: string; clipIds?: string[] };
    const projectId = String(body.projectId ?? "");
    if (!projectId) return reply.code(400).send({ error: "projectId is required" });
    const row = db.prepare("SELECT * FROM editor_projects WHERE id = ?").get(projectId) as unknown as
      | { id: string; name: string; doc_json: string; revision: number; created_at: number; updated_at: number }
      | undefined;
    if (!row) return reply.code(404).send({ error: "project not found" });
    const project: EditorProjectRecord = {
      id: row.id,
      name: row.name,
      doc: JSON.parse(row.doc_json || "{}") as EditorDoc,
      revision: row.revision,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
    const jobId = randomUUID();
    const job: EditorRenderJob = { id: jobId, status: "queued", progress: 0, startedAt: Date.now() };
    jobs.set(jobId, job);
    void runJob(jobId, project, Array.isArray(body.clipIds) ? body.clipIds : undefined, db, options);
    return { job };
  });

  app.get("/api/editor/render/:jobId", async (request, reply) => {
    const { jobId } = request.params as { jobId: string };
    const job = jobs.get(jobId);
    if (!job) return reply.code(404).send({ error: "render job not found" });
    return { job };
  });
}
