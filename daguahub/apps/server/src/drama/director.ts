import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { FastifyInstance } from "fastify";
import type { DirectorConfig, DirectorRun, DirectorStep, GenerateImageRequest, JobSnapshot, JobOutput } from "@daguahub/core";
import { directorStylePresets, directorImagePlan, directorImageRevision, directorBlockingForShot, compileDirectorVideoPrompt, inspectDirectorShot, assertDirectorReferenceOrdinals, type ReferenceTarget } from "@daguahub/core";
import { z } from "zod";
import { storyboardDocument } from "./storyboardProjects.js";
import { inputHash, GenerationNotSubmitted } from "../generationIntents.js";
import { attributeRun, ensureJobAttribution } from "../jobAttribution.js";

import { directorConfig, localDirectorUrl as localUrl } from "../directorSchema.js";
export { directorConfig } from "../directorSchema.js";

const projectRow = z.object({ id: z.string(), version: z.number(), document_json: z.string() });
function imageInputHash(request: GenerateImageRequest): string {
  const content = { ...request }; delete content.requestId; delete content.outputName;
  // Compare the actual persisted/HTTP payload: absent optional values must not differ from undefined.
  const persisted: unknown = JSON.parse(JSON.stringify(content));
  return inputHash(persisted);
}
// Persisted runtime is generated only by this module, never accepted from a browser.
const storedRun = z.object({ id: z.string(), projectId: z.string(), projectVersion: z.number(), title: z.string(),
  createdAt: z.number(), updatedAt: z.number(), finishedAt: z.number().optional(), status: z.enum(["running", "paused", "blocked", "canceling", "canceled", "ready"]),
  cancelRequested: z.boolean().optional(),
  purpose: z.enum(["references", "images", "film"]).optional(),
  imagePromptRevision: z.number().int().optional(),
  error: z.string().optional(), config: directorConfig, shots: z.array(z.object({ index: z.number(), duration: z.number(),
    action: z.string().optional(), summary: z.string().optional(), promptImage: z.string().optional(), promptVideo: z.string().optional(), dialogue: z.string().optional(),
    continuity: z.string().optional(), characters: z.array(z.string()).optional(), sceneId: z.string().optional(), useSceneReference: z.boolean().optional(), staging: z.string().max(4000).optional(), promptNeedsSync: z.boolean().optional(), refs: z.array(z.string()).optional() })),
  reviewed: z.array(z.number()), steps: z.array(z.object({ id: z.string(), shot: z.number(), kind: z.enum(["image", "video", "music"]),
    status: z.enum(["pending", "submitting", "waiting", "succeeded"]), hash: z.string().optional(), jobId: z.string().optional(),
    reference: z.object({ kind: z.enum(["cast", "scene"]), id: z.string(), name: z.string(), description: z.string() }).optional(),
    attempts: z.array(z.object({ stepId: z.string(), jobId: z.string(), status: z.string(), error: z.string().optional(),
      request: z.object({ prompt: z.string() }).passthrough().optional() })).optional(),
    request: z.object({ prompt: z.string() }).passthrough().optional(), output: z.object({ filename: z.string(), subfolder: z.string(),
      type: z.string(), url: z.string(), kind: z.enum(["image", "video", "audio"]).optional(), duration: z.number().optional(),
      width: z.number().optional(), height: z.number().optional(), fps: z.number().optional(), frameCount: z.number().optional() }).optional(),
  })),
});
export interface DirectorJobs {
  submit: (request: GenerateImageRequest) => Promise<JobSnapshot>;
  read: (id: string) => Promise<JobSnapshot>;
  recover: (requestId: string) => JobSnapshot | undefined;
  cancel: (id: string) => Promise<JobSnapshot>;
  exists: (output: JobOutput) => Promise<boolean>;
  busy: () => boolean;
  context?: (output: JobOutput) => Promise<string>;
  lastFrame?: (output: JobOutput) => Promise<string>;
}

