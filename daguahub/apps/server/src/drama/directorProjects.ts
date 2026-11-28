import { createHash, randomUUID } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import type { FastifyInstance } from "fastify";
import type { DirectorRun, DirectorMediaJob, JobOutput } from "@daguahub/core";
import { z } from "zod";
import { assetKey, buildAssetReferenceIndex, urlLocation } from "../assetReferences.js";
import { attributeRun, ensureJobAttribution } from "../jobAttribution.js";
import type { JobRecord } from "../jobState.js";

const projectRow = z.object({ id: z.string(), title: z.string(), version: z.number(), document_json: z.string(), updated_at: z.number() });
const runRow = z.object({ id: z.string(), project_id: z.string(), state: z.string(), updated_at: z.number() });
const mediaRow = z.object({ id: z.string(), run_id: z.string(), state: z.string(), created_at: z.number() });
const fileRow = z.object({ source: z.enum(["generate", "upload", "library"]), relativePath: z.string(), archiveName: z.string(), bytes: z.number(), sha256: z.string() });
const archiveSchema = z.object({ id: z.string().uuid(), status: z.enum(["prepared", "deleted", "restoring", "restored", "rolled-back"]), deletedAt: z.number(),
  project: projectRow, runs: z.array(runRow), media: z.array(mediaRow), jobIds: z.array(z.string()), files: z.array(fileRow) });
type Archive = z.infer<typeof archiveSchema>;
type Source = z.infer<typeof fileRow>["source"];
interface Options {
  roots: { generate: string; upload: string; library: string; trash: string };
  runs: () => DirectorRun[]; media: () => DirectorMediaJob[]; jobs: () => JobRecord[];
  busy: (projectId: string) => boolean;
  originals: (jobs: JobRecord[]) => Promise<{ outputs: JobOutput[]; unavailable: number }>;
}
class ProjectError extends Error {}
function inside(root: string, file: string): boolean { const rel = path.relative(root, file); return !!rel && rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel); }
/** Reject traversal and junction/symlink ancestors, including missing destinations on restore. */
function safeFile(root: string, relative: string): string {
  const base = path.resolve(root), file = path.resolve(base, relative);
  if (!inside(base, file)) throw new ProjectError("素材路径越界，已停止处理。");
  const canonical = realpathSync(base);
  let parent = file;
  while (parent !== base) {
    if (existsSync(parent) && (lstatSync(parent).isSymbolicLink() || !inside(canonical, realpathSync(parent))))
      throw new ProjectError("素材包含目录链接，已停止处理。");
    parent = path.dirname(parent);
  }
  return file;
}
const sha = (file: string) => createHash("sha256").update(readFileSync(file)).digest("hex");
function location(output: JobOutput): { source: "generate" | "upload"; relativePath: string } | undefined {
  if (output.type === "output") return { source: "generate", relativePath: path.posix.join(output.subfolder.replace(/\\/g, "/"), output.filename) };
  if (output.url.startsWith("/api/assets/")) return { source: "upload", relativePath: decodeURIComponent(output.url.slice("/api/assets/".length)) };
}
/** Collect every media URL persisted anywhere inside a stored record (分镜文档 / 制作版本 / 归属表). */
function visitUrls(value: unknown, add: (source: "generate" | "upload", relativePath: string) => void): void {
  if (typeof value === "string") { const found = urlLocation(value); if (found) add(found.source, found.relativePath); return; }
  if (Array.isArray(value)) { for (const item of value) visitUrls(item, add); return; }
  if (value && typeof value === "object") for (const item of Object.values(value)) visitUrls(item, add);
}

