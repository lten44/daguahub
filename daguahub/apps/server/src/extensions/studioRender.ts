import type { FastifyInstance } from "fastify";
import type { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { hubHostHeader } from "../runtimeIdentity.js";

/**
 * 分镜逐镜生成：把分镜板每一行的「视频提示词 / 画面」送到本机 ComfyUI（经由既有 /api/generate 通道），
 * 并把任务 id、状态与产出回写到镜头行。
 *
 * 走 /api/generate 而不是直接碰 ComfyClient，是为了复用既有模型选择、提示词扩写、视频翻译、
 * 输出命名与轮询落盘逻辑；inject 时伪造回环 Host 头绕过仅限本机工作台的访问校验——
 * Host 必须跟实际监听端口一致（写死 8765 会让换过端口的实例 403）。
 */
const injectHeaders = () => ({ host: hubHostHeader() });

interface ShotRow {
  id: string;
  project_id: string;
  shot_index: number;
  shot_size: string;
  camera_move: string;
  duration_sec: number;
  description: string;
  dialogue: string;
  video_prompt: string;
  character_id?: string | null;
  voice_id?: string | null;
  reference_path?: string | null;
  reference_category?: string | null;
  render_job_id: string | null;
  render_status: string | null;
  render_outputs: string | null;
}

interface RenderBody {
  mode?: unknown;
  modelId?: unknown;
  width?: unknown;
  height?: unknown;
  duration?: unknown;
  n?: unknown;
  expandPrompt?: unknown;
}

const MODES = new Set(["t2i", "i2i", "t2v", "i2v"]);

/**
 * 镜头的一致性参考图：镜头自己的场景/角色参考图优先，
 * 其次是它绑定的角色在资源中心里挑的定妆参考。
 * 返回的是本工作台自己的 /api/catalog/file 地址，由 readReference 落成 ComfyUI input。
 */
function referenceUrlsFor(db: DatabaseSync, shot: ShotRow): string[] {
  const urls: string[] = [];
  const catalogUrl = (category: string, relative: string) =>
    `/api/catalog/file?category=${encodeURIComponent(category)}&path=${encodeURIComponent(relative)}`;
  const shotPath = String(shot.reference_path ?? "").trim();
  if (shotPath) urls.push(catalogUrl(String(shot.reference_category ?? "scenes") || "scenes", shotPath));
  const characterId = String(shot.character_id ?? "").trim();
  if (characterId) {
    const row = db
      .prepare("SELECT ref_path, ref_category FROM characters WHERE id = ?")
      .get(characterId) as unknown as { ref_path?: string | null; ref_category?: string | null } | undefined;
    const refPath = String(row?.ref_path ?? "").trim();
    if (refPath) {
      const url = catalogUrl(String(row?.ref_category ?? "characters") || "characters", refPath);
      if (!urls.includes(url)) urls.push(url);
    }
  }
  return urls.slice(0, 3);
}

function buildPrompt(shot: ShotRow, voiceNote = ""): string {
  const video = shot.video_prompt.trim();
  if (video) return voiceNote ? `${video}\n\n${voiceNote}` : video;
  const parts = [shot.shot_size, shot.camera_move, shot.description].map(part => part.trim()).filter(Boolean);
  const base = parts.join("，");
  return voiceNote ? `${base}\n\n${voiceNote}` : base;
}

/** 有参考图时补一句约束：改图最容易丢的就是人物身份和场景结构。 */
const REFERENCE_GROUNDING =
  "参考图约束：保持参考图里人物的五官、发型、服装与年龄一致，场景的空间结构、光线方向与色调与参考图一致；只按文字要求改变动作、景别与光效。";

function withReferenceGrounding(prompt: string): string {
  return prompt.includes("参考图约束：") ? prompt : `${prompt}\n\n${REFERENCE_GROUNDING}`;
}

/**
 * 导演手法：项目级的画风锚、光线、镜头语言、构图、剪辑节奏与负向约束。
 * 全片统一，拼在提示词尾部；没配置就当没有，不产生空行噪音。
 */
export function directorBlockFor(db: DatabaseSync, projectId: string): string {
  if (!projectId) return "";
  let row: { style?: string; lighting?: string; lens?: string; composition?: string; rhythm?: string; negative?: string } | undefined;
  try {
    row = db
      .prepare("SELECT style, lighting, lens, composition, rhythm, negative FROM studio_settings WHERE project_id = ?")
      .get(projectId) as typeof row;
  } catch {
    return ""; // 老库还没这两列时不影响出图
  }
  if (!row) return "";
  const lines: string[] = [];
  const push = (label: string, value?: string) => {
    const text = String(value ?? "").trim();
    if (text) lines.push(`${label}：${text}`);
  };
  push("画风锚", row.style);
  push("光线", row.lighting);
  push("镜头语言", row.lens);
  push("构图", row.composition);
  push("剪辑节奏", row.rhythm);
  push("避免", row.negative);
  return lines.length ? `导演手法（全片统一）：\n${lines.join("\n")}` : "";
}

function withDirector(db: DatabaseSync, projectId: string, prompt: string): string {
  const block = directorBlockFor(db, projectId);
  return block ? `${prompt}\n\n${block}` : prompt;
}

/**
 * 分镜绑定了角色时，把角色音色定义拼进提示词，下游视频工作流可以据此选/克隆音色。
 * 没绑角色、或角色还没有音色时返回空串。
 */
function voiceNoteFor(db: DatabaseSync, characterId: string | null | undefined, voiceId?: string | null): string {
  const id = String(characterId ?? "").trim();
  const picked = String(voiceId ?? "").trim();
  if (!id && !picked) return "";
  try {
    const sql = picked
      ? `SELECT c.name AS character_name, v.name AS voice_name, v.design_text AS design_text
           FROM character_voices v
           LEFT JOIN characters c ON c.id = v.character_id
          WHERE v.id = ?
          LIMIT 1`
      : `SELECT c.name AS character_name, v.name AS voice_name, v.design_text AS design_text
           FROM characters c
           LEFT JOIN character_voices v ON v.character_id = c.id
          WHERE c.id = ?
          ORDER BY v.created_at DESC
          LIMIT 1`;
    const row = db.prepare(sql).get(picked || id) as
      | { character_name?: string; voice_name?: string; design_text?: string }
      | undefined;
    if (!row) return "";
    const name = String(row.character_name ?? "").trim();
    const voice = String(row.voice_name ?? "").trim();
    const design = String(row.design_text ?? "").trim();
    if (!name) return "";
    const detail = [voice && `音色「${voice}」`, design].filter(Boolean).join("｜");
    return detail ? `角色音色：${name}｜${detail}` : `角色音色：${name}`;
  } catch {
    return "";
  }
}

function ensureColumns(db: DatabaseSync): void {
  const info = db.prepare("PRAGMA table_info(studio_shots)").all() as { name: string }[];
  const cols = new Set(info.map(row => row.name));
  if (!cols.has("render_job_id")) db.exec("ALTER TABLE studio_shots ADD COLUMN render_job_id TEXT NOT NULL DEFAULT ''");
  if (!cols.has("render_status")) db.exec("ALTER TABLE studio_shots ADD COLUMN render_status TEXT NOT NULL DEFAULT ''");
  if (!cols.has("render_outputs")) db.exec("ALTER TABLE studio_shots ADD COLUMN render_outputs TEXT NOT NULL DEFAULT ''");
  if (!cols.has("render_updated_at")) db.exec("ALTER TABLE studio_shots ADD COLUMN render_updated_at INTEGER NOT NULL DEFAULT 0");
  if (!cols.has("character_id")) db.exec("ALTER TABLE studio_shots ADD COLUMN character_id TEXT NOT NULL DEFAULT ''");
  if (!cols.has("voice_id")) db.exec("ALTER TABLE studio_shots ADD COLUMN voice_id TEXT NOT NULL DEFAULT ''");
  if (!cols.has("reference_path")) db.exec("ALTER TABLE studio_shots ADD COLUMN reference_path TEXT NOT NULL DEFAULT ''");
  if (!cols.has("reference_category")) db.exec("ALTER TABLE studio_shots ADD COLUMN reference_category TEXT NOT NULL DEFAULT 'scenes'");
}

export function registerStudioRender(app: FastifyInstance, db: DatabaseSync): void {
  ensureColumns(db);

  const getShot = (projectId: string, shotId: string) =>
    db.prepare("SELECT * FROM studio_shots WHERE project_id = ? AND id = ?").get(projectId, shotId) as unknown as ShotRow | undefined;

  const updateRender = (shotId: string, jobId: string, status: string, outputs: unknown) => {
    db.prepare("UPDATE studio_shots SET render_job_id = ?, render_status = ?, render_outputs = ?, render_updated_at = ? WHERE id = ?")
      .run(jobId, status, JSON.stringify(outputs ?? []), Date.now(), shotId);
  };

  app.post<{ Params: { id: string; shotId: string }; Body: RenderBody }>(
    "/api/studio/projects/:id/shots/:shotId/render",
    async (request, reply) => {
      const shot = getShot(request.params.id, request.params.shotId);
      if (!shot) return reply.code(404).send({ error: "镜头不存在" });
      const prompt = withDirector(db, shot.project_id, buildPrompt(shot, voiceNoteFor(db, shot.character_id, shot.voice_id)));
      if (!prompt) return reply.code(400).send({ error: "该镜头没有画面描述或视频提示词，无法生成" });

      const body = request.body ?? {};
      const mode = typeof body.mode === "string" && MODES.has(body.mode) ? body.mode : "t2i";
      const payload: Record<string, unknown> = {
        prompt,
        mode,
        requestId: randomUUID(),
      };
      if (typeof body.modelId === "string" && body.modelId.trim()) payload.modelId = body.modelId.trim();
      if (Number.isFinite(Number(body.width))) payload.width = Number(body.width);
      if (Number.isFinite(Number(body.height))) payload.height = Number(body.height);
      if (Number.isFinite(Number(body.duration))) payload.duration = Number(body.duration);
      else if (shot.duration_sec > 0 && (mode === "t2v" || mode === "i2v")) payload.duration = shot.duration_sec;
      if (Number.isFinite(Number(body.n))) payload.n = Number(body.n);
      if (body.expandPrompt === true) payload.expandPrompt = true;
      const referenceImageUrls = referenceUrlsFor(db, shot);
      if (referenceImageUrls.length) {
        payload.referenceImageUrls = referenceImageUrls;
        payload.prompt = withReferenceGrounding(String(payload.prompt ?? ""));
        // 纯文生图有参考图时改用图生图，人物/场景才对得上。
        if (payload.mode === "t2i") payload.mode = "i2i";
      }

      const response = await app.inject({
        method: "POST",
        url: "/api/generate",
        headers: injectHeaders(),
        payload,
      });
      let parsed: { job?: { id?: string; status?: string; outputs?: unknown[] }; error?: string; detail?: string };
      try {
        parsed = JSON.parse(response.body) as typeof parsed;
      } catch {
        return reply.code(502).send({ error: "生成接口返回无法解析", detail: response.body.slice(0, 1000) });
      }
      if (response.statusCode >= 400 || !parsed.job?.id) {
        const message = parsed.error ?? `生成提交失败（HTTP ${response.statusCode}）`;
        updateRender(shot.id, "", "failed", []);
        return reply.code(response.statusCode >= 400 ? response.statusCode : 502).send({ error: message, detail: parsed.detail });
      }
      updateRender(shot.id, parsed.job.id, parsed.job.status ?? "queued", parsed.job.outputs ?? []);
      return { job: parsed.job, shotId: shot.id };
    },
  );

  app.get<{ Params: { id: string; shotId: string } }>(
    "/api/studio/projects/:id/shots/:shotId/render",
    async (request, reply) => {
      const shot = getShot(request.params.id, request.params.shotId);
      if (!shot) return reply.code(404).send({ error: "镜头不存在" });
      if (!shot.render_job_id) return { shotId: shot.id, status: "", outputs: [] };

      const response = await app.inject({ method: "GET", url: `/api/jobs/${encodeURIComponent(shot.render_job_id)}`, headers: injectHeaders() });
      if (response.statusCode === 404) {
        updateRender(shot.id, shot.render_job_id, "lost", []);
        return { shotId: shot.id, status: "lost", outputs: [] };
      }
      const parsed = JSON.parse(response.body) as { job?: { status?: string; outputs?: unknown[]; error?: string } };
      const status = parsed.job?.status ?? shot.render_status ?? "";
      const outputs = parsed.job?.outputs ?? [];
      if (status !== shot.render_status || outputs.length) updateRender(shot.id, shot.render_job_id, status, outputs);
      return { shotId: shot.id, status, outputs, error: parsed.job?.error };
    },
  );

  // 整板批量提交：只提交还没有成功产出的镜头，逐个排队（ComfyUI 单卡串行）。可按集过滤。
  app.post<{ Params: { id: string }; Querystring: { episodeId?: string }; Body: RenderBody & { episodeId?: unknown } }>(
    "/api/studio/projects/:id/render-all",
    async (request, reply) => {
      const episodeId = typeof (request.query?.episodeId ?? request.body?.episodeId) === "string"
        ? String(request.query?.episodeId ?? request.body?.episodeId)
        : "";
      const rows = db
        .prepare("SELECT * FROM studio_shots WHERE project_id = ? AND episode_id = ? ORDER BY shot_index ASC")
        .all(request.params.id, episodeId) as unknown as ShotRow[];
      if (rows.length === 0) return reply.code(400).send({ error: "该项目还没有镜头" });
      const pending = rows.filter(row => row.render_status !== "succeeded" && buildPrompt(row));
      const submitted: { shotId: string; jobId?: string; error?: string }[] = [];
      for (const row of pending) {
        const body = request.body ?? {};
        const prompt = withDirector(db, row.project_id, buildPrompt(row, voiceNoteFor(db, row.character_id, row.voice_id)));
        const mode = typeof body.mode === "string" && MODES.has(body.mode) ? body.mode : "t2i";
        const payload: Record<string, unknown> = { prompt, mode, requestId: randomUUID() };
        if (typeof body.modelId === "string" && body.modelId.trim()) payload.modelId = body.modelId.trim();
        if (Number.isFinite(Number(body.width))) payload.width = Number(body.width);
        if (Number.isFinite(Number(body.height))) payload.height = Number(body.height);
        if (shotDuration(row) && (mode === "t2v" || mode === "i2v")) payload.duration = shotDuration(row);
        const refs = referenceUrlsFor(db, row);
        if (refs.length) {
          payload.referenceImageUrls = refs;
          payload.prompt = withReferenceGrounding(String(payload.prompt ?? ""));
          if (payload.mode === "t2i") payload.mode = "i2i";
        }
        const response = await app.inject({ method: "POST", url: "/api/generate", headers: injectHeaders(), payload });
        try {
          const parsed = JSON.parse(response.body) as { job?: { id?: string; status?: string; outputs?: unknown[] }; error?: string };
          if (response.statusCode >= 400 || !parsed.job?.id) {
            updateRender(row.id, "", "failed", []);
            submitted.push({ shotId: row.id, error: parsed.error ?? `HTTP ${response.statusCode}` });
          } else {
            updateRender(row.id, parsed.job.id, parsed.job.status ?? "queued", parsed.job.outputs ?? []);
            submitted.push({ shotId: row.id, jobId: parsed.job.id });
          }
        } catch {
          submitted.push({ shotId: row.id, error: "返回无法解析" });
        }
      }
      return { submitted, skipped: rows.length - pending.length };
    },
  );
}

function shotDuration(row: ShotRow): number | undefined {
  return row.duration_sec > 0 ? row.duration_sec : undefined;
}