export class Director {
  private active = new Map<string, Promise<void>>();
  private closing = false;
  private fault = "";
  constructor(private db: DatabaseSync, private jobs: DirectorJobs, private pollMs = 1000) {
    db.exec("CREATE TABLE IF NOT EXISTS director_runs (id TEXT PRIMARY KEY, project_id TEXT NOT NULL, state TEXT NOT NULL, updated_at INTEGER NOT NULL)");
    // 任务日志只保留最近 200 条已完成记录；这里单独固化 job → 产物归属，旧项目删除时仍能找回自己的生成文件。
    ensureJobAttribution(db);
    // A process restart pauses automatic submission. Resume reconciles the same durable request/job.
    for (const run of this.list()) if (run.status === "running" || run.status === "canceling") {
      run.status = run.cancelRequested ? "blocked" : "paused";
      run.error = run.cancelRequested ? "工作台重启，取消尚待确认；点继续只核对取消，不会继续生成。" : "工作台已重启；继续时先核对原任务，不重复提交。"; this.save(run);
    }
    // 回填历史归属：升级前的制作版本没有归属记录，补齐后旧项目删除时才找得到自己的产物。
    for (const run of this.list()) this.attribute(run);
  }
  list(projectId?: string): DirectorRun[] {
    return this.db.prepare("SELECT state FROM director_runs ORDER BY updated_at DESC").all().map(raw => {
      const row = z.object({ state: z.string() }).parse(raw); return storedRun.parse(JSON.parse(row.state));
    }).filter(run => !projectId || run.projectId === projectId);
  }
  get(id: string): DirectorRun {
    const row = this.db.prepare("SELECT state FROM director_runs WHERE id = ?").get(id);
    if (!row) throw new Error("执行记录不存在。");
    return storedRun.parse(JSON.parse(z.object({ state: z.string() }).parse(row).state));
  }
  private save(run: DirectorRun): void {
    run.updatedAt = Date.now();
    this.db.prepare("INSERT INTO director_runs VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET state=excluded.state, updated_at=excluded.updated_at")
      .run(run.id, run.projectId, JSON.stringify(run), run.updatedAt);
    this.attribute(run);
  }
  /** 记住每个任务产出属于哪个项目与版本，任务日志按保留策略裁剪后仍可据此清理项目文件。 */
  private attribute(run: DirectorRun): void {
    attributeRun(this.db, run.projectId, run.steps, run.updatedAt);
  }
  create(projectId: string, version: number, selected: number[], config: DirectorConfig, purpose: "references" | "images" | "film" = "film", sourceRunId?: string,
    options: { referenceTargets?: ReferenceTarget[]; sourceRunIds?: string[] } = {}): DirectorRun {
    if (this.fault) throw new Error(this.fault);
    if (this.list().some(run => ["running", "paused", "blocked", "canceling"].includes(run.status)))
      throw new Error("已有未结束的制作记录，请先继续或取消它，避免重复生成。");
    const row = projectRow.parse(this.db.prepare("SELECT * FROM storyboard_projects WHERE id = ?").get(projectId));
    if (version !== row.version) throw new Error("项目已更新，请重新加载后再开始。");
    const board = storyboardDocument.parse(JSON.parse(row.document_json));
    const shots = board.shots.filter(shot => selected.includes(shot.index));
    if (!shots.length || shots.length !== new Set(selected).size) throw new Error("请选择存在的镜头。");
    if (purpose !== "references" && shots.some(shot => shot.duration < 1 || shot.duration > 15 || !(shot.promptImage || shot.action)?.trim() || !(shot.promptVideo || shot.action)?.trim()))
      throw new Error("每镜须有画面和运动描述，时长须为 1–15 秒；请先编辑分镜。");
    if (purpose !== "references" && shots.some(shot => !shot.promptImage?.trim() && shot.action?.startsWith("自动切镜结果")))
      throw new Error("自动切镜尚未形成画面脚本，请先 AI 拉片或编辑镜头描述，再开始生成。");
    if (purpose === "film") for (const shot of shots) {
      const errors = inspectDirectorShot(shot).filter(issue => issue.level === "error");
      if (errors.length) throw new Error(`镜 ${shot.index}：${errors.map(issue => issue.message).join(" ")}`);
    }
    const parsedConfig = directorConfig.parse(config);
    if (purpose !== "references") for (const shot of shots) {
      const plan = directorImagePlan(parsedConfig, shot);
      if (plan.error) throw new Error(plan.error);
    }
    if (purpose === "images") for (const shot of shots) {
      if (shot.characters === undefined || parsedConfig.scenes.length && !shot.sceneId) throw new Error(`镜 ${shot.index} 尚未分配角色与场景，请先完成第 2 步。`);
      if (parsedConfig.cast.some(item => shot.characters?.includes(item.id) && item.id !== "narrator" && item.name !== "旁白" && !item.images.length) ||
        shot.useSceneReference !== false && parsedConfig.scenes.some(item => item.id === shot.sceneId && !item.images.length)) throw new Error(`镜 ${shot.index} 缺少角色或场景参考图，请先使用参考图。`);
    }
    const run: DirectorRun = { id: randomUUID(), projectId, projectVersion: version, title: board.title || "分镜制作",
      createdAt: Date.now(), updatedAt: Date.now(), status: "paused", config: parsedConfig, shots, reviewed: [], purpose, imagePromptRevision: directorImageRevision,
      steps: purpose === "references" ? [] : shots.flatMap(shot => (purpose === "images" ? ["image"] : ["image", "video"]).map(kind => ({ id: randomUUID(), shot: shot.index,
        kind: kind === "image" ? "image" as const : "video" as const, status: "pending" as const }))) };
    if (purpose === "references") {
      const entities = [...parsedConfig.cast.filter(item => item.id !== "narrator" && item.name !== "旁白").map(item => ({ ...item, kind: "cast" as const })),
        ...parsedConfig.scenes.map(item => ({ ...item, kind: "scene" as const }))];
      if (options.referenceTargets?.some(target => !entities.some(item => item.id === target.id && item.kind === target.kind))) throw new Error("要重新生成的角色/场景不存在，或是只配音的旁白。");
      const targets = entities.filter(item => options.referenceTargets ? options.referenceTargets.some(target => target.id === item.id && target.kind === item.kind) : !item.images.length);
      if (!targets.length) throw new Error("角色与场景已有参考图，可直接生成分镜画面。");
      if (targets.some(item => !item.description.trim())) throw new Error("请先填写角色和场景描述，或使用一键整理。");
      run.steps = targets.map(item => ({ id: randomUUID(), shot: 0, kind: "image", status: "pending", reference: { kind: item.kind, id: item.id, name: item.name, description: item.description } }));
    }
    if (purpose === "film" && parsedConfig.musicPrompt.trim()) run.steps.push({ id: randomUUID(), shot: 0, kind: "music", status: "pending" });
    // Build every image input now to catch invalid reference capacity before any GPU work.
    for (const step of run.steps.filter(item => item.kind === "image")) this.request(run, step);
    if (purpose === "film") for (const [i, shot] of run.shots.entries()) {
      const imageStep = run.steps.find(step => step.shot === shot.index && step.kind === "image");
      if (!imageStep) throw new Error("分镜图片步骤缺失。");
      const refs = this.request(run, imageStep).referenceImageUrls ?? [];
      const continues = parsedConfig.continuity !== "none" && i > 0 && !!shot.continuity && shot.continuity === run.shots[i - 1].continuity;
      // Maximum planned slots; exact deduplicated ordinals are checked again on the real video request.
      assertDirectorReferenceOrdinals(shot.promptVideo || shot.action || "", 1 + refs.length + (continues ? 1 : 0), continues && parsedConfig.continuity === "motion" ? 1 : 0);
    }
    if (options.referenceTargets && purpose !== "references") throw new Error("参考图重生仅适用于角色与场景步骤。");
    const sourceIds = options.sourceRunIds ?? (sourceRunId ? [sourceRunId] : []);
    if (sourceIds.length) {
      const sources = sourceIds.map(id => this.get(id)).sort((a, b) => b.createdAt - a.createdAt);
      if (purpose !== "film" || sources.some(source => source.purpose !== "images" || source.projectId !== projectId || source.status !== "ready")) throw new Error("请选择本项目已完成的分镜图版本。");
      if (sources.some(source => source.imagePromptRevision !== directorImageRevision)) throw new Error("分镜制作方式已更新，请重新生成并确认画面；历史成果仍可查看。");
      for (const step of run.steps.filter(item => item.kind === "image")) {
        const source = sources.find(item => item.shots.some(shot => shot.index === step.shot));
        if (!source) throw new Error(`镜 ${step.shot} 缺少分镜图版本。`);
        const original = source.steps.find(item => item.shot === step.shot && item.kind === "image");
        if (!original?.output || original.status !== "succeeded" || !source.reviewed.includes(step.shot)) throw new Error(`请先确认镜 ${step.shot} 的人物、脚本与画面。`);
        const expected = this.request(run, step), previous = original.request;
        if (!previous || imageInputHash(expected) !== imageInputHash(previous)) throw new Error(`镜 ${step.shot} 的脚本或参考已修改，请重新生成分镜图再制作视频。`);
        step.status = "succeeded"; step.output = original.output; step.jobId = original.jobId; step.request = expected;
      }
    }
    this.save(run); return run;
  }
  private request(run: DirectorRun, step: DirectorStep): GenerateImageRequest {
    const c = run.config;
    const nativeAudio = c.audioMode === "native";
    const style = c.style.trim() || directorStylePresets[0].prompt;
    if (step.reference) return { requestId: step.id, outputName: `${run.title}-${step.reference.kind === "cast" ? "角色" : "场景"}-${step.reference.name}`, productionMode: "storyboard",
      mode: "t2i", workflowId: c.imageWorkflow, width: c.imageWorkflow === "minimax-image-text" ? 1024 : c.width, height: c.imageWorkflow === "minimax-image-text" ? 1024 : c.height, seed: (c.seed + Number.parseInt(step.id.slice(0, 8), 16)) % 2147483647,
      prompt: `全片唯一画风（优先于其他风格描述）：${style}\n${step.reference.description}\n${step.reference.kind === "cast" ? "Single character identity reference, clear face and full outfit, neutral pose, plain background. Preserve the specified ethnicity, hair and clothing. One image, no contact sheet, no labels." : "Establishing scene reference, clear spatial layout and lighting, no people, no animals. One image, no labels."}\n无文字、字幕、水印、标签。` };
    if (step.kind === "music") return { requestId: step.id, mode: "t2m", modelId: "yue2-int8", prompt: c.musicPrompt,
      musicStyle: `Instrumental only, no vocals, no speech. ${c.musicPrompt}`, lyrics: "[Instrumental]", cot: "off",
      maxDuration: Math.max(8, Math.ceil(run.shots.reduce((sum, shot) => sum + shot.duration, 0))), seed: c.seed };
    const shot = run.shots.find(item => item.index === step.shot);
    if (!shot) throw new Error("镜头不存在。");
    const cast = (shot.characters !== undefined ? c.cast.filter(item => shot.characters?.includes(item.id)) : c.cast)
      .filter(item => item.id !== "narrator" && item.name !== "旁白");
    const blocking = directorBlockingForShot(shot, cast);
    if (shot.characters?.some(id => !c.cast.some(item => item.id === id))) throw new Error(`镜 ${shot.index} 引用了不存在的角色。`);
    if (shot.sceneId && !c.scenes?.some(item => item.id === shot.sceneId)) throw new Error(`镜 ${shot.index} 的场景不存在，请重新整理角色与场景。`);
    const scene = c.scenes?.find(item => item.id === shot.sceneId);
    const plan = directorImagePlan(c, shot);
    const refs = plan.references.map(item => item.url);
    if (refs.some(url => !localUrl.safeParse(url).success)) throw new Error("参考图须从本机资产选择，不能直接使用原片截图作为生成成果。");
    const common = { requestId: step.id, outputName: `${run.title}-镜${String(shot.index).padStart(2, "0")}-${step.kind === "image" ? "分镜图" : "视频"}`, productionMode: "storyboard" as const, width: c.width, height: c.height, seed: c.seed + shot.index };
    if (step.kind === "image") {
      if (plan.error) throw new Error(plan.error);
      return { ...common, mode: refs.length ? "i2i" : "t2i", modelId: plan.modelId,
        workflowId: plan.workflowId, referenceImageUrls: refs, prompt: plan.prompt };
    }
    const image = run.steps.find(item => item.shot === shot.index && item.kind === "image");
    if (image?.status !== "succeeded" || !image.output || image.output.kind !== "image") throw new Error("上游分镜图片尚未成功。");
    const previous = run.shots[run.shots.indexOf(shot) - 1];
    const previousImage = previous ? run.steps.find(item => item.shot === previous.index && item.kind === "image")?.output : undefined;
    const previousVideo = previous ? run.steps.find(item => item.shot === previous.index && item.kind === "video")?.output : undefined;
    const continuing = c.continuity !== "none" && previous && !!shot.continuity && shot.continuity === previous.continuity;
    // Hard frame chain: previous shot's last frame is this shot's first frame,
    // current confirmed storyboard is this shot's last frame. No montage/camera reset.
    const frameChain = continuing && c.continuity === "motion" && !!previousVideo && !nativeAudio;
    if (frameChain) {
      const framePrompt = [
        "The shot begins exactly from the provided first frame and ends exactly at the provided last frame.",
        "Continue one physical action continuously from the first frame to the last frame; no cut, no montage, no camera reset, no new pose at the boundary.",
        "Preserve identity, clothing, background layout, lighting, hand contact and prop positions.",
        scene?.description ? `Scene: ${scene.description}` : "",
        cast.length ? `Characters: ${cast.map(item => `${item.name}: ${item.description}`).join("; ")}` : "",
        blocking ? `Blocking: ${blocking}` : "",
        `Action: ${shot.promptVideo || shot.action || ""}`,
        shot.staging?.trim() ? `Spatial anchors: ${shot.staging.trim()}` : "",
        `Style: ${style}`,
        "No subtitles, no on-screen text, no captions, no watermark.",
      ].filter(Boolean).join("\n");
      return { ...common, mode: "i2v", workflowId: c.videoWorkflow, modelId: "h3-t2v",
        firstFrameFromVideoUrl: previousVideo.url, lastFrameUrl: image.output.url,
        ...(c.h3Profile ? { h3Profile: c.h3Profile } : {}),
        ...(c.h3Checkpoint?.trim() ? { h3Unet: c.h3Checkpoint.trim() } : {}),
        prompt: framePrompt, negativePrompt: "subtitles, captions, on-screen text, watermark, cut, montage, camera reset, duplicated limbs",
        duration: shot.duration, fps: c.fps, generateAudio: false };
    }
    const images = [...new Set([image.output.url, ...refs, ...(continuing && previousImage ? [previousImage.url] : [])])];
    if (images.length > 9) throw new Error("视频图片参考超过 9 张，请精简参考。");
    const referenceVideos = continuing && c.continuity === "motion" && previousVideo ? [previousVideo.url] : [];
    const refMode = images.length > 1 || referenceVideos.length > 0;
    const prompt = compileDirectorVideoPrompt({ visual: [blocking ? `Blocking (authoritative): ${blocking}` : "", shot.promptVideo || shot.action || "", shot.staging?.trim() ? `Spatial anchors and current state: ${shot.staging.trim()}` : ""].filter(Boolean).join("\n"), style,
      identities: cast.map(item => `${item.name}: ${item.description}`).join("\n"), scene: scene?.description || "",
      references: images.map(url => {
        if (url === image.output?.url) return { kind: "frame", description: "Current confirmed storyboard frame." };
        const names = cast.filter(member => member.images.includes(url)).map(member => `${member.name}: ${member.description}`);
        if (names.length) return { kind: "identity", description: names.join("; "), entities: cast.filter(member => member.images.includes(url)).map(member => ({ key: member.id, description: `${member.name}: ${member.description}` })) };
        if (scene?.images.includes(url) || c.sceneImages.includes(url)) return { kind: "scene", entities: [{ key: scene?.id || "global-scene", description: scene?.description || "Scene layout and light reference." }], description: scene?.description || "Scene layout and light reference." };
        return { kind: shot.refs?.includes(url) ? "action" : "continuity", description: "Preserve the indicated staging while using the selected character identities." };
      }), videoCount: referenceVideos.length,
      ...(nativeAudio ? { audio: { ...(shot.dialogue?.trim() ? { dialogue: shot.dialogue.trim() } : {}), ...(c.musicPrompt.trim() ? { music: c.musicPrompt.trim() } : {}) } } : {}) });
    return { ...common, mode: refMode ? "ref2v" : "i2v", workflowId: refMode ? (c.videoWorkflow === "h3-pika" ? "h3-pika-ref" : "h3-reference") : c.videoWorkflow,
      modelId: refMode ? "h3-ref2v" : "h3-t2v", referenceImageUrls: images, referenceVideoUrls: referenceVideos,
      ...(c.h3Profile ? { h3Profile: c.h3Profile } : {}),
      ...(c.h3Checkpoint?.trim() ? { h3Unet: c.h3Checkpoint.trim() } : {}),
      prompt,
      duration: shot.duration, fps: c.fps, generateAudio: nativeAudio, ...(nativeAudio ? { nativeAudio: true } : {}) };
  }
  async resume(id: string): Promise<DirectorRun> {
    if (this.fault) throw new Error(this.fault);
    let run = this.get(id);
    if (run.status === "canceled" || run.status === "ready") throw new Error("该次制作已结束。修改后请新建制作版本。");
    const active = this.active.get(id);
    if (active) {
      if (run.status === "running" || run.status === "canceling") return run;
      await active; run = this.get(id);
      if (this.active.has(id)) return run;
      if (run.status === "ready" || run.status === "canceled") return run;
    }
    if (this.list().some(item => item.id !== id && item.status === "running")) throw new Error("另一制作正在执行。");
    run.status = run.cancelRequested ? "canceling" : "running"; delete run.finishedAt; delete run.error; this.save(run);
    const task = (run.cancelRequested ? this.confirmCancel(id) : this.execute(id)).catch(error => {
      this.fault = "制作记录无法保存，已停止自动执行。请检查存储并核对任务记录，勿重复提交。";
      console.error("Director persistence failure; automatic execution stopped", error);
    }).finally(() => { this.active.delete(id); });
    this.active.set(id, task); return run;
  }
  async pause(id: string, cancel = false): Promise<DirectorRun> {
    const run = this.get(id);
    if (run.status === "ready" || run.status === "canceled") return run;
    if (run.cancelRequested && !cancel) return run;
    run.status = cancel ? "canceling" : "paused"; run.cancelRequested = cancel || undefined; this.save(run);
    const current = run.steps.find(step => step.status === "submitting" || step.status === "waiting");
    if (cancel && !(this.active.has(id) && current?.status === "submitting" && !current.jobId)) await this.confirmCancel(id);
    return this.get(id);
  }
  private async confirmCancel(id: string): Promise<void> {
    try {
      const run = this.get(id);
      const current = run.steps.find(step => step.status === "submitting" || step.status === "waiting");
      if (current) {
        const recovered = current.jobId ? undefined : this.jobs.recover(current.id);
        const jobId = current.jobId ?? recovered?.id;
        if (!jobId) throw new Error("提交结果尚未确认，请先核对任务记录。");
        current.jobId = jobId; this.save(run);
        const job = await this.jobs.cancel(jobId);
        if (job.status === "running" || job.status === "queued") throw new Error("原任务仍在执行。");
      }
      const latest = this.get(id); latest.status = "canceled"; latest.finishedAt = Date.now(); delete latest.error; this.save(latest);
    } catch (error) {
      const run = this.get(id); run.status = "blocked"; run.error = `后续已停止，但未确认当前任务取消：${String(error)}`; this.save(run);
    }
  }
  review(id: string, shot: number, approved: boolean): DirectorRun {
    const run = this.get(id);
    if (run.purpose === "references") throw new Error("请在角色与场景页面使用参考图。");
    if (approved && run.purpose === "images" && run.imagePromptRevision !== directorImageRevision) throw new Error("分镜制作方式已更新，请重新生成并确认画面；历史成果仍可查看。");
    const step = run.steps.find(item => item.shot === shot && item.kind === (run.purpose === "images" ? "image" : "video"));
    if (step?.status !== "succeeded") throw new Error("画面尚未成功，不能批准。");
    run.reviewed = run.reviewed.filter(index => index !== shot);
    if (approved) run.reviewed.push(shot);
    this.save(run); return run;
  }
  async retry(id: string): Promise<DirectorRun> {
    let run = this.get(id);
    if (run.status !== "blocked" || run.cancelRequested || this.active.has(id)) throw new Error("仅能重试已确认失败的步骤，未确认的提交或取消不能换号重提。");
    let step = run.steps.find(item => item.status !== "succeeded");
    if (!step?.jobId) throw new Error("尚未确认原任务失败；请用继续核对原编号。");
    const originalStepId = step.id, originalJobId = step.jobId;
    const job = await this.jobs.read(step.jobId);
    if (job.status !== "failed" && job.status !== "canceled") throw new Error("原任务未确认失败或取消，不能重复生成。");
    run = this.get(id);
    step = run.steps.find(item => item.status !== "succeeded");
    if (run.status !== "blocked" || run.cancelRequested || this.active.has(id) || step?.id !== originalStepId || step.jobId !== originalJobId)
      throw new Error("制作状态已被另一窗口更新，请刷新后查看原任务，不会重复提交。");
    step.attempts = [...(step.attempts ?? []), { stepId: step.id, jobId: job.id, status: job.status, error: job.error, request: step.request }];
    step.id = randomUUID(); step.status = "pending"; delete step.jobId; delete step.request; delete step.output; delete step.hash;
    run.reviewed = run.reviewed.filter(index => index !== step.shot); run.status = "paused"; delete run.error;
    this.save(run); return this.resume(id);
  }
  /** Re-generate one shot's video inside a completed film version, keeping every other shot. */
  async redoShot(id: string, shot: number): Promise<DirectorRun> {
    const run = this.get(id);
    if (run.purpose && run.purpose !== "film") throw new Error("只有成片版本可以按镜头重做。");
    if (run.status !== "ready") throw new Error("请等本次成片全部完成后，再按镜头重做。");
    if (this.list().some(item => item.status === "running")) throw new Error("另一制作正在执行。");
    const target = run.steps.find(item => item.shot === shot && item.kind === "video");
    if (!target || target.status !== "succeeded" || !target.output) throw new Error("该镜视频尚未成功生成，不能重做。");
    const indices = [shot];
    if (run.config.continuity === "motion") {
      const source = run.shots.find(item => item.index === shot);
      if (source?.continuity) {
        let previous = source;
        for (const later of run.shots.filter(item => item.index > shot)) {
          if (!(later.continuity && later.continuity === previous.continuity)) break;
          indices.push(later.index); previous = later;
        }
      }
    }
    for (const index of indices) {
      const step = run.steps.find(item => item.shot === index && item.kind === "video");
      if (!step || step.status !== "succeeded") continue;
      step.attempts = [...(step.attempts ?? []), { stepId: step.id, jobId: step.jobId ?? "", status: "succeeded" as const, request: step.request }];
      step.id = randomUUID(); step.status = "pending"; delete step.jobId; delete step.request; delete step.output; delete step.hash;
      run.reviewed = run.reviewed.filter(value => value !== index);
    }
    run.status = "paused"; delete run.error;
    this.save(run);
    return this.resume(id);
  }
  private async execute(id: string): Promise<void> {
    try {
      while (!this.closing) {
        let run = this.get(id);
        if (run.status !== "running") return;
        let step = run.steps.find(item => item.status !== "succeeded");
        if (!step) { run.status = "ready"; run.finishedAt = Date.now(); this.save(run); return; }
        const stepId = step.id;
        if (!step.request) {
          const planned = this.request(run, step);
          if (planned.firstFrameFromVideoUrl) {
            const previous = run.steps.find(item => item.output?.url === planned.firstFrameFromVideoUrl);
            if (!previous?.output || !this.jobs.lastFrame) throw new Error("前镜尾帧提取不可用，未提交视频。");
            planned.firstFrameUrl = await this.jobs.lastFrame(previous.output);
            delete planned.firstFrameFromVideoUrl;
          }
          if (planned.referenceVideoUrls?.length) {
            const previous = run.steps.find(item => item.output?.url === planned.referenceVideoUrls?.[0]);
            if (!previous?.output || !this.jobs.context) throw new Error("前镜动作尾段处理不可用，未提交视频。");
            planned.referenceVideoUrls = [await this.jobs.context(previous.output)];
          }
          run = this.get(id); if (run.status !== "running") return;
          step.request = planned; step.hash = inputHash(planned);
          const latest = run.steps.find(item => item.id === stepId); if (!latest) throw new Error("步骤记录丢失。");
          latest.request = planned; latest.hash = step.hash; step = latest; this.save(run);
        }
        let job: JobSnapshot;
        if (step.jobId) job = await this.jobs.read(step.jobId);
        else if (step.status === "submitting") {
          const recovered = this.jobs.recover(step.id);
          if (!recovered) throw new Error("提交结果未确认，已阻止重复生成。请先核对任务记录，保留此制作版本。");
          job = recovered; step.jobId = job.id; step.status = "waiting"; this.save(run);
        } else {
          if (this.jobs.busy()) throw new Error("其他生成任务正在执行，请完成后继续本次制作。");
          step.status = "submitting"; this.save(run);
          const request = step.request;
          if (!request) throw new Error("步骤输入尚未保存，未提交生成。");
          job = await this.jobs.submit(request);
          // Reload to preserve pause/cancel arriving while submission was in flight.
          run = this.get(id);
          const latest = run.steps.find(item => item.id === step.id);
          if (!latest) throw new Error("步骤记录丢失。");
          latest.jobId = job.id; latest.status = "waiting"; this.save(run);
          if (run.status === "canceling") { await this.confirmCancel(id); return; }
          if (run.status !== "running") return;
        }
        if (job.status === "failed" || job.status === "canceled") throw new Error(`镜 ${step.shot} ${step.kind} 任务${job.status === "failed" ? "失败" : "已取消"}，下游未运行：${job.error || "请查看任务记录"}`);
        if (job.status === "succeeded") {
          const kind = step.kind === "music" ? "audio" : step.kind;
          const output = job.outputs.find(item => item.kind === kind);
          if (!output || !(await this.jobs.exists(output))) throw new Error("上游输出缺失或不可读取，未运行下游。");
          run = this.get(id); if (run.status !== "running") return;
          const latest = run.steps.find(item => item.id === step.id);
          if (!latest) throw new Error("步骤记录丢失。");
          latest.status = "succeeded"; latest.output = output; latest.jobId = job.id; this.save(run);
        } else {
          if (Date.now() - job.startedAt > 90 * 60_000) throw new Error("任务超过 90 分钟仍未确认完成，已暂停后续步骤；请核对 Comfy 队列后继续。");
          await new Promise(resolve => setTimeout(resolve, this.pollMs));
        }
      }
    } catch (error) {
      const run = this.get(id);
      if (error instanceof GenerationNotSubmitted) {
        const step = run.steps.find(item => item.status === "submitting" && !item.jobId);
        if (step) step.status = "pending";
      }
      if (run.status !== "canceled") { run.status = "blocked"; run.error = String(error); this.save(run); }
    }
  }
  projectBusy(projectId: string): boolean { return this.list(projectId).some(run => this.active.has(run.id)); }
  async close(): Promise<void> { this.closing = true; await Promise.all(this.active.values()); }
}