export class DirectorProjects {
  constructor(private db: DatabaseSync, private options: Options) { ensureJobAttribution(db); }
  private root(source: Source) { return this.options.roots[source]; }
  private archives(): Archive[] {
    const root = this.options.roots.trash;
    if (!existsSync(root)) return [];
    return readdirSync(root, { withFileTypes: true }).filter(item => item.isDirectory() && z.string().uuid().safeParse(item.name).success).map(item => {
      const file = safeFile(root, `${item.name}/project.json`);
      return archiveSchema.parse(JSON.parse(readFileSync(file, "utf8")));
    });
  }
  private write(archive: Archive) {
    const root = this.options.roots.trash;
    mkdirSync(root, { recursive: true });
    const file = safeFile(root, `${archive.id}/project.json`);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(`${file}.partial`, JSON.stringify(archive), "utf8"); renameSync(`${file}.partial`, file);
  }
  hiddenJobs(): Set<string> { return new Set(this.archives().filter(item => ["prepared", "deleted", "restoring"].includes(item.status)).flatMap(item => item.jobIds)); }
  trash() { return this.archives().filter(item => ["prepared", "deleted", "restoring"].includes(item.status)).map(item => ({ id: item.id, projectId: item.project.id,
    title: item.project.title, deletedAt: item.deletedAt, files: item.files.filter(file => file.source !== "library").length,
    bytes: item.files.filter(file => file.source !== "library").reduce((sum, file) => sum + file.bytes, 0) })); }
  private state(id: string) {
    const raw = this.db.prepare("SELECT * FROM storyboard_projects WHERE id=?").get(id);
    if (!raw) throw new ProjectError("项目不存在，请刷新列表。");
    const project = projectRow.parse(raw);
    const runs = this.db.prepare("SELECT * FROM director_runs WHERE project_id=? ORDER BY id").all(id).map(raw => runRow.parse(raw));
    const ids = new Set(runs.map(row => row.id));
    const media = this.db.prepare("SELECT * FROM director_media ORDER BY id").all().map(raw => mediaRow.parse(raw)).filter(row => ids.has(row.run_id));
    return { project, runs, media };
  }
  private jobIds(runs: DirectorRun[], media: DirectorMediaJob[]): Set<string> {
    return new Set([...runs.flatMap(run => run.steps.flatMap(step => [step.jobId, ...(step.attempts ?? []).map(item => item.jobId)])),
      ...media.flatMap(job => job.enhancement?.chunks.flatMap(chunk => [chunk.jobId, ...(chunk.attempts ?? []).map(item => item.jobId)]) ?? [])].filter((id): id is string => !!id));
  }
  private plan(id: string, original: { outputs: JobOutput[]; unavailable: number }) {
    const state = this.state(id), allRuns = this.options.runs(), runs = allRuns.filter(item => item.projectId === id);
    const runIds = new Set(runs.map(run => run.id)), media = this.options.media().filter(item => runIds.has(item.runId));
    const attributed = this.db.prepare("SELECT job_id, outputs_json FROM job_attribution WHERE project_id=?").all(id)
      .map(raw => z.object({ job_id: z.string(), outputs_json: z.string() }).parse(raw));
    const jobIds = this.jobIds(runs, media);
    // 归属表里的任务可能已从任务日志中被裁掉，但它仍属于这个项目。
    for (const row of attributed) jobIds.add(row.job_id);
    const jobs = this.options.jobs().filter(job => jobIds.has(job.id));
    const unresolved = runs.some(run => run.steps.some(step => step.status === "submitting" && !step.jobId || step.status === "waiting" && !jobs.some(job => job.id === step.jobId && !!job.finishedAt)));
    const blocked = this.options.busy(id) || unresolved || runs.some(run => ["running", "canceling"].includes(run.status)) || media.some(job => job.status === "running") || jobs.some(job => !job.finishedAt);
    const ownRefs = new Set([`storyboard_projects:${id}`, ...state.runs.map(row => `director_runs:${row.id}`), ...state.media.map(row => `director_media:${row.id}`)]);
    const references = buildAssetReferenceIndex(this.db), candidates = new Map<string, { source: "generate" | "upload"; relativePath: string }>();
    const add = (source: "generate" | "upload", relativePath: string) => candidates.set(assetKey(source, relativePath), { source, relativePath });
    for (const output of [...runs.flatMap(run => run.steps.flatMap(step => step.output ? [step.output] : [])), ...jobs.flatMap(job => [...job.outputs, ...(job.sourceOutputs ?? [])]),
      ...media.flatMap(job => job.output ? [job.output] : []), ...media.flatMap(job => job.enhancement?.chunks.flatMap(chunk => chunk.output ? [chunk.output] : []) ?? []), ...original.outputs]) {
      const file = location(output); if (file) { add(file.source, file.relativePath); if (existsSync(safeFile(this.root(file.source), `${file.relativePath}.json`))) add(file.source, `${file.relativePath}.json`); }
    }
    // Only deterministic server-owned derivatives of these media jobs, never arbitrary uploaded inputs.
    for (const entry of readdirSync(this.root("upload"), { withFileTypes: true })) if (entry.isFile() && media.some(job =>
      entry.name.startsWith(`voice-${job.id}-`) || entry.name === `film-${job.id}.mp4` || entry.name === `film-${job.id}.mp4.partial` ||
      entry.name.startsWith(`film-x2-input-${job.id}-`) || entry.name.startsWith(`film-x2-${job.id}.` ) || entry.name.startsWith(`film-x2-${job.id}-`))) add("upload", entry.name);
    for (const run of runs) for (const step of run.steps) {
      const urls = step.request?.referenceVideoUrls ?? [];
      for (const url of urls) if (/^\/api\/assets\/motion-tail-[a-f0-9-]+\.mp4$/.test(url)) add("upload", url.slice("/api/assets/".length));
    }
    // 任务日志只留最近 200 条：先用持久归属表，再扫项目自身的分镜文档与制作版本，
    // 这样旧项目（任务记录已被裁剪）删除时仍能找到自己的产物，而不是留下删不掉的素材。
    for (const row of attributed) {
      try { visitUrls(JSON.parse(row.outputs_json), add); } catch { /* 归属记录损坏时交给文档与引用索引兜底 */ }
    }
    visitUrls(JSON.parse(state.project.document_json), add);
    visitUrls(JSON.parse(JSON.stringify(runs)), add);
    visitUrls(JSON.parse(JSON.stringify(media)), add);
    const files: { source: "generate" | "upload"; relativePath: string; bytes: number; stamp: string }[] = [], shared: { name: string; usedBy: string[] }[] = [];
    let missing = 0;
    for (const [key, file] of candidates) {
      const target = safeFile(this.root(file.source), file.relativePath);
      if (!existsSync(target)) { missing++; continue; }
      const info = statSync(target); if (!info.isFile()) throw new ProjectError("生成结果不是文件，已停止处理。");
      const related = file.relativePath.endsWith(".json") ? references.get(assetKey(file.source, file.relativePath.slice(0, -5))) ?? [] : [];
      const by = [...(references.get(key) ?? []), ...related].filter(ref => !ownRefs.has(ref.id));
      const reused = allRuns.filter(run => run.projectId !== id && run.steps.some(step => !!step.jobId && jobIds.has(step.jobId)));
      if (by.length || reused.length) shared.push({ name: file.relativePath, usedBy: [...by.map(ref => ref.name), ...reused.map(run => run.title)] });
      else files.push({ ...file, bytes: info.size, stamp: `${info.dev}:${info.ino}:${info.size}:${info.mtimeMs}` });
    }
    const token = createHash("sha256").update(JSON.stringify({ state, files, shared, jobIds: [...jobIds], blocked })).digest("hex");
    return { ...state, files, jobIds: [...jobIds], summary: { id, title: state.project.title, version: state.project.version, runs: runs.length, files: files.length,
      bytes: files.reduce((sum, file) => sum + file.bytes, 0), shared, missing, unavailable: original.unavailable,
      blocked, reason: blocked ? "仍有生成、取消确认或未核实的提交。请先到任务队列取消并确认结束，再删除。" : undefined, token } };
  }
  private async originals(id: string) {
    const runs = this.options.runs().filter(run => run.projectId === id), ids = new Set(runs.map(run => run.id));
    const jobs = this.jobIds(runs, this.options.media().filter(job => ids.has(job.runId)));
    const known = this.options.jobs().filter(job => jobs.has(job.id));
    const original = await this.options.originals(known.filter(job => !job.sourceOutputs));
    // 已被持久归属表认领的任务不算“无法追溯”：它们的产物仍会被清理，不必吓唬用户。
    const attributed = new Set(this.db.prepare("SELECT job_id FROM job_attribution WHERE project_id=?").all(id)
      .map(raw => z.object({ job_id: z.string() }).parse(raw).job_id));
    return { ...original, unavailable: original.unavailable + [...jobs].filter(id => !known.some(job => job.id === id) && !attributed.has(id)).length };
  }
  async preview(id: string) { const original = await this.originals(id); return this.plan(id, original).summary; }
  async remove(id: string, token: string) {
    const original = await this.originals(id);
    // No await between this reconciliation and commit: local writes cannot race the plan.
    const plan = this.plan(id, original);
    if (plan.summary.blocked) throw new ProjectError(plan.summary.reason);
    if (token !== plan.summary.token) throw new ProjectError("项目或素材已变化，请重新查看删除范围后确认。");
    const archive: Archive = { id: randomUUID(), status: "prepared", deletedAt: Date.now(), project: plan.project, runs: plan.runs, media: plan.media, jobIds: plan.jobIds, files: [] };
    const mirrors = existsSync(this.root("library")) ? readdirSync(this.root("library"), { withFileTypes: true }).filter(entry => entry.isFile()) : [];
    const seen = new Set<string>();
    const add = (source: Source, relativePath: string) => {
      const key = `${source}:${relativePath}`; if (seen.has(key)) return; seen.add(key);
      const file = safeFile(this.root(source), relativePath);
      archive.files.push({ source, relativePath, archiveName: `${archive.files.length}.bin`, bytes: statSync(file).size, sha256: sha(file) });
    };
    for (const file of plan.files) {
      add(file.source, file.relativePath);
      const originalInfo = statSync(safeFile(this.root(file.source), file.relativePath), { bigint: true });
      if (originalInfo.ino > 0n) for (const entry of mirrors) {
        const mirror = statSync(safeFile(this.root("library"), entry.name), { bigint: true });
        if (mirror.dev === originalInfo.dev && mirror.ino === originalInfo.ino) add("library", entry.name);
      }
    }
    this.write(archive);
    const moved: typeof archive.files = [];
    this.db.exec("BEGIN IMMEDIATE");
    try {
      for (const file of archive.files) {
        renameSync(safeFile(this.root(file.source), file.relativePath), safeFile(this.options.roots.trash, `${archive.id}/${file.archiveName}`)); moved.push(file);
      }
      for (const row of plan.media) this.db.prepare("DELETE FROM director_media WHERE id=?").run(row.id);
      for (const row of plan.runs) this.db.prepare("DELETE FROM director_runs WHERE id=?").run(row.id);
      this.db.prepare("DELETE FROM storyboard_projects WHERE id=?").run(id);
      // 归属只保留仍被其它项目使用的任务，避免把共用产物的线索一并抹掉。
      const survivors = new Set(this.options.runs().flatMap(run => run.steps.flatMap(step => [step.jobId, ...(step.attempts ?? []).map(item => item.jobId)]))
        .filter((jobId): jobId is string => !!jobId));
      const drop = this.db.prepare("DELETE FROM job_attribution WHERE job_id=?");
      for (const jobId of plan.jobIds) if (!survivors.has(jobId)) drop.run(jobId);
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      for (const file of moved.reverse()) renameSync(safeFile(this.options.roots.trash, `${archive.id}/${file.archiveName}`), safeFile(this.root(file.source), file.relativePath));
      archive.status = "rolled-back"; this.write(archive); throw error;
    }
    archive.status = "deleted"; this.write(archive);
    return { ok: true, archiveId: archive.id, files: plan.files.length, shared: plan.summary.shared.length };
  }
  restore(id: string) {
    const archive = this.archives().find(item => item.id === id);
    if (!archive || !["prepared", "deleted", "restoring"].includes(archive.status)) throw new ProjectError("回收站项目不存在。");
    const current = this.db.prepare("SELECT * FROM storyboard_projects WHERE id=?").get(archive.project.id);
    if (current && JSON.stringify(projectRow.parse(current)) !== JSON.stringify(archive.project)) throw new ProjectError("同编号项目已有新内容，不能覆盖恢复。");
    // A prepared journal can survive a process exit before SQLite commit; then rows already exist.
    for (const file of archive.files) {
      const from = safeFile(this.options.roots.trash, `${archive.id}/${file.archiveName}`), to = safeFile(this.root(file.source), file.relativePath);
      const existing = existsSync(from) ? from : to;
      if (!existsSync(existing) || sha(existing) !== file.sha256 || existsSync(from) && existsSync(to)) throw new ProjectError("恢复文件缺失、已变化或原位置存在同名文件，未覆盖。");
    }
    archive.status = "restoring"; this.write(archive);
    const moved: typeof archive.files = [];
    this.db.exec("BEGIN IMMEDIATE");
    try {
      for (const file of archive.files) {
        const from = safeFile(this.options.roots.trash, `${archive.id}/${file.archiveName}`), to = safeFile(this.root(file.source), file.relativePath);
        if (!existsSync(from)) continue;
        mkdirSync(path.dirname(to), { recursive: true }); renameSync(from, to); moved.push(file);
      }
      if (!current) {
        const row = archive.project;
        this.db.prepare("INSERT INTO storyboard_projects VALUES(?,?,?,?,?)").run(row.id, row.title, row.version, row.document_json, row.updated_at);
        for (const row of archive.runs) this.db.prepare("INSERT INTO director_runs VALUES(?,?,?,?)").run(row.id, row.project_id, row.state, row.updated_at);
        for (const row of archive.media) this.db.prepare("INSERT INTO director_media VALUES(?,?,?,?)").run(row.id, row.run_id, row.state, row.created_at);
      }
      // 恢复后重建归属，保证这个项目下次删除时仍能认出自己的产物。
      for (const row of archive.runs) {
        const run = JSON.parse(row.state) as { projectId?: string; steps?: { jobId?: string; output?: JobOutput }[] };
        attributeRun(this.db, run.projectId ?? archive.project.id, run.steps ?? [], row.updated_at);
      }
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      for (const file of moved.reverse()) renameSync(safeFile(this.root(file.source), file.relativePath), safeFile(this.options.roots.trash, `${archive.id}/${file.archiveName}`));
      throw error;
    }
    archive.status = "restored"; this.write(archive); return { ok: true, projectId: archive.project.id };
  }
}
export function registerDirectorProjects(app: FastifyInstance, db: DatabaseSync, options: Options): DirectorProjects {
  const manager = new DirectorProjects(db, options);
  const fail = (error: unknown) => error instanceof ProjectError ? error.message : "项目管理未完成，请检查本机存储；原始记录及恢复日志保留。";
  app.get("/api/director/project-trash", () => ({ items: manager.trash() }));
  app.get<{ Params: { id: string } }>("/api/director/projects/:id/delete-preview", async (request, reply) => {
    try { return await manager.preview(request.params.id); } catch (error) { app.log.error({ err: error }, "project preview failed"); return reply.code(409).send({ error: fail(error) }); }
  });
  app.delete<{ Params: { id: string } }>("/api/director/projects/:id", async (request, reply) => {
    const body = z.object({ token: z.string().length(64) }).safeParse(request.body);
    if (!body.success) return reply.code(400).send({ error: "请先查看删除范围。" });
    try { return await manager.remove(request.params.id, body.data.token); } catch (error) { app.log.error({ err: error }, "project deletion failed"); return reply.code(409).send({ error: fail(error) }); }
  });
  app.post<{ Params: { id: string } }>("/api/director/project-trash/:id/restore", (request, reply) => {
    try { return manager.restore(request.params.id); } catch (error) { app.log.error({ err: error }, "project restore failed"); return reply.code(409).send({ error: fail(error) }); }
  });
  return manager;
}
