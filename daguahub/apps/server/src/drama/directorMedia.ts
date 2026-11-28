import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { realpath, rename, rm } from "node:fs/promises";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import type { AudioCue, DirectorRun, DirectorMediaJob, PreparedTrack } from "@daguahub/core";
import { z } from "zod";
import { Director, directorConfig, type DirectorJobs } from "./director.js";
import { GenerationNotSubmitted } from "../generationIntents.js";
import { createFilmEnhancement, extractFilmChunk, filmEnhancementSchema, FilmEnhancementError, joinEnhancedFilm, mediaSha256 } from "../filmEnhancement.js";
import { listLocalVoices, synthesizeLocalVoice } from "../localVoice.js";
import { indexTtsStatus } from "../indexTts.js";
import { probeDeliveryVideo, runMediaTool } from "../videoDelivery.js";

export interface MediaStorage { assets: string; output: string }
class MediaInputError extends Error {}
const localUrl = z.string().refine(url => url.startsWith("/api/assets/") || url.startsWith("/api/preview?"));
export async function resolveLocalMedia(url: string, storage: MediaStorage): Promise<string> {
  if (!localUrl.safeParse(url).success) throw new MediaInputError("素材必须来自本机资产。");
  const parsed = new URL(url, "http://127.0.0.1");
  const upload = parsed.pathname.startsWith("/api/assets/");
  const root = await realpath(upload ? storage.assets : storage.output);
  const filename = upload ? decodeURIComponent(parsed.pathname.slice("/api/assets/".length)) : parsed.searchParams.get("filename");
  if (!filename || filename !== path.basename(filename) || (!upload && parsed.searchParams.get("type") !== "output")) throw new MediaInputError("素材路径无效。");
  const file = await realpath(path.resolve(root, upload ? "" : parsed.searchParams.get("subfolder") || "", filename));
  const relative = path.relative(root, file);
  if (relative.startsWith("..") || path.isAbsolute(relative)) throw new MediaInputError("素材超出本机资产目录。");
  return file;
}
export async function audioDuration(file: string): Promise<number> {
  const result = z.object({ streams: z.array(z.object({ codec_type: z.string() })), format: z.object({ duration: z.string() }) })
    .parse(JSON.parse(await runMediaTool("ffprobe", ["-v", "error", "-show_streams", "-show_format", "-of", "json", file], 30_000)));
  const duration = Number(result.format.duration);
  if (!result.streams.some(stream => stream.codec_type === "audio") || !Number.isFinite(duration) || duration <= .01)
    throw new MediaInputError("选中的文件没有有效声音。");
  return duration;
}
export function timeline(run: DirectorRun) {
  let duration = 0;
  const shots = run.shots.map(shot => {
    const video = run.steps.find(step => step.shot === shot.index && step.kind === "video");
    if (video?.status !== "succeeded" || !video.output?.duration) throw new MediaInputError("分镜视频尚未完成或缺少实测时长。");
    const start = duration; duration += video.output.duration;
    return { index: shot.index, start, duration: video.output.duration, url: video.output.url };
  });
  return { shots, duration };
}