export function registerDirector(app: FastifyInstance, db: DatabaseSync, jobs: DirectorJobs): Director {
  const director = new Director(db, jobs);
  app.get<{ Querystring: { projectId?: string } }>("/api/director/runs", request => ({ runs: director.list(request.query.projectId) }));
  app.post("/api/director/runs", async (request, reply) => {
    const parsed = z.object({ projectId: z.string(), version: z.number().int(), shots: z.array(z.number().int()).min(1), config: directorConfig,
      purpose: z.enum(["references", "images", "film"]).default("film"), sourceRunId: z.string().optional(),
      sourceRunIds: z.array(z.string()).min(1).max(200).optional(), referenceTargets: z.array(z.object({ kind: z.enum(["cast", "scene"]), id: z.string() })).min(1).max(50).optional() }).safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "制作参数无效，请检查角色、参考和音轨。" });
    try { return reply.code(201).send(director.create(parsed.data.projectId, parsed.data.version, parsed.data.shots, parsed.data.config, parsed.data.purpose, parsed.data.sourceRunId, { referenceTargets: parsed.data.referenceTargets, sourceRunIds: parsed.data.sourceRunIds })); }
    catch (error) { return reply.code(409).send({ error: String(error) }); }
  });
  app.get<{ Params: { id: string } }>("/api/director/runs/:id", (request, reply) => {
    try { return director.get(request.params.id); } catch { return reply.code(404).send({ error: "制作记录不存在。" }); }
  });
  app.post<{ Params: { id: string; action: string } }>("/api/director/runs/:id/:action", async (request, reply) => {
    try {
      if (request.params.action === "resume") return director.resume(request.params.id);
      if (request.params.action === "retry") return await director.retry(request.params.id);
      if (request.params.action === "redo") {
        const data = z.object({ shot: z.number().int() }).parse(request.body);
        return await director.redoShot(request.params.id, data.shot);
      }
      if (request.params.action === "pause" || request.params.action === "cancel") return await director.pause(request.params.id, request.params.action === "cancel");
      if (request.params.action === "review") {
        const data = z.object({ shot: z.number().int(), approved: z.boolean() }).parse(request.body);
        return director.review(request.params.id, data.shot, data.approved);
      }
      return reply.code(404).send({ error: "操作不存在。" });
    } catch (error) { return reply.code(409).send({ error: String(error) }); }
  });
  app.addHook("onClose", async () => { await director.close(); });
  return director;
}