export class DirectorMedia {
  private active = new Map<string, Promise<void>>();
  private unsaved = new Map<string, DirectorMediaJob>();
  private preparing = new Set<string>();
  private closing = false;
  constructor(private db: DatabaseSync, private director: Director, private storage: MediaStorage, private jobs?: DirectorJobs) {
    db.exec("CREATE TABLE IF NOT EXISTS director_media (id TEXT PRIMARY KEY, run_id TEXT NOT NULL, state TEXT NOT NULL, created_at INTEGER NOT NULL)");
    for (const job of this.list()) if (job.status === "running") { job.status = "failed";
      job.error = job.kind === "enhance" ? "工作台已重启；继续时先核对原任务，已完成分段保留。" : "工作台重启中断了处理，请重新准备声音或导出。已完成素材保留。"; this.save(job); }
  }
  list(runId?: string): DirectorMediaJob[] {
    // Retry persistence only; never repeat synthesis or encoding after a storage fault.
    for (const [id, job] of this.unsaved) {
      try { this.save(job); this.unsaved.delete(id); }
      catch (error) { console.error("Director media result awaiting storage recovery", error); }
    }
    return this.db.prepare("SELECT state FROM director_media ORDER BY created_at DESC").all().map(raw => {
      const state = z.object({ state: z.string() }).parse(raw).state;
      // Only server-owned records enter this table. Parse envelope, then retain the concrete typed payload.
      const parsed: unknown = JSON.parse(state);
      const job = mediaJob.parse(parsed);
      return this.unsaved.has(job.id) ? { ...job, status: "failed" as const, error: "处理结果暂时无法保存，已在内存保留。请恢复存储并保持工作台运行，系统会自动补存；请勿重新生成或重启。" } : job;
    }).filter(job => !runId || job.runId === runId);
  }
  get(id: string): DirectorMediaJob {
    const job = this.list().find(item => item.id === id);
    if (!job) throw new MediaInputError("声音/导出记录不存在。");
    return job;
  }
  private save(job: DirectorMediaJob) {
    if (job.status === "running") delete job.finishedAt;
    else if (this.active.has(job.id) && job.finishedAt === undefined) job.finishedAt = Date.now();
    this.db.prepare("INSERT INTO director_media VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET state=excluded.state")
      .run(job.id, job.runId, JSON.stringify(job), job.createdAt);
  }
  private start(run: DirectorRun, kind: DirectorMediaJob["kind"], work: (job: DirectorMediaJob) => Promise<void>): DirectorMediaJob {
    if (run.status !== "ready") throw new MediaInputError("请先完成所选分镜视频。");
    const existing = this.list(run.id);
    if (this.unsaved.size) throw new MediaInputError("媒体结果尚未保存，请先恢复存储，系统会自动补存；不会重复处理。");
    if (this.preparing.size) throw new MediaInputError("成片正在准备处理，请稍后再试。");
    if (existing.some(job => job.status === "running")) throw new MediaInputError("此制作版本正在处理声音或导出，请等待。");
    const job: DirectorMediaJob = { id: randomUUID(), runId: run.id, kind, status: "running", createdAt: Date.now() };
    this.save(job);
    const task = work(job).then(() => { job.status = "ready"; }).catch(error => {
      console.error(`Director ${kind} processing failed`, error);
      job.status = "failed"; job.error = error instanceof MediaInputError ? error.message : "本机媒体处理未完成，请检查素材与声音服务后重试；未发布成片。";
    }).then(() => {
      try { this.save(job); }
      catch (error) { this.unsaved.set(job.id, structuredClone(job)); console.error("Director media state could not be saved; result retained for recovery", error); }
    }).finally(() => { this.active.delete(job.id); });
    this.active.set(job.id, task); return job;
  }
  prepare(runId: string, override?: AudioCue[], voiceBindings: Record<string, string> = {}, scriptDialogue = true): DirectorMediaJob {
    const run = this.director.get(runId);
    const cues = override ?? run.config.cues;
    return this.start(run, "audio", async job => {
      const timing = timeline(run); const tracks: PreparedTrack[] = [];
      const voices = { ...Object.fromEntries(run.config.cast.filter(item => item.voice).map(item => [item.id, item.voice || ""])), ...voiceBindings };
      // Explicit cues override legacy per-shot dialogue; an empty cue list still keeps entered dialogue.
      const expanded: AudioCue[] = [...cues];
      for (const shot of run.shots) {
        if (!scriptDialogue) continue;
        if (!shot.dialogue?.trim() || cues.some(cue => cue.kind === "dialogue" && cue.shot === shot.index)) continue;
        let sequence = 0;
        for (const line of shot.dialogue.split(/\n+/).filter(Boolean)) {
          const labeled = /^([^：:]{1,40})[：:]\s*(.+)$/.exec(line.trim());
          const cast = labeled ? run.config.cast.find(item => item.id === labeled[1] || item.name === labeled[1]) : undefined;
          if (labeled && !cast) throw new MediaInputError(`镜 ${shot.index} 的说话人“${labeled[1]}”未绑定角色。`);
          expanded.push({ id: `legacy-${shot.index}-${sequence++}`, kind: "dialogue", shot: shot.index, offset: 0, gain: .9,
            text: labeled ? labeled[2] : line, speaker: cast?.id ?? "narrator" });
        }
      }
      const previousEnds = new Map<number, number>();
      for (let i = 0; i < expanded.length; i++) {
        const cue = expanded[i]; const shot = timing.shots.find(item => item.index === cue.shot);
        if (!shot) throw new MediaInputError(`声音片段 ${cue.id} 的镜头不在本次制作中。`);
        let url = cue.url; let voice: string | undefined;
        if (cue.kind === "dialogue" && !url) {
          voice = voices[cue.speaker || "narrator"];
          if (!voice || !cue.text?.trim()) throw new MediaInputError(`镜 ${cue.shot} 缺少对白文本或角色音色；也可上传配音。`);
          const name = `voice-${job.id}-${i}.wav`; const temporary = path.join(this.storage.assets, `${name}.partial`);
          try {
            await synthesizeLocalVoice(this.storage.assets, voice, cue.text, cue.rate ?? 0, temporary);
            await audioDuration(temporary); await rename(temporary, path.join(this.storage.assets, name));
          } finally { await rm(temporary, { force: true }); }
          url = `/api/assets/${name}`;
        }
        if (!url) throw new MediaInputError(`镜 ${cue.shot} 的${cue.kind === "sfx" ? "动作音效" : cue.kind === "ambience" ? "环境声" : "音乐"}尚未选择素材。`);
        const measured = await audioDuration(await resolveLocalMedia(url, this.storage));
        const offset = cue.kind === "dialogue" && (cue.autoSequence || cue.id.startsWith("legacy-")) ? previousEnds.get(cue.shot) || 0 : cue.offset;
        const available = cue.kind === "dialogue" || cue.kind === "sfx" ? shot.duration - offset : timing.duration - shot.start - offset;
        const length = cue.kind === "dialogue" || cue.kind === "sfx" ? Math.min(measured, cue.duration ?? measured) : cue.duration ?? available;
        if (cue.kind === "dialogue" && cue.duration && measured > cue.duration + .025) throw new MediaInputError(`镜 ${cue.shot} 对白超过指定长度，请改稿、调语速或延长镜头，不会自动截断。`);
        if (offset < 0 || length <= 0 || length > available + .025 || (cue.kind === "dialogue" && measured > available + .025))
          throw new MediaInputError(`镜 ${cue.shot} 的声音超过镜头/全片时长，请调整位置或延长镜头。`);
        tracks.push({ id: cue.id, kind: cue.kind, shot: cue.shot, start: shot.start + offset,
          duration: length, gain: cue.gain, url, text: cue.text, speaker: cue.speaker, voice });
        if (cue.kind === "dialogue") previousEnds.set(cue.shot, offset + measured + .08);
      }
      if (run.config.musicPrompt.trim() && !cues.some(cue => cue.kind === "music")) {
        const music = run.steps.find(step => step.kind === "music" && step.status === "succeeded")?.output;
        if (!music) throw new MediaInputError("配乐任务尚未完成，不能把无配乐称为完成。");
        await audioDuration(await resolveLocalMedia(music.url, this.storage));
        tracks.push({ id: "generated-music", kind: "music", shot: timing.shots[0].index, start: 0,
          duration: timing.duration, gain: .14, url: music.url });
      }
      job.tracks = tracks;
    });
  }
  export(runId: string, audioId: string): DirectorMediaJob {
    const run = this.director.get(runId); const audio = this.get(audioId);
    if (audio.runId !== run.id || audio.kind !== "audio" || audio.status !== "ready" || !audio.tracks)
      throw new MediaInputError("请选择同一制作版本已完成的声音方案。");
    if (audio.tracks.length && !audio.reviewed) throw new MediaInputError("请先试听并确认声音方案，检查说话人、动作音效与配乐，避免未知人声进入成片。");
    if (run.shots.some(shot => !run.reviewed.includes(shot.index))) throw new MediaInputError("请逐镜查看视频，确认无乱码文字、角色和动作连续，再批准画面后导出。");
    return this.start(run, "export", async job => {
      const timing = timeline(run); const args = ["-hide_banner", "-loglevel", "error", "-nostdin", "-n"];
      for (const shot of timing.shots) {
        const file = await resolveLocalMedia(shot.url, this.storage); const measured = await probeDeliveryVideo(file);
        if (measured.hasAudio || measured.hasSubtitles || Math.abs(measured.duration - shot.duration) > .001)
          throw new MediaInputError("分镜片段的时长或静音检查失败，请重新检查交付结果。");
        args.push("-i", file);
      }
      const filters: string[] = []; const fps = run.config.fps;
      timing.shots.forEach((shot, i) => filters.push(`[${i}:v]scale=${run.config.width}:${run.config.height}:force_original_aspect_ratio=decrease,pad=${run.config.width}:${run.config.height}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=${fps},trim=duration=${shot.duration},setpts=PTS-STARTPTS,format=yuv420p[v${i}]`));
      filters.push(`${timing.shots.map((_, i) => `[v${i}]`).join("")}concat=n=${timing.shots.length}:v=1:a=0[vout]`);
      const tracks = audio.tracks || [];
      for (let i = 0; i < tracks.length; i++) {
        const track = tracks[i]; const file = await resolveLocalMedia(track.url, this.storage);
        await audioDuration(file);
        args.push(...(["music", "ambience"].includes(track.kind) ? ["-stream_loop", "-1"] : []), "-i", file);
        filters.push(`[${timing.shots.length + i}:a]aresample=48000,atrim=duration=${track.duration},asetpts=PTS-STARTPTS,volume=${track.gain}${track.kind === "music" ? `,afade=t=in:d=0.25,afade=t=out:st=${Math.max(0, track.duration - .5)}:d=0.5` : ""},adelay=${Math.round(track.start * 1000)}:all=1,apad,atrim=duration=${timing.duration}[a${i}]`);
      }
      const dialogue = tracks.flatMap((track, i) => track.kind === "dialogue" ? [`a${i}`] : []);
      const music = tracks.flatMap((track, i) => track.kind === "music" ? [`a${i}`] : []);
      let labels = tracks.map((_, i) => `a${i}`);
      if (dialogue.length && music.length) {
        filters.push(`${dialogue.map(label => `[${label}]`).join("")}amix=inputs=${dialogue.length}:normalize=0[voicemix]`);
        filters.push(`${music.map(label => `[${label}]`).join("")}amix=inputs=${music.length}:normalize=0[musicmix]`);
        filters.push("[voicemix]asplit=2[voiceout][control]", "[musicmix][control]sidechaincompress=threshold=0.02:ratio=8:attack=10:release=250[musicduck]");
        labels = ["voiceout", "musicduck", ...tracks.flatMap((track, i) => !["dialogue", "music"].includes(track.kind) ? [`a${i}`] : [])];
      }
      if (labels.length) filters.push(`${labels.map(label => `[${label}]`).join("")}amix=inputs=${labels.length}:normalize=0,alimiter=limit=0.95:level=false[aout]`);
      const name = `film-${job.id}.mp4`; const temporary = path.join(this.storage.assets, `${name}.partial`);
      try {
        args.push("-filter_complex", filters.join(";"), "-map", "[vout]", ...(labels.length ? ["-map", "[aout]", "-c:a", "aac"] : ["-an"]),
          "-c:v", "libx264", "-preset", "fast", "-crf", "18", "-t", String(timing.duration), "-map_metadata", "-1", "-map_chapters", "-1", "-movflags", "+faststart", "-f", "mp4", temporary);
        await runMediaTool("ffmpeg", args, 10 * 60_000);
        const measured = await probeDeliveryVideo(temporary);
        if (Math.abs(measured.duration - timing.duration) > 1 / fps || measured.fps !== fps || measured.hasSubtitles || measured.hasAudio !== !!labels.length ||
          measured.frameCount !== Math.round(timing.duration * fps) || (labels.length && Math.abs(measured.audioDuration - timing.duration) > .05))
          throw new MediaInputError("成片实际时长、帧数或声音检查未通过，未发布文件。");
        await rename(temporary, path.join(this.storage.assets, name));
        job.output = { filename: name, subfolder: "", type: "upload", url: `/api/assets/${name}`, kind: "video", duration: measured.duration,
          width: measured.width, height: measured.height, fps: measured.fps, frameCount: measured.frameCount };
      } finally { await rm(temporary, { force: true }); }
    });
  }
  exportNative(runId: string): DirectorMediaJob {
    const run = this.director.get(runId);
    if (run.config.audioMode !== "native") throw new MediaInputError("本次制作不是原生发声模式，请使用配音成片。");
    if (run.shots.some(shot => !run.reviewed.includes(shot.index))) throw new MediaInputError("请逐镜查看视频，确认无乱码文字、角色和动作连续，再批准画面后导出。");
    return this.start(run, "export", async job => {
      const timing = timeline(run); const fps = run.config.fps; const args = ["-hide_banner", "-loglevel", "error", "-nostdin", "-n"];
      for (const shot of timing.shots) {
        const file = await resolveLocalMedia(shot.url, this.storage); const measured = await probeDeliveryVideo(file);
        if (!measured.hasAudio || measured.hasSubtitles || Math.abs(measured.duration - shot.duration) > .001)
          throw new MediaInputError("分镜片段缺少原生音轨、时长不符或含字幕，请重新生成该镜后再导出。");
        args.push("-i", file);
      }
      const filters: string[] = [];
      timing.shots.forEach((shot, i) => {
        filters.push(`[${i}:v]scale=${run.config.width}:${run.config.height}:force_original_aspect_ratio=decrease,pad=${run.config.width}:${run.config.height}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=${fps},trim=duration=${shot.duration},setpts=PTS-STARTPTS,format=yuv420p[v${i}]`);
        filters.push(`[${i}:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,atrim=duration=${shot.duration},asetpts=PTS-STARTPTS[a${i}]`);
      });
      filters.push(`${timing.shots.map((_, i) => `[v${i}][a${i}]`).join("")}concat=n=${timing.shots.length}:v=1:a=1[vout][aout]`);
      const name = `film-${job.id}.mp4`; const temporary = path.join(this.storage.assets, `${name}.partial`);
      try {
        args.push("-filter_complex", filters.join(";"), "-map", "[vout]", "-map", "[aout]", "-c:a", "aac",
          "-c:v", "libx264", "-preset", "fast", "-crf", "18", "-t", String(timing.duration), "-map_metadata", "-1", "-map_chapters", "-1", "-movflags", "+faststart", "-f", "mp4", temporary);
        await runMediaTool("ffmpeg", args, 10 * 60_000);
        const measured = await probeDeliveryVideo(temporary);
        if (Math.abs(measured.duration - timing.duration) > 1 / fps || measured.fps !== fps || measured.hasSubtitles || !measured.hasAudio ||
          measured.frameCount !== Math.round(timing.duration * fps) || Math.abs(measured.audioDuration - timing.duration) > .05)
          throw new MediaInputError("原生发声成片实际时长、帧数或声音检查未通过，未发布文件。");
        await rename(temporary, path.join(this.storage.assets, name));
        job.output = { filename: name, subfolder: "", type: "upload", url: `/api/assets/${name}`, kind: "video", duration: measured.duration,
          width: measured.width, height: measured.height, fps: measured.fps, frameCount: measured.frameCount };
      } finally { await rm(temporary, { force: true }); }
    });
  }
  async enhance(sourceId: string): Promise<DirectorMediaJob> {
    if (!this.jobs) throw new MediaInputError("成片增强服务尚未连接。");
    const source = this.get(sourceId);
    if (source.kind !== "export" || source.status !== "ready" || !source.output) throw new MediaInputError("请先导出原始成片，再提升画质。");
    const existing = this.list(source.runId);
    const prior = existing.find(item => item.kind === "enhance" && item.enhancement?.sourceId === sourceId);
    if (prior) return prior;
    if (this.preparing.has(sourceId) || this.unsaved.size || existing.some(item => item.status === "running"))
      throw new MediaInputError("成片正在处理中，请等待当前操作完成。");
    this.preparing.add(sourceId);
    try {
      const id = randomUUID();
      const enhancement = await createFilmEnhancement(sourceId, source.output.url, await resolveLocalMedia(source.output.url, this.storage), id);
      const job: DirectorMediaJob = { id, runId: source.runId, kind: "enhance", status: "running", createdAt: Date.now(), enhancement };
      this.save(job); this.launchEnhancement(job); return job;
    } finally { this.preparing.delete(sourceId); }
  }
  /** Chunked 2× enhancement for an arbitrary local video (canvas long-video upscale). */
  async enhanceSource(sourceUrl: string, id: string = sourceUrl): Promise<DirectorMediaJob> {
    if (!this.jobs) throw new MediaInputError("成片增强服务尚未连接。");
    const source = await resolveLocalMedia(sourceUrl, this.storage);
    const existing = this.list().find(item => item.kind === "enhance" && item.enhancement?.sourceId === id &&
      (item.status === "running" || item.status === "ready"));
    if (existing) return existing;
    if (this.preparing.size || this.unsaved.size) throw new MediaInputError("成片正在处理中，请等待当前操作完成。");
    this.preparing.add(id);
    try {
      const jobId = randomUUID();
      const enhancement = await createFilmEnhancement(id, sourceUrl, source, jobId);
      const job: DirectorMediaJob = { id: jobId, runId: "canvas", kind: "enhance", status: "running", createdAt: Date.now(), enhancement };
      this.save(job); this.launchEnhancement(job); return job;
    } finally { this.preparing.delete(id); }
  }
  async enhancementAction(id: string, action: "resume" | "retry" | "cancel"): Promise<DirectorMediaJob> {
    const job = this.get(id);
    if (job.kind !== "enhance" || !job.enhancement || !this.jobs) throw new MediaInputError("成片增强记录不存在。");
    if (job.status === "ready") return job;
    if (action === "cancel") {
      job.cancelRequested = true; this.save(job);
      // Reconcile the real job even after a restart; do not label an interrupt request as canceled.
      if (!this.active.has(id)) this.launchEnhancement(job);
      return this.get(id);
    }
    if (this.active.has(id) || this.preparing.has(id)) return job;
    if (this.list(job.runId).some(item => item.id !== id && item.status === "running") || this.unsaved.size)
      throw new MediaInputError("此成片仍有其他处理，请等待完成。");
    this.preparing.add(id);
    try {
      if (await mediaSha256(await resolveLocalMedia(job.enhancement.sourceUrl, this.storage)) !== job.enhancement.sourceSha256)
        throw new MediaInputError("原始成片已改变，不能继续旧增强任务。");
      if (action === "retry" && !job.cancelRequested) {
        const chunk = job.enhancement.chunks.find(item => item.phase !== "ready");
        if (chunk?.jobId) {
          const actual = await this.jobs.read(chunk.jobId);
          if (actual.status === "failed" || actual.status === "canceled") {
            chunk.attempts = [...(chunk.attempts || []), { requestId: chunk.requestId, jobId: chunk.jobId, status: actual.status }];
            chunk.requestId = `film-x2-${randomUUID()}`; chunk.phase = "pending";
            delete chunk.jobId; delete chunk.output;
          }
        }
      } else if (action === "retry" && job.status === "canceled") {
        job.cancelRequested = false;
        const chunk = job.enhancement.chunks.find(item => item.phase !== "ready");
        if (chunk?.jobId) {
          const actual = await this.jobs.read(chunk.jobId);
          if (actual.status !== "failed" && actual.status !== "canceled") throw new MediaInputError("原任务尚未确认结束，请先继续核对取消。");
          chunk.attempts = [...(chunk.attempts || []), { requestId: chunk.requestId, jobId: chunk.jobId, status: actual.status }];
          chunk.requestId = `film-x2-${randomUUID()}`; chunk.phase = "pending"; delete chunk.jobId; delete chunk.output;
        }
      }
      job.status = "running"; delete job.error; this.save(job); this.launchEnhancement(job); return job;
    } finally { this.preparing.delete(id); }
  }
  private launchEnhancement(job: DirectorMediaJob) {
    if (this.active.has(job.id)) return;
    job.status = "running"; this.save(job);
    const task = this.processEnhancement(job.id).finally(() => this.active.delete(job.id));
    this.active.set(job.id, task);
  }
  private async processEnhancement(id: string): Promise<void> {
    let job = this.get(id);
    let canceled = false;
    try {
      const jobs = this.jobs; const state = job.enhancement;
      if (!jobs || !state) throw new Error("Enhancement state missing");
      const source = await resolveLocalMedia(state.sourceUrl, this.storage);
      if (await mediaSha256(source) !== state.sourceSha256) throw new FilmEnhancementError("原始成片已改变，不能继续旧增强任务。");
      const persist = () => { job.cancelRequested = this.get(id).cancelRequested; this.save(job); };
      for (const chunk of state.chunks) {
        if (this.closing) return;
        if (chunk.phase === "ready") continue;
        if (chunk.phase === "pending") {
          if (this.get(id).cancelRequested) { canceled = true; throw new Error("Canceled before submission"); }
          chunk.inputUrl = await extractFilmChunk(source, this.storage.assets, id, chunk);
          if (this.get(id).cancelRequested) { canceled = true; throw new Error("Canceled before submission"); }
          chunk.phase = "submitting"; persist();
          try {
            const result = await jobs.submit({ requestId: chunk.requestId, mode: "upscale", prompt: "成片完成后提升画质（2倍）",
              referenceVideoUrls: [chunk.inputUrl] });
            chunk.jobId = result.id; chunk.phase = "waiting"; persist();
          } catch (error) {
            if (error instanceof GenerationNotSubmitted) { chunk.phase = "pending"; persist(); throw new FilmEnhancementError(error.message); }
            throw error;
          }
        }
        if (chunk.phase === "submitting") {
          const recovered = jobs.recover(chunk.requestId);
          if (!recovered) throw new FilmEnhancementError("尚未找到原分段任务，提交结果待核对；为避免重复生成，本次不会自动重提。");
          chunk.jobId = recovered.id; chunk.phase = "waiting"; persist();
        }
        if (!chunk.jobId) throw new Error("Chunk job ID missing");
        for (;;) {
          if (this.closing) return;
          let actual = await jobs.read(chunk.jobId);
          if (this.get(id).cancelRequested && (actual.status === "queued" || actual.status === "running")) actual = await jobs.cancel(chunk.jobId);
          if (actual.status === "succeeded") {
            const videos = actual.outputs?.filter(item => item.kind === "video");
            if (videos?.length !== 1 || !await jobs.exists(videos[0])) throw new Error("Enhanced output missing");
            chunk.output = videos[0]; chunk.phase = "ready"; persist(); break;
          }
          if (actual.status === "failed" || actual.status === "canceled") {
            canceled = !!this.get(id).cancelRequested && actual.status === "canceled";
            throw new FilmEnhancementError(actual.status === "canceled" ? "分段增强已取消，原始成片保留。" : "分段增强失败；已完成部分保留，可重试失败分段。");
          }
          await new Promise<void>(resolve => setTimeout(resolve, 1000));
        }
      }
      if (this.get(id).cancelRequested) { canceled = true; throw new Error("Canceled before final mux"); }
      job.output = await joinEnhancedFilm(state, source, this.storage.assets, id, url => resolveLocalMedia(url, this.storage), () => !!this.get(id).cancelRequested);
      job.status = "ready"; delete job.error;
    } catch (error) {
      console.error("Final film enhancement incomplete", error);
      job.cancelRequested = this.get(id).cancelRequested;
      job.status = canceled ? "canceled" : "failed";
      job.error = canceled ? "成片增强已取消，原始成片与已完成分段保留。" : error instanceof FilmEnhancementError ? error.message :
        "成片增强未完成；已完成分段保留。继续会核对原任务，不会重复提交；仍无法继续时请查看任务列表。";
    }
    try { this.save(job); }
    catch (error) { this.unsaved.set(id, structuredClone(job)); console.error("Enhancement result retained for storage recovery", error); }
  }
  projectBusy(projectId: string): boolean {
    const runIds = new Set(this.director.list(projectId).map(run => run.id));
    return this.list().some(job => runIds.has(job.runId) && (this.active.has(job.id) || this.preparing.has(job.id) || this.unsaved.has(job.id)));
  }
  async close(): Promise<void> { this.closing = true; await Promise.all(this.active.values()); }
  review(id: string, approved: boolean): DirectorMediaJob {
    const job = this.get(id);
    if (job.kind !== "audio" || job.status !== "ready") throw new MediaInputError("声音方案尚未完成。");
    job.reviewed = approved; this.save(job); return job;
  }
}

const output = z.object({ filename: z.string(), subfolder: z.string(), type: z.string(), url: z.string(), kind: z.enum(["image", "video", "audio"]).optional(),
  duration: z.number().optional(), width: z.number().optional(), height: z.number().optional(), fps: z.number().optional(), frameCount: z.number().optional() });
const mediaJob = z.object({ id: z.string(), runId: z.string(), createdAt: z.number(), kind: z.enum(["audio", "export", "enhance"]),
  finishedAt: z.number().optional(),
  reviewed: z.boolean().optional(),
  status: z.enum(["running", "ready", "failed", "canceled"]), error: z.string().optional(), output: output.optional(),
  cancelRequested: z.boolean().optional(), enhancement: filmEnhancementSchema.optional(),
  tracks: z.array(z.object({ id: z.string(), kind: z.enum(["dialogue", "sfx", "ambience", "music"]), shot: z.number(), start: z.number(),
    duration: z.number(), gain: z.number(), url: z.string(), text: z.string().optional(), speaker: z.string().optional(), voice: z.string().optional() })).optional() });

export function registerDirectorMedia(app: FastifyInstance, db: DatabaseSync, director: Director, storage: MediaStorage, jobs?: DirectorJobs): DirectorMedia {
  const media = new DirectorMedia(db, director, storage, jobs);
  app.post<{ Params: { id: string } }>("/api/director/media/:id/enhance", async (request, reply) => {
    try { return await media.enhance(request.params.id); }
    catch (error) { app.log.warn({ err: error }, "enhancement preparation failed"); return reply.code(409).send({ error: error instanceof MediaInputError || error instanceof FilmEnhancementError ? error.message : "无法准备成片增强，请检查本机原始成片。" }); }
  });
  app.post("/api/enhance", async (request, reply) => {
    const parsed = z.object({ sourceUrl: localUrl, sourceId: z.string().optional() }).safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "请提供本机视频地址。" });
    try { return await media.enhanceSource(parsed.data.sourceUrl, parsed.data.sourceId); }
    catch (error) { app.log.warn({ err: error }, "canvas enhancement preparation failed"); return reply.code(409).send({ error: error instanceof MediaInputError || error instanceof FilmEnhancementError ? error.message : "无法准备视频高清化，请检查本机原始视频。" }); }
  });
  app.get<{ Params: { id: string } }>("/api/director/media/:id", (request, reply) => {
    try { return media.get(request.params.id); }
    catch (error) { return reply.code(404).send({ error: error instanceof Error ? error.message : "记录不存在。" }); }
  });
  app.post<{ Params: { id: string; action: string } }>("/api/director/media/:id/enhancement/:action", async (request, reply) => {
    const action = z.enum(["resume", "retry", "cancel"]).safeParse(request.params.action);
    if (!action.success) return reply.code(400).send({ error: "请选择继续、重试或取消。" });
    try { return await media.enhancementAction(request.params.id, action.data); }
    catch (error) { app.log.warn({ err: error }, "enhancement action failed"); return reply.code(409).send({ error: error instanceof MediaInputError || error instanceof FilmEnhancementError ? error.message : "操作未完成，原始成片保留；请检查任务状态后继续。" }); }
  });
  app.post("/api/director/sfx", async (request, reply) => {
    const parsed = z.object({ preset: z.enum(["ding", "tap", "whoosh"]) }).safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "请选择提示铃、轻敲或转场气流。" });
    const name = `sfx-${randomUUID()}.wav`; const temporary = path.join(storage.assets, `${name}.partial`);
    try {
      const preset = parsed.data.preset;
      const source = preset === "whoosh" ? "anoisesrc=color=pink:duration=0.65:sample_rate=48000" : `sine=frequency=${preset === "ding" ? 1320 : 180}:sample_rate=48000:duration=${preset === "ding" ? .6 : .12}`;
      const filter = preset === "whoosh" ? "highpass=f=700,lowpass=f=5000,afade=t=in:d=0.2,afade=t=out:st=0.2:d=0.45,volume=0.25" : `afade=t=out:st=0:d=${preset === "ding" ? .6 : .12},volume=0.7`;
      await runMediaTool("ffmpeg", ["-v", "error", "-nostdin", "-n", "-f", "lavfi", "-i", source, "-af", filter, "-f", "wav", temporary], 30_000);
      await audioDuration(temporary); await rename(temporary, path.join(storage.assets, name));
      return { url: `/api/assets/${name}`, kind: "audio", preset };
    } catch (error) { app.log.warn({ err: error }, "local sfx synthesis failed"); return reply.code(503).send({ error: "本地合成音效失败，可上传音效素材。" }); }
    finally { await rm(temporary, { force: true }); }
  });
  app.get("/api/director/voices", async (_request, reply) => {
    try { return { voices: await listLocalVoices(storage.assets), indexTts: await indexTtsStatus() }; }
    catch (error) { app.log.warn({ err: error }, "local voices unavailable"); return reply.code(503).send({ error: "本地音色暂不可用，可上传配音素材。" }); }
  });
  app.get<{ Querystring: { runId?: string } }>("/api/director/media", request => ({ jobs: media.list(request.query.runId) }));
  app.post<{ Params: { id: string } }>("/api/director/media/:id/review", (request, reply) => {
    const parsed = z.object({ approved: z.boolean() }).safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "声音确认参数无效。" });
    try { return media.review(request.params.id, parsed.data.approved); }
    catch (error) { return reply.code(409).send({ error: error instanceof Error ? error.message : "声音确认失败。" }); }
  });
  app.post<{ Params: { id: string } }>("/api/director/runs/:id/audio", (request, reply) => {
    const parsed = z.object({ cues: directorConfig.shape.cues.unwrap().optional(), voices: z.record(z.string(), z.string()).optional(), scriptDialogue: z.boolean().default(true) }).safeParse(request.body || {});
    if (!parsed.success) return reply.code(400).send({ error: "声音时间轴参数无效。" });
    try { return media.prepare(request.params.id, parsed.data.cues, parsed.data.voices, parsed.data.scriptDialogue); }
    catch (error) { return reply.code(409).send({ error: error instanceof Error ? error.message : "声音准备失败。" }); }
  });
  app.post<{ Params: { id: string } }>("/api/director/runs/:id/export", (request, reply) => {
    const parsed = z.object({ audioId: z.string() }).safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "请选择声音方案。" });
    try { return media.export(request.params.id, parsed.data.audioId); }
    catch (error) { return reply.code(409).send({ error: error instanceof Error ? error.message : "导出失败。" }); }
  });
  app.post<{ Params: { id: string } }>("/api/director/runs/:id/export-native", (request, reply) => {
    try { return media.exportNative(request.params.id); }
    catch (error) { return reply.code(409).send({ error: error instanceof Error ? error.message : "导出失败。" }); }
  });
  app.addHook("onClose", async () => { await media.close(); });
  return media;
}
