import type { ExposedField, AudioServiceConfig } from "@daguahub/core";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import type { FastifyInstance } from "fastify";
import { resolveCatalogPath } from "../catalog.js";
import type { AudioBackendHandle } from "./audioBackend.js";

/**
 * 角色音色与音频服务（对齐导演大师「角色详情 → 音色卡」）。
 *
 * - characters：轻量角色表（名字 + 备注），音色挂在角色上；
 * - character_voices：上传的音色文件（本地落盘，按 id 取回播放）；
 * - audio_service：ComfyUI 音频工作流的 API JSON 与「暴露参数」配置。
 *
 * 自用不加付费墙：所有操作直接可用；没有配置音频服务时，生成音色返回明确提示。
 */

export interface VoiceRow {
  id: string;
  character_id: string;
  name: string;
  kind: string;
  file_path: string;
  mime: string;
  design_text: string;
  ref_text: string;
  source: string;
  created_at: number;
}

export interface PublicVoice {
  id: string;
  characterId: string;
  name: string;
  kind: string;
  mime: string;
  designText: string;
  refText: string;
  source: string;
  createdAt: number;
  url: string;
}

export type { ExposedField };

export type { AudioServiceConfig };

/** 本地 Breeze TTS 2 服务的默认地址（tools/breeze-src 的 server_dagua.py）。 */
const BREEZE_DEFAULT_BASE = "http://127.0.0.1:7861";

const MAX_AUDIO_BYTES = 32 * 1024 * 1024;

/** 调本地 Breeze 的 /tts，直接拿 wav 字节。成片台贴音轨也复用它。 */
export async function breezeTts(
  base: string,
  input: { text: string; instruction?: string; seed: number; refAudio?: string; refText?: string },
): Promise<{ buffer: Buffer; mime: string }> {
  const payload: Record<string, unknown> = { text: input.text, seed: input.seed, cfg_scale: 4.0 };
  if (input.instruction) payload.instruction = input.instruction;
  if (input.refAudio && input.refText) {
    payload.ref_audio = input.refAudio;
    payload.ref_text = input.refText;
  }
  let response: Response;
  try {
    response = await fetch(`${base}/tts`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(300000),
    });
  } catch (cause) {
    throw new Error(`连不上本地 Breeze 服务（${base}）：${(cause as Error).message}`);
  }
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error(`Breeze 合成失败（${response.status}）：${detail.slice(0, 300) || "无返回内容"}`);
  }
  const buffer = Buffer.from(await response.arrayBuffer());
  if (buffer.length === 0) throw new Error("Breeze 返回的音频为空");
  const mime = response.headers.get("content-type")?.split(";")[0]?.trim() || "audio/wav";
  return { buffer, mime };
}

export const BREEZE_BASE_DEFAULT = BREEZE_DEFAULT_BASE;


function ensureSchema(db: DatabaseSync): void {
  db.exec(`CREATE TABLE IF NOT EXISTS characters (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    note TEXT NOT NULL DEFAULT '',
    ref_path TEXT NOT NULL DEFAULT '',
    ref_category TEXT NOT NULL DEFAULT 'characters',
    created_at INTEGER NOT NULL
  )`);
  db.exec(`CREATE TABLE IF NOT EXISTS character_voices (
    id TEXT PRIMARY KEY,
    character_id TEXT NOT NULL,
    name TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'upload',
    file_path TEXT NOT NULL DEFAULT '',
    mime TEXT NOT NULL DEFAULT 'audio/mpeg',
    design_text TEXT NOT NULL DEFAULT '',
    ref_text TEXT NOT NULL DEFAULT '',
    source TEXT NOT NULL DEFAULT 'upload',
    created_at INTEGER NOT NULL
  )`);
  db.exec(`CREATE TABLE IF NOT EXISTS audio_service (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    provider TEXT NOT NULL DEFAULT 'comfyui',
    base_url TEXT NOT NULL DEFAULT '',
    workflow_api TEXT NOT NULL DEFAULT '',
    exposed TEXT NOT NULL DEFAULT '[]',
    enabled INTEGER NOT NULL DEFAULT 1,
    updated_at INTEGER NOT NULL
  )`);
  const columns = db.prepare("PRAGMA table_info(audio_service)").all() as unknown as { name: string }[];
  if (!columns.some(column => column.name === "base_url")) {
    db.exec("ALTER TABLE audio_service ADD COLUMN base_url TEXT NOT NULL DEFAULT ''");
  }
  const voiceColumns = db.prepare("PRAGMA table_info(character_voices)").all() as unknown as { name: string }[];
  if (!voiceColumns.some(column => column.name === "ref_text")) {
    db.exec("ALTER TABLE character_voices ADD COLUMN ref_text TEXT NOT NULL DEFAULT ''");
  }
  const characterColumns = db.prepare("PRAGMA table_info(characters)").all() as unknown as { name: string }[];
  if (!characterColumns.some(column => column.name === "ref_path")) {
    db.exec("ALTER TABLE characters ADD COLUMN ref_path TEXT NOT NULL DEFAULT ''");
  }
  if (!characterColumns.some(column => column.name === "ref_category")) {
    db.exec("ALTER TABLE characters ADD COLUMN ref_category TEXT NOT NULL DEFAULT 'characters'");
  }
}

function toPublic(row: VoiceRow): PublicVoice {
  return {
    id: row.id,
    characterId: row.character_id,
    name: row.name,
    kind: row.kind,
    mime: row.mime,
    designText: row.design_text,
    refText: row.ref_text ?? "",
    source: row.source,
    createdAt: row.created_at,
    url: `/api/voices/${row.id}/audio`,
  };
}

function parseJson<T>(raw: string, fallback: T): T {
  try {
    const value = JSON.parse(raw);
    return (value ?? fallback) as T;
  } catch {
    return fallback;
  }
}

/** 从 ComfyUI「导出 API」的 JSON 里摘出可暴露的节点与字段。 */
export function parseWorkflowNodes(workflow: unknown): { nodeId: string; classType: string; fields: string[] }[] {
  if (!workflow || typeof workflow !== "object") return [];
  const nodes: { nodeId: string; classType: string; fields: string[] }[] = [];
  for (const [nodeId, raw] of Object.entries(workflow as Record<string, unknown>)) {
    if (!raw || typeof raw !== "object") continue;
    const node = raw as { class_type?: unknown; inputs?: unknown };
    const inputs = node.inputs && typeof node.inputs === "object" ? (node.inputs as Record<string, unknown>) : {};
    const fields = Object.entries(inputs)
      .filter(([, value]) => typeof value === "string" || typeof value === "number" || typeof value === "boolean")
      .map(([key]) => key);
    if (fields.length === 0) continue;
    nodes.push({ nodeId, classType: typeof node.class_type === "string" ? node.class_type : "unknown", fields });
  }
  return nodes;
}

function readConfig(db: DatabaseSync): AudioServiceConfig {
  const row = db.prepare("SELECT * FROM audio_service WHERE id = 1").get() as
    | { provider: string; base_url: string; workflow_api: string; exposed: string; enabled: number; updated_at: number }
    | undefined;
  if (!row) {
    return { configured: false, provider: "comfyui", enabled: false, baseUrl: BREEZE_DEFAULT_BASE, exposed: [], nodes: [], updatedAt: null };
  }
  const workflow = parseJson<unknown>(row.workflow_api, null);
  return {
    configured: row.provider === "breeze" ? Boolean(row.base_url || BREEZE_DEFAULT_BASE) : Boolean(row.workflow_api),
    provider: row.provider || "comfyui",
    enabled: Boolean(row.enabled),
    baseUrl: row.base_url || BREEZE_DEFAULT_BASE,
    exposed: parseJson<ExposedField[]>(row.exposed, []),
    nodes: parseWorkflowNodes(workflow),
    updatedAt: row.updated_at,
  };
}

function mimeFromFile(filename: string): string {
  const ext = path.extname(filename || "").toLowerCase();
  const map: Record<string, string> = {
    ".mp3": "audio/mpeg",
    ".wav": "audio/wav",
    ".flac": "audio/flac",
    ".ogg": "audio/ogg",
    ".m4a": "audio/mp4",
    ".aac": "audio/aac",
    ".webm": "audio/webm",
  };
  return map[ext] ?? "audio/mpeg";
}

/**
 * 把「暴露字段」的值换成这次的输入：
 * 名字里带 seed 的给随机种子，带 text/prompt/design 的给合成文本，勾了正向提示的也给文本。
 */
export function applyExposed(
  workflow: Record<string, unknown>,
  exposed: ExposedField[],
  values: { text: string; seed: number },
): { workflow: Record<string, unknown>; applied: { nodeId: string; field: string; value: string | number }[] } {
  const copy = JSON.parse(JSON.stringify(workflow)) as Record<string, unknown>;
  const applied: { nodeId: string; field: string; value: string | number }[] = [];
  for (const entry of exposed) {
    const node = copy[entry.nodeId];
    if (!node || typeof node !== "object") continue;
    const inputs = (node as { inputs?: Record<string, unknown> }).inputs;
    if (!inputs || typeof inputs !== "object") continue;
    const current = inputs[entry.field];
    const key = entry.field.toLowerCase();
    let next: string | number | undefined;
    if (/seed/.test(key) && typeof current === "number") next = values.seed;
    else if (/seed/.test(key)) next = String(values.seed);
    else if (/^(steps|cfg|denoise|sampler|scheduler|model|width|height|duration)$/.test(key)) next = undefined;
    else if (/text|prompt|caption|string|design|voice|content/.test(key)) next = values.text;
    else if (entry.positive || /文案|设计|提示|文本|内容/.test(entry.alias)) next = values.text;
    if (next === undefined) continue;
    if (typeof current === "number" && typeof next !== "number") continue;
    inputs[entry.field] = next;
    applied.push({ nodeId: entry.nodeId, field: entry.field, value: next });
  }
  return { workflow: copy, applied };
}

function describeError(error: unknown): string {
  if (!error) return "未知错误";
  if (typeof error === "string") return error;
  if (typeof error === "object") {
    const nodeErrors = (error as { node_errors?: Record<string, unknown> }).node_errors;
    if (nodeErrors && typeof nodeErrors === "object") {
      const first = Object.entries(nodeErrors)[0];
      if (first) return `${first[0]}: ${JSON.stringify(first[1]).slice(0, 200)}`;
    }
    return JSON.stringify(error).slice(0, 240);
  }
  return String(error);
}

interface AudioRef { filename: string; subfolder: string; type: string }

/** 轮询 ComfyUI 历史，直到出现音频产物。 */
async function waitForAudio(base: string, promptId: string, timeoutMs: number, intervalMs: number): Promise<AudioRef | null> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${base}/history/${promptId}`, { signal: AbortSignal.timeout(8000) });
      if (res.ok) {
        const history = (await res.json()) as Record<string, { outputs?: Record<string, unknown>; status?: { completed?: boolean } }>;
        const entry = history[promptId];
        if (entry?.outputs) {
          for (const node of Object.values(entry.outputs)) {
            if (!node || typeof node !== "object") continue;
            const bag = node as Record<string, unknown>;
            for (const key of ["audio", "audios", "sound", "sounds"]) {
              const list = bag[key];
              if (Array.isArray(list) && list.length > 0) {
                const item = list[0] as { filename?: unknown; subfolder?: unknown; type?: unknown };
                if (typeof item?.filename === "string") {
                  return {
                    filename: item.filename,
                    subfolder: typeof item.subfolder === "string" ? item.subfolder : "",
                    type: typeof item.type === "string" ? item.type : "output",
                  };
                }
              }
            }
          }
        }
      }
    } catch { /* 轮询期间网络抖动忽略，继续等 */ }
    await new Promise(resolve => setTimeout(resolve, intervalMs));
  }
  return null;
}

async function downloadAudio(base: string, ref: AudioRef): Promise<Buffer> {
  const url = `${base}/view?filename=${encodeURIComponent(ref.filename)}&subfolder=${encodeURIComponent(ref.subfolder)}&type=${encodeURIComponent(ref.type || "output")}`;
  const res = await fetch(url, { signal: AbortSignal.timeout(60000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

function safeExt(mime: string, name: string): string {  const byMime: Record<string, string> = {
    "audio/mpeg": ".mp3",
    "audio/mp3": ".mp3",
    "audio/wav": ".wav",
    "audio/x-wav": ".wav",
    "audio/mp4": ".m4a",
    "audio/aac": ".aac",
    "audio/ogg": ".ogg",
    "audio/flac": ".flac",
    "audio/webm": ".webm",
  };
  const hit = byMime[mime.toLowerCase()];
  if (hit) return hit;
  const ext = path.extname(name || "").toLowerCase();
  return /^\.[a-z0-9]{2,5}$/.test(ext) ? ext : ".mp3";
}

export function registerVoices(
  app: FastifyInstance,
  db: DatabaseSync,
  options: { dataDir: string; comfyUrl?: string; catalogDir: string; workbench?: AudioBackendHandle },
): void {
  ensureSchema(db);
  const voiceDir = path.join(options.dataDir, "voices");
  mkdirSync(voiceDir, { recursive: true });
  const comfyBase = (options.comfyUrl ?? process.env.DAGUAHUB_COMFY_URL ?? process.env.COMFY_URL ?? "http://127.0.0.1:8188")
    .replace(/\/+$/, "");
  // 素材中心根目录：由调用方（extensions/index.ts）经 paths.ts 解析后传入。
  // 曾经在这里回退到 dataDir/catalog，导致「素材中心音色导入」在真实安装里断链——回退已删除，
  // 少一个能拼错的默认值就少一次隐性事故。
  const catalogDir = options.catalogDir;
  const workbench = options.workbench ?? null;
  const workbenchBase = workbench?.base.replace(/\/+$/, "") ?? "";

  /** 把生成出来的音频落盘并挂到角色上（上传与两种后端共用）。 */
  const persistVoice = (
    characterId: string,
    buffer: Buffer,
    mime: string,
    extHint: string,
    name: string,
    designText: string,
    refText = "",
  ): PublicVoice => {
    const id = `vo_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    const filePath = path.join(voiceDir, `${id}${safeExt(mime, extHint)}`);
    writeFileSync(filePath, buffer);
    const now = Date.now();
    db.prepare(
      "INSERT INTO character_voices (id, character_id, name, kind, file_path, mime, design_text, ref_text, source, created_at) VALUES (?, ?, ?, 'generated', ?, ?, ?, ?, 'audio-service', ?)",
    ).run(
      id,
      characterId,
      name.trim().slice(0, 80) || `生成音色 ${new Date(now).toLocaleTimeString()}`,
      filePath,
      mime,
      designText.slice(0, 4000),
      refText.slice(0, 2000),
      now,
    );
    return toPublic(db.prepare("SELECT * FROM character_voices WHERE id = ?").get(id) as unknown as VoiceRow);
  };

  /** 调本地 Breeze 的 /tts，直接拿 wav 字节（生成与试听共用）。 */


  /** 把某条音色解析成 Breeze 的参考音频（需要文件 + 该文件对应的台词）。 */
  const resolveReference = (voiceId: string): { file: string; text: string; name: string } | { error: string; code: number } => {
    const row = db.prepare("SELECT * FROM character_voices WHERE id = ?").get(voiceId) as unknown as VoiceRow | undefined;
    if (!row) return { error: "参考音色不存在", code: 404 };
    if (!row.file_path || !existsSync(row.file_path)) return { error: "参考音色的音频文件已丢失", code: 400 };
    if (!row.ref_text?.trim()) {
      return { error: "参考音色还没有填「参考台词」：这条音频里说的原话，填上才能做克隆", code: 400 };
    }
    return { file: row.file_path, text: row.ref_text, name: row.name };
  };

  // ---- 角色 ----
  app.get("/api/characters", async () => {
    const rows = db.prepare("SELECT * FROM characters ORDER BY created_at ASC").all() as unknown as {
      id: string; name: string; note: string; ref_path?: string; ref_category?: string; created_at: number;
    }[];
    const counts = db.prepare("SELECT character_id, COUNT(*) AS n FROM character_voices GROUP BY character_id").all() as unknown as {
      character_id: string; n: number;
    }[];
    const map = new Map(counts.map(item => [item.character_id, item.n]));
    return {
      characters: rows.map(row => ({
        id: row.id,
        name: row.name,
        note: row.note,
        refPath: row.ref_path ?? "",
        refCategory: row.ref_category ?? "characters",
        refUrl: row.ref_path
          ? `/api/catalog/file?category=${encodeURIComponent(row.ref_category ?? "characters")}&path=${encodeURIComponent(row.ref_path)}`
          : "",
        voiceCount: map.get(row.id) ?? 0,
        createdAt: row.created_at,
      })),
    };
  });

  app.post("/api/characters", async (request, reply) => {
    const body = (request.body ?? {}) as { name?: unknown; note?: unknown };
    const name = String(body.name ?? "").trim();
    if (!name) return reply.code(400).send({ error: "角色名不能为空" });
    const id = `ch_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    const now = Date.now();
    db.prepare("INSERT INTO characters (id, name, note, created_at) VALUES (?, ?, ?, ?)").run(
      id,
      name.slice(0, 80),
      String(body.note ?? "").slice(0, 500),
      now,
    );
    return { character: { id, name: name.slice(0, 80), note: String(body.note ?? ""), voiceCount: 0, createdAt: now } };
  });

  app.put("/api/characters/:id", async (request, reply) => {
    const { id } = request.params as { id: string };
    const existing = db.prepare("SELECT * FROM characters WHERE id = ?").get(id) as unknown as
      | { id: string; name: string; note: string; ref_path?: string; ref_category?: string; created_at: number }
      | undefined;
    if (!existing) return reply.code(404).send({ error: "角色不存在" });
    const body = (request.body ?? {}) as { name?: unknown; note?: unknown; refPath?: unknown; refCategory?: unknown };
    const name = body.name === undefined ? existing.name : String(body.name).trim();
    if (!name) return reply.code(400).send({ error: "角色名不能为空" });
    const note = body.note === undefined ? existing.note : String(body.note);
    const refPath = body.refPath === undefined ? (existing.ref_path ?? "") : String(body.refPath).trim();
    const refCategory = body.refCategory === undefined ? (existing.ref_category ?? "characters") : String(body.refCategory).trim();
    if (refPath) {
      // 参考图必须真在资源中心里，避免存一个播放不了/生成时读不到的路径。
      const file = resolveCatalogPath(catalogDir, refCategory || "characters", refPath);
      if (!file) return reply.code(400).send({ error: "参考图路径越界" });
      if (!existsSync(file)) return reply.code(400).send({ error: `资源中心里没有这张图：${refPath}` });
    }
    db.prepare("UPDATE characters SET name = ?, note = ?, ref_path = ?, ref_category = ? WHERE id = ?").run(
      name.slice(0, 80),
      note.slice(0, 500),
      refPath.slice(0, 400),
      (refCategory || "characters").slice(0, 40),
      id,
    );
    const count = db.prepare("SELECT COUNT(*) AS n FROM character_voices WHERE character_id = ?").get(id) as unknown as { n: number };
    return {
      character: {
        id,
        name: name.slice(0, 80),
        note: note.slice(0, 500),
        refPath,
        refCategory: refCategory || "characters",
        refUrl: refPath
          ? `/api/catalog/file?category=${encodeURIComponent(refCategory || "characters")}&path=${encodeURIComponent(refPath)}`
          : "",
        voiceCount: count.n,
        createdAt: existing.created_at,
      },
    };
  });

  app.delete("/api/characters/:id", async (request, reply) => {
    const { id } = request.params as { id: string };
    const voices = db.prepare("SELECT * FROM character_voices WHERE character_id = ?").all() as unknown as VoiceRow[];
    for (const voice of voices) {
      if (voice.file_path && existsSync(voice.file_path)) {
        try { rmSync(voice.file_path, { force: true }); } catch { /* 文件删除失败不影响记录清理 */ }
      }
    }
    db.prepare("DELETE FROM character_voices WHERE character_id = ?").run(id);
    db.prepare("DELETE FROM characters WHERE id = ?").run(id);
    return { ok: true };
  });

  // ---- 音色 ----
  app.get("/api/characters/:id/voices", async (request, reply) => {
    const { id } = request.params as { id: string };
    const row = db.prepare("SELECT id FROM characters WHERE id = ?").get(id);
    if (!row) return reply.code(404).send({ error: "角色不存在" });
    const rows = db.prepare("SELECT * FROM character_voices WHERE character_id = ? ORDER BY created_at DESC").all(id) as unknown as VoiceRow[];
    return { voices: rows.map(toPublic) };
  });

  // 全库音色（带角色名）：语音合成页「选参考音色」跨角色直选用，不用逐个角色拉。
  app.get("/api/voices", async () => {
    const rows = db.prepare(
      "SELECT v.*, c.name AS character_name FROM character_voices v LEFT JOIN characters c ON c.id = v.character_id ORDER BY v.created_at DESC",
    ).all() as unknown as Array<VoiceRow & { character_name?: string | null }>;
    return {
      voices: rows.map(row => {
        const voice = toPublic(row);
        return { ...voice, characterName: row.character_name ?? "" };
      }),
    };
  });

  app.post("/api/voices/upload", async (request, reply) => {
    const body = (request.body ?? {}) as {
      characterId?: unknown; name?: unknown; dataBase64?: unknown; mime?: unknown; designText?: unknown; refText?: unknown;
    };
    const characterId = String(body.characterId ?? "").trim();
    if (!characterId) return reply.code(400).send({ error: "缺少 characterId" });
    const character = db.prepare("SELECT id FROM characters WHERE id = ?").get(characterId);
    if (!character) return reply.code(404).send({ error: "角色不存在" });
    const raw = String(body.dataBase64 ?? "");
    const comma = raw.indexOf(",");
    const base64 = raw.startsWith("data:") && comma >= 0 ? raw.slice(comma + 1) : raw;
    if (!base64) return reply.code(400).send({ error: "缺少音频内容" });
    let buffer: Buffer;
    try {
      buffer = Buffer.from(base64, "base64");
    } catch {
      return reply.code(400).send({ error: "音频 base64 解析失败" });
    }
    if (buffer.length === 0) return reply.code(400).send({ error: "音频为空" });
    if (buffer.length > MAX_AUDIO_BYTES) return reply.code(413).send({ error: "音频超过 32MB" });
    const mime = String(body.mime ?? "audio/mpeg");
    const name = String(body.name ?? "上传音色").slice(0, 80);
    const id = `vo_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    const filePath = path.join(voiceDir, `${id}${safeExt(mime, name)}`);
    writeFileSync(filePath, buffer);
    const now = Date.now();
    db.prepare(
      "INSERT INTO character_voices (id, character_id, name, kind, file_path, mime, design_text, ref_text, source, created_at) VALUES (?, ?, ?, 'upload', ?, ?, ?, ?, 'upload', ?)",
    ).run(
      id,
      characterId,
      name,
      filePath,
      mime,
      String(body.designText ?? "").slice(0, 4000),
      String(body.refText ?? "").slice(0, 2000),
      now,
    );
    const row = db.prepare("SELECT * FROM character_voices WHERE id = ?").get(id) as unknown as VoiceRow;
    return { voice: toPublic(row), bytes: buffer.length };
  });

  /**
   * 直接把资源中心「声音库」里的音频挂成角色音色。
   * 复制一份进 voices 目录：资源中心重新扫描/改目录不会让音色失效，
   * 也让本地 Breeze 克隆拿到一个稳定的服务端可读路径做 ref_audio。
   */
  app.post("/api/voices/from-catalog", async (request, reply) => {
    const body = (request.body ?? {}) as {
      characterId?: unknown; relativePath?: unknown; category?: unknown;
      name?: unknown; refText?: unknown; designText?: unknown;
    };
    const characterId = String(body.characterId ?? "").trim();
    if (!characterId) return reply.code(400).send({ error: "缺少 characterId" });
    if (!db.prepare("SELECT id FROM characters WHERE id = ?").get(characterId)) {
      return reply.code(404).send({ error: "角色不存在" });
    }
    const relativePath = String(body.relativePath ?? "").trim();
    if (!relativePath) return reply.code(400).send({ error: "缺少素材路径" });
    const category = String(body.category ?? "voices").trim() || "voices";
    const file = resolveCatalogPath(catalogDir, category, relativePath);
    if (!file) return reply.code(400).send({ error: "素材路径越界" });
    if (!existsSync(file)) return reply.code(404).send({ error: `资源中心里没有这个素材：${relativePath}` });
    const buffer = readFileSync(file);
    if (buffer.length === 0) return reply.code(400).send({ error: "素材音频为空" });
    if (buffer.length > MAX_AUDIO_BYTES) return reply.code(413).send({ error: "音频超过 32MB" });
    const ext = path.extname(file).toLowerCase();
    const mime = mimeFromFile(file);
    const id = `vo_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    const target = path.join(voiceDir, `${id}${ext || safeExt(mime, file)}`);
    writeFileSync(target, buffer);
    const now = Date.now();
    const fallbackName = path.basename(file, ext);
    db.prepare(
      "INSERT INTO character_voices (id, character_id, name, kind, file_path, mime, design_text, ref_text, source, created_at) VALUES (?, ?, ?, 'catalog', ?, ?, ?, ?, 'catalog', ?)",
    ).run(
      id,
      characterId,
      String(body.name ?? fallbackName).trim().slice(0, 80) || fallbackName,
      target,
      mime,
      String(body.designText ?? "").slice(0, 4000),
      String(body.refText ?? "").slice(0, 2000),
      now,
    );
    const row = db.prepare("SELECT * FROM character_voices WHERE id = ?").get(id) as unknown as VoiceRow;
    return { voice: toPublic(row), bytes: buffer.length };
  });

  app.get("/api/voices/:id/audio", async (request, reply) => {
    const { id } = request.params as { id: string };
    const row = db.prepare("SELECT * FROM character_voices WHERE id = ?").get(id) as unknown as VoiceRow | undefined;
    if (!row || !row.file_path || !existsSync(row.file_path)) return reply.code(404).send({ error: "音色文件不存在" });
    const bytes = readFileSync(row.file_path);
    return reply.header("content-type", row.mime || "audio/mpeg").header("cache-control", "no-store").send(bytes);
  });

  app.delete("/api/voices/:id", async (request) => {
    const { id } = request.params as { id: string };
    const row = db.prepare("SELECT * FROM character_voices WHERE id = ?").get(id) as unknown as VoiceRow | undefined;
    if (row?.file_path && existsSync(row.file_path)) {
      try { rmSync(row.file_path, { force: true }); } catch { /* 忽略 */ }
    }
    db.prepare("DELETE FROM character_voices WHERE id = ?").run(id);
    return { ok: true };
  });

  // ---- 音频服务（ComfyUI 工作流） ----
  app.get("/api/audio-service", async () => readConfig(db));

  /** 用已启用的音频服务工作流生成一条音色（提交 → 轮询 → 下载 → 落库）。 */
  app.post("/api/voices/generate", async (request, reply) => {
    const body = (request.body ?? {}) as {
      characterId?: unknown; text?: unknown; name?: unknown; designText?: unknown; seed?: unknown; refVoiceId?: unknown;
    };
    const characterId = String(body.characterId ?? "").trim();
    if (!characterId) return reply.code(400).send({ error: "缺少 characterId" });
    const character = db.prepare("SELECT id FROM characters WHERE id = ?").get(characterId);
    if (!character) return reply.code(404).send({ error: "角色不存在" });
    const text = String(body.text ?? "").trim();
    if (!text) return reply.code(400).send({ error: "缺少要合成的文本" });

    const config = readConfig(db);
    if (!config.configured) {
      return reply.code(400).send({
        error: config.provider === "breeze"
          ? "还没有配置音频服务：先在「音频服务」里填写本地 Breeze 服务地址并保存"
          : "还没有配置音频服务：先在「音频服务」里贴入 ComfyUI 工作流并保存",
      });
    }
    if (!config.enabled) return reply.code(400).send({ error: "音频服务处于停用状态" });

    const seed = Number.isFinite(Number(body.seed)) && String(body.seed ?? "") !== "" ? Number(body.seed) : Math.floor(Math.random() * 1e9);
    const designText = String(body.designText ?? "").slice(0, 4000);
    const name = String(body.name ?? "");

    // ---- 本地 Breeze TTS 2：POST /tts 直接回 wav ----
    if (config.provider === "breeze") {
      const base = (config.baseUrl || BREEZE_DEFAULT_BASE).replace(/\/+$/, "");
      let instruction = designText.trim();
      if (!instruction) {
        const row = db.prepare("SELECT name, note FROM characters WHERE id = ?").get(characterId) as unknown as
          | { name: string; note: string }
          | undefined;
        instruction = `角色「${row?.name ?? "主角"}」，${row?.note || "自然口语，情绪贴合台词"}`;
      }

      // 指定参考音色时走「克隆」：拿它的音频 + 台词当锚，音色更贴角色
      const refVoiceId = String(body.refVoiceId ?? "").trim();
      let reference: { file: string; text: string; name: string } | null = null;
      if (refVoiceId) {
        const resolved = resolveReference(refVoiceId);
        if ("error" in resolved) return reply.code(resolved.code).send({ error: resolved.error });
        reference = resolved;
      }

      let result: { buffer: Buffer; mime: string };
      try {
        result = await breezeTts(base, {
          text,
          instruction,
          seed,
          refAudio: reference?.file,
          refText: reference?.text,
        });
      } catch (cause) {
        return reply.code(502).send({ error: (cause as Error).message });
      }
      // 克隆出来的音频说的就是这句 text，存成参考台词，下次可以继续拿它当锚
      const voice = persistVoice(characterId, result.buffer, result.mime, ".wav", name, designText || instruction, text);
      const applied = [`instruction ← ${instruction.slice(0, 40)}`, `seed ← ${seed}`];
      if (reference) applied.push(`参考音色 ← ${reference.name}`);
      return {
        voice,
        promptId: `breeze-${Date.now().toString(36)}`,
        bytes: result.buffer.length,
        applied,
      };
    }

    const row = db.prepare("SELECT * FROM audio_service WHERE id = 1").get() as
      | { workflow_api: string; exposed: string }
      | undefined;
    const workflow = parseJson<Record<string, unknown> | null>(row?.workflow_api ?? "", null);
    if (!workflow) return reply.code(400).send({ error: "音频服务的工作流为空" });

    const patch = applyExposed(workflow, config.exposed, { text, seed });

    let promptId = "";
    try {
      const submitted = await fetch(`${comfyBase}/prompt`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ prompt: patch.workflow, client_id: `daguahub-${Date.now().toString(36)}` }),
        signal: AbortSignal.timeout(15000),
      });
      const payload = (await submitted.json().catch(() => ({}))) as { prompt_id?: string; error?: unknown };
      if (!submitted.ok || !payload.prompt_id) {
        return reply.code(502).send({ error: `ComfyUI 拒绝了工作流：${describeError(payload.error)}` });
      }
      promptId = payload.prompt_id;
    } catch (cause) {
      return reply.code(502).send({ error: `连不上 ComfyUI（${comfyBase}）：${(cause as Error).message}` });
    }

    const audio = await waitForAudio(comfyBase, promptId, 180000, 1200);
    if (!audio) return reply.code(504).send({ error: `音频工作流 ${promptId} 超时或没有产出音频` });

    let buffer: Buffer;
    try {
      buffer = await downloadAudio(comfyBase, audio);
    } catch (cause) {
      return reply.code(502).send({ error: `下载生成的音频失败：${(cause as Error).message}` });
    }
    if (buffer.length === 0) return reply.code(502).send({ error: "生成的音频为空" });

    const mime = mimeFromFile(audio.filename);
    const voice = persistVoice(characterId, buffer, mime, audio.filename, name, String(body.designText ?? text));
    return { voice, promptId, bytes: buffer.length, applied: patch.applied };
  });

  /** 用某条音色把一句台词合出来（不落库，供分镜板逐镜试听）。 */
  app.post("/api/voices/preview-line", async (request, reply) => {
    const body = (request.body ?? {}) as { voiceId?: unknown; text?: unknown; instruction?: unknown };
    const voiceId = String(body.voiceId ?? "").trim();
    const text = String(body.text ?? "").trim();
    if (!voiceId) return reply.code(400).send({ error: "缺少 voiceId" });
    if (!text) return reply.code(400).send({ error: "缺少要合成的台词" });
    const voice = db.prepare("SELECT * FROM character_voices WHERE id = ?").get(voiceId) as unknown as VoiceRow | undefined;
    if (!voice) return reply.code(404).send({ error: "音色不存在" });
    const config = readConfig(db);
    if (config.provider !== "breeze") {
      return reply.code(400).send({ error: "逐镜试听走本地 Breeze；ComfyUI 后端请用「生成音色」" });
    }
    if (!config.enabled) return reply.code(400).send({ error: "音频服务处于停用状态" });
    const base = (config.baseUrl || BREEZE_DEFAULT_BASE).replace(/\/+$/, "");
    const instruction = String(body.instruction ?? "").trim() || voice.design_text || "";
    const useRef = Boolean(voice.file_path && voice.ref_text?.trim() && existsSync(voice.file_path));
    try {
      const { buffer, mime } = await breezeTts(base, {
        text,
        instruction,
        seed: 42,
        refAudio: useRef ? voice.file_path : undefined,
        refText: useRef ? voice.ref_text : undefined,
      });
      return reply.header("content-type", mime).header("cache-control", "no-store").send(buffer);
    } catch (cause) {
      return reply.code(502).send({ error: (cause as Error).message });
    }
  });

  // ---- 音频工作台（Aixora）：把台词交给它合成；参考音色可以直接用本角色的音色，
  //      也可以直接用素材中心「声音库」里的音频。任务挂内存里给前端轮询。----
  interface WorkbenchVoiceJob {
    status: "queued" | "running" | "done" | "error";
    message: string;
    voice?: PublicVoice;
    bytes?: number;
    error?: string;
    // preview 模式：不落库，直接把音频 base64 回给前端试听。
    audioB64?: string;
    mime?: string;
  }
  // 任务白名单：tts=台词配音/音色合成，music/sfx=音乐音效试听，design=声音设计。
  const WORKBENCH_TASKS = new Set(["tts", "music", "sfx", "design"]);
  const WORKBENCH_TASK_LABELS: Record<string, string> = { tts: "TTS", music: "音乐", sfx: "音效", design: "声音设计" };
  const workbenchVoiceJobs = new Map<string, WorkbenchVoiceJob>();

  /** 工作台 HTTP 请求：FastAPI 的报错在 detail 字段里，统一翻成中文 message 抛出。 */
  async function workbenchJson<T>(url: string, init?: RequestInit, timeoutMs = 20_000): Promise<T> {
    const response = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
    const payload = (await response.json().catch(() => ({}))) as T & { detail?: unknown; error?: unknown };
    if (!response.ok) {
      const detail = payload.detail ?? payload.error;
      throw new Error(typeof detail === "string" && detail ? detail : `音频工作台请求失败（HTTP ${response.status}）`);
    }
    return payload;
  }

  async function runWorkbenchVoice(
    jobId: string,
    input: {
      characterId: string; text: string; model: string;
      refFile: string | null; refText: string; name: string; language: string;
      task: string; preview: boolean;
    },
  ): Promise<void> {
    const job = workbenchVoiceJobs.get(jobId);
    if (!job) return;
    try {
      job.status = "running";
      job.message = "正在确认音频工作台在线…";
      if (!workbench) throw new Error("音频工作台没有注册（服务端配置问题）。");
      const online = await workbench.ensureOnline();
      if (!online.ok) throw new Error(online.error ?? "音频工作台没在运行。");

      let model = input.model;
      if (!model) {
        const taskLabel = WORKBENCH_TASK_LABELS[input.task] ?? "TTS";
        job.message = `正在挑一个已安装的${taskLabel}模型…`;
        const catalog = await workbenchJson<{ models?: Array<{ id?: string; task?: string; installed?: boolean }> }>(
          `${workbenchBase}/api/workbench/catalog`,
          undefined,
          8000,
        );
        const first = (catalog.models ?? []).find(item => item.task === input.task && item.installed);
        if (!first?.id) {
          throw new Error(
            input.task === "tts"
              ? "音频工作台里还没装 TTS 模型：到「音频后端」里先启动它，再让它下载一个（比如 MOSS-TTS-Nano 100M，一百多 MB）。"
              : `音频工作台里还没装${taskLabel}模型：去「模型中心」的音乐或工具分类里装一个。`,
          );
        }
        model = first.id;
      }

      // 有参考就要先上传给它（30 秒上限是它自己的规矩，报错会原样透传）
      let voiceIdent = "";
      if (input.refFile) {
        job.message = "正在把参考音频传给音频工作台…";
        const bytes = readFileSync(input.refFile);
        const form = new FormData();
        form.append(
          "file",
          new Blob([new Uint8Array(bytes)], { type: mimeFromFile(input.refFile) }),
          path.basename(input.refFile),
        );
        const uploaded = await workbenchJson<{ id?: string }>(`${workbenchBase}/api/workbench/uploads`, {
          method: "POST",
          body: form,
        }, 60_000);
        if (!uploaded.id) throw new Error("音频工作台没有接受参考音频。");
        voiceIdent = uploaded.id;
      }

      job.message = "已提交给音频工作台，等它装载模型…";
      // refText 允许中途补：素材中心样音普遍没原话，模型非要时会用 ASR 识别回填再重提。
      let refText = input.refText;
      const inputs: Record<string, unknown> = { text: input.text };
      if (voiceIdent) inputs.voice = voiceIdent;
      if (refText.trim()) inputs.reference_text = refText.trim();
      if (input.language.trim()) inputs.language = input.language.trim();

      // 提交并轮询到终态：done 返回音频产物，error 返回远端报错（给 ASR 重试分支判断）。
      const submitAndWait = async (): Promise<{ done: true; url: string } | { done: false; error: string }> => {
        const submitted = await workbenchJson<{ id?: string }>(`${workbenchBase}/api/workbench/jobs`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ task: input.task, model, inputs }),
        });
        if (!submitted.id) throw new Error("音频工作台没有受理任务。");
        const deadline = Date.now() + 600_000;
        while (Date.now() < deadline) {
          await new Promise(resolve => setTimeout(resolve, 1500));
          const remote = await workbenchJson<{
            status?: string; message?: string; artifacts?: Array<{ url?: string; kind?: string }>;
          }>(`${workbenchBase}/api/workbench/jobs/${submitted.id}`, undefined, 10_000);
          if (remote.message && remote.message !== job.message) job.message = remote.message;
          const status = remote.status ?? "";
          if (status === "done") {
            const audio = (remote.artifacts ?? []).find(item => item.kind === "audio" && item.url);
            if (!audio?.url) return { done: false, error: "任务完成了但没有音频产物。" };
            return { done: true, url: audio.url };
          }
          if (status === "error") return { done: false, error: remote.message || "音频工作台任务失败。" };
          if (status === "cancelled") throw new Error("音频工作台任务被取消了。");
        }
        throw new Error("等了 10 分钟还没合成完，先放弃；第一次用新模型要装载，可以再试一次。");
      };

      let attempt = await submitAndWait();
      // 旧工作台留下的孤儿 audiocpp_server 占着 8088，当前任务会报「外部 server 占用」：清掉重提一次。
      if (!attempt.done && attempt.error.includes("外部 server 占用") && workbench) {
        const cleaned = await workbench.sweepOrphanServers();
        if (cleaned > 0) {
          job.message = `清掉 ${cleaned} 个残留的旧模型服务，重新提交…`;
          attempt = await submitAndWait();
        }
      }
      // 克隆模型要参考原话而用户没给：用已装的 ASR 模型把参考音频听成文字，再原样重提一次。
      let asrNote = "";
      if (!attempt.done && input.task === "tts" && attempt.error.includes("参考文本") && voiceIdent && !refText.trim()) {
        const catalog = await workbenchJson<{ models?: Array<{ id?: string; task?: string; installed?: boolean }> }>(
          `${workbenchBase}/api/workbench/catalog`,
          undefined,
          8000,
        );
        const asrModel = (catalog.models ?? []).find(item => item.task === "asr" && item.installed && item.id);
        if (asrModel?.id) {
          job.message = `参考音频没带原话，正在用 ${asrModel.id} 识别…`;
          const asrSubmitted = await workbenchJson<{ id?: string }>(`${workbenchBase}/api/workbench/jobs`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ task: "asr", model: asrModel.id, inputs: { audio: voiceIdent } }),
          });
          if (asrSubmitted.id) {
            const asrDeadline = Date.now() + 300_000;
            while (Date.now() < asrDeadline) {
              await new Promise(resolve => setTimeout(resolve, 1500));
              const remote = await workbenchJson<{ status?: string; message?: string; text?: string }>(
                `${workbenchBase}/api/workbench/jobs/${asrSubmitted.id}`,
                undefined,
                10_000,
              );
              if (remote.message && remote.message !== job.message) job.message = remote.message;
              if (remote.status === "done" || remote.status === "error") {
                const transcript = String(remote.text ?? "").trim();
                if (remote.status === "done" && transcript) {
                  refText = transcript;
                  inputs.reference_text = transcript;
                  job.message = `识别到原话，正在重新克隆（${transcript.slice(0, 24)}…）`;
                  attempt = await submitAndWait();
                } else if (remote.status === "error") {
                  asrNote = `（自动识别失败：${remote.message ?? "没有报错信息"}）`;
                } else {
                  asrNote = "（自动识别没听出文字，参考原话需要人工补）";
                }
                break;
              }
              if (remote.status === "cancelled") break;
            }
          } else {
            asrNote = "（识别任务没有受理）";
          }
        } else {
          asrNote = "（音频工作台里还没装识别模型，装一个 qwen3-asr 就能自动补原话）";
        }
      }
      if (!attempt.done) throw new Error(asrNote ? `${attempt.error}${asrNote}` : attempt.error);
      const artifactUrl = attempt.url;

      job.message = "正在把合成结果落成音色卡…";
      const fileResponse = await fetch(`${workbenchBase}${artifactUrl}`, { signal: AbortSignal.timeout(60_000) });
      if (!fileResponse.ok) throw new Error(`取合成音频失败（HTTP ${fileResponse.status}）。`);
      const buffer = Buffer.from(await fileResponse.arrayBuffer());
      const mime = (fileResponse.headers.get("content-type") ?? "audio/wav").split(";")[0]?.trim() || "audio/wav";
      // preview（配音试听 / 音乐音效）：不落库，把音频 base64 回给前端播放。
      if (input.preview) {
        job.status = "done";
        job.message = "已生成";
        job.audioB64 = buffer.toString("base64");
        job.mime = mime;
        return;
      }
      const name = input.name.trim() || `工作台 ${new Date().toLocaleTimeString()}`;
      const voice = persistVoice(
        input.characterId,
        buffer,
        mime,
        ".wav",
        name,
        `音频工作台 · ${model}`,
        refText.trim(),
      );
      job.status = "done";
      job.message = "已生成";
      job.voice = voice;
      job.bytes = buffer.byteLength;
    } catch (cause) {
      job.status = "error";
      job.error = cause instanceof Error ? cause.message : String(cause);
      job.message = "";
    } finally {
      // 任务结果挂 10 分钟，前端拿完就够了；别让 Map 越积越大。
      setTimeout(() => workbenchVoiceJobs.delete(jobId), 600_000).unref?.();
    }
  }

  app.post("/api/voices/generate-audio", async (request, reply) => {
    const body = (request.body ?? {}) as {
      characterId?: unknown; text?: unknown; model?: unknown;
      refVoiceId?: unknown; refCatalogPath?: unknown; refCatalogText?: unknown;
      name?: unknown; language?: unknown; task?: unknown; preview?: unknown;
    };
    const characterId = String(body.characterId ?? "").trim();
    const text = String(body.text ?? "").trim();
    const rawTask = String(body.task ?? "tts");
    const task = WORKBENCH_TASKS.has(rawTask) ? rawTask : "tts";
    const preview = body.preview === true;
    const character = characterId
      ? db.prepare("SELECT id FROM characters WHERE id = ?").get(characterId) as { id: string } | undefined
      : undefined;
    // 无角色直出（Aixora 式任务页）：生成即试听即下载，不强制建角色；
    // 要落库保存必须挂角色——preview 不落库，所以无角色时只开放 preview。
    if (!character && !preview) return reply.code(400).send({ error: "直接生成只支持试听下载；要保存进角色音色库，请先选一个角色。" });
    if (characterId && !character) return reply.code(400).send({ error: "角色不存在。" });
    if (!text) return reply.code(400).send({ error: "要合成的台词不能为空。" });

    // 参考音：角色名下的音色（有角色时校验归属，无角色时只查存在），或素材中心「声音库」里的音频
    let refFile: string | null = null;
    let refText = "";
    const refVoiceId = String(body.refVoiceId ?? "").trim();
    const refCatalogPath = String(body.refCatalogPath ?? "").trim();
    const refCatalogText = String(body.refCatalogText ?? "").trim();
    if (refVoiceId) {
      const row = characterId
        ? db.prepare("SELECT * FROM character_voices WHERE id = ? AND character_id = ?").get(refVoiceId, characterId) as unknown as VoiceRow | undefined
        : db.prepare("SELECT * FROM character_voices WHERE id = ?").get(refVoiceId) as unknown as VoiceRow | undefined;
      if (!row) return reply.code(400).send({ error: "参考音色不存在。" });
      if (!row.file_path || !existsSync(row.file_path)) return reply.code(400).send({ error: "参考音色的音频文件已丢失。" });
      refFile = row.file_path;
      // 库里有原话就用原话；没有（比如工作台首轮的产物）允许调用方补一句，克隆模型必须拿到与音频一致的文本。
      refText = String(row.ref_text ?? "") || refCatalogText;
    } else if (refCatalogPath) {
      const file = resolveCatalogPath(catalogDir, "voices", refCatalogPath);
      if (!file) return reply.code(400).send({ error: "素材中心里找不到这条音频。" });
      refFile = file;
      refText = refCatalogText;
    }

    const jobId = `wb_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    workbenchVoiceJobs.set(jobId, { status: "queued", message: "排队中…" });
    void runWorkbenchVoice(jobId, {
      characterId,
      text,
      model: String(body.model ?? "").trim(),
      refFile,
      refText,
      name: String(body.name ?? "").slice(0, 80),
      language: String(body.language ?? "").trim(),
      task,
      preview,
    });
    return { jobId };
  });

  app.get<{ Params: { jobId: string } }>("/api/voices/generate-audio/:jobId", async (request, reply) => {
    const job = workbenchVoiceJobs.get(request.params.jobId);
    if (!job) return reply.code(404).send({ error: "任务不存在或已过期（结果只保留 10 分钟）。" });
    return job;
  });

  // ---- 人声 / 伴奏分离：把一段音频交给 Aixora 的 separation 任务，
  //      产物不落库，base64 回给前端试听下载。----
  interface SeparateStemJob {
    status: "queued" | "running" | "done" | "error";
    message: string;
    stems?: Array<{ name: string; b64: string; mime: string; bytes: number }>;
    error?: string;
  }
  const separateJobs = new Map<string, SeparateStemJob>();

  async function runSeparate(
    jobId: string,
    input: { buffer: Buffer; mime: string; fileName: string; model: string },
  ): Promise<void> {
    const job = separateJobs.get(jobId);
    if (!job) return;
    try {
      job.status = "running";
      job.message = "正在确认音频工作台在线…";
      if (!workbench) throw new Error("音频工作台没有注册（服务端配置问题）。");
      const online = await workbench.ensureOnline();
      if (!online.ok) throw new Error(online.error ?? "音频工作台没在运行。");

      let model = input.model;
      if (!model) {
        job.message = "正在挑一个已安装的分离模型…";
        const catalog = await workbenchJson<{ models?: Array<{ id?: string; task?: string; installed?: boolean }> }>(
          `${workbenchBase}/api/workbench/catalog`,
          undefined,
          8000,
        );
        const first = (catalog.models ?? []).find(item => item.task === "separation" && item.installed);
        if (!first?.id) {
          throw new Error("音频工作台里还没装分离模型：去「模型中心」的工具分类里装一个（比如 htdemucs 六轨分离，几十 MB）。");
        }
        model = first.id;
      }

      job.message = "正在上传待分离的音频…";
      const form = new FormData();
      form.append("file", new Blob([new Uint8Array(input.buffer)], { type: input.mime || "audio/wav" }), input.fileName || "input.wav");
      const uploaded = await workbenchJson<{ id?: string }>(`${workbenchBase}/api/workbench/uploads`, {
        method: "POST",
        body: form,
      }, 120_000);
      const uploadId = String(uploaded.id ?? "");
      if (!uploadId) throw new Error("音频工作台没有返回上传编号。");

      job.message = "正在提交分离任务…";
      const submitted = await workbenchJson<{ id?: string }>(`${workbenchBase}/api/workbench/jobs`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ task: "separation", model, inputs: { audio: uploadId } }),
      }, 30_000);
      const remoteId = String(submitted.id ?? "");
      if (!remoteId) throw new Error("音频工作台没有受理分离任务。");

      job.message = "分离中，这一步按音频长度可能要等一会儿…";
      const deadline = Date.now() + 600_000;
      let artifacts: Array<{ name?: string; url?: string; kind?: string }> = [];
      for (;;) {
        await new Promise(resolve => setTimeout(resolve, 1500));
        const remote = await workbenchJson<{
          status?: string; message?: string; artifacts?: Array<{ name?: string; url?: string; kind?: string }>;
        }>(`${workbenchBase}/api/workbench/jobs/${remoteId}`, undefined, 20_000);
        if (remote.message) job.message = remote.message;
        if (remote.status === "error") throw new Error(remote.message || "分离失败。");
        if (remote.status === "cancelled") throw new Error("任务被取消了。");
        if (remote.status === "done") {
          artifacts = (remote.artifacts ?? []).filter(item => (item.kind ?? "audio") === "audio" && item.url);
          break;
        }
        if (Date.now() > deadline) throw new Error("分离超时（等了 10 分钟）。");
      }
      if (!artifacts.length) throw new Error("分离完成但没有返回音轨。");

      job.message = "正在取回音轨…";
      const stems: Array<{ name: string; b64: string; mime: string; bytes: number }> = [];
      for (const artifact of artifacts) {
        const fileResponse = await fetch(`${workbenchBase}${artifact.url}`, { signal: AbortSignal.timeout(60_000) });
        if (!fileResponse.ok) throw new Error(`取音轨失败（HTTP ${fileResponse.status}）。`);
        const buffer = Buffer.from(await fileResponse.arrayBuffer());
        const mime = (fileResponse.headers.get("content-type") ?? "audio/wav").split(";")[0]?.trim() || "audio/wav";
        stems.push({
          name: artifact.name || `音轨 ${stems.length + 1}`,
          b64: buffer.toString("base64"),
          mime,
          bytes: buffer.byteLength,
        });
      }
      job.status = "done";
      job.message = `已分离出 ${stems.length} 条音轨`;
      job.stems = stems;
    } catch (cause) {
      job.status = "error";
      job.error = cause instanceof Error ? cause.message : String(cause);
      job.message = "";
    } finally {
      setTimeout(() => separateJobs.delete(jobId), 600_000).unref?.();
    }
  }

  app.post("/api/voices/separate", async (request, reply) => {
    const body = (request.body ?? {}) as { audioB64?: unknown; mime?: unknown; fileName?: unknown; model?: unknown };
    const audioB64 = String(body.audioB64 ?? "").trim();
    if (!audioB64) return reply.code(400).send({ error: "要分离的音频不能为空。" });
    const buffer = Buffer.from(audioB64, "base64");
    if (!buffer.byteLength) return reply.code(400).send({ error: "音频内容为空。" });
    if (buffer.byteLength > 100 * 1024 * 1024) return reply.code(400).send({ error: "音频太大（上限 100 MB）。" });
    const jobId = `sep_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    separateJobs.set(jobId, { status: "queued", message: "排队中…" });
    void runSeparate(jobId, {
      buffer,
      mime: String(body.mime ?? "audio/wav"),
      fileName: String(body.fileName ?? "input.wav").slice(0, 120),
      model: String(body.model ?? "").trim(),
    });
    return { jobId };
  });

  app.get<{ Params: { jobId: string } }>("/api/voices/separate/:jobId", async (request, reply) => {
    const job = separateJobs.get(request.params.jobId);
    if (!job) return reply.code(404).send({ error: "任务不存在或已过期（结果只保留 10 分钟）。" });
    return job;
  });

  app.post("/api/audio-service/parse", async (request, reply) => {
    const body = (request.body ?? {}) as { workflowApi?: unknown; workflow?: unknown };
    let workflow: unknown = body.workflowApi ?? body.workflow;
    if (typeof workflow === "string") {
      try {
        workflow = JSON.parse(workflow);
      } catch {
        return reply.code(400).send({ error: "工作流 JSON 解析失败" });
      }
    }
    const nodes = parseWorkflowNodes(workflow);
    if (nodes.length === 0) return reply.code(400).send({ error: "没有解析到可暴露的节点字段" });
    return { nodes };
  });

  app.put("/api/audio-service", async (request, reply) => {
    const body = (request.body ?? {}) as {
      provider?: unknown; baseUrl?: unknown; workflowApi?: unknown; workflow?: unknown; exposed?: unknown; enabled?: unknown;
    };
    const provider = String(body.provider ?? "comfyui") === "breeze" ? "breeze" : "comfyui";
    const now = Date.now();
    if (provider === "breeze") {
      const baseUrl = String(body.baseUrl ?? "").trim() || BREEZE_DEFAULT_BASE;
      if (!/^https?:\/\//i.test(baseUrl)) return reply.code(400).send({ error: "Breeze 服务地址要以 http:// 开头" });
      db.prepare(
        `INSERT INTO audio_service (id, provider, base_url, workflow_api, exposed, enabled, updated_at)
         VALUES (1, 'breeze', ?, '', '[]', ?, ?)
         ON CONFLICT(id) DO UPDATE SET provider = 'breeze', base_url = excluded.base_url,
           workflow_api = '', exposed = '[]', enabled = excluded.enabled, updated_at = excluded.updated_at`,
      ).run(baseUrl.replace(/\/+$/, ""), body.enabled === false ? 0 : 1, now);
      return readConfig(db);
    }
    let workflow: unknown = body.workflowApi ?? body.workflow;
    if (typeof workflow === "string") {
      try {
        workflow = JSON.parse(workflow);
      } catch {
        return reply.code(400).send({ error: "工作流 JSON 解析失败" });
      }
    }
    if (!workflow || typeof workflow !== "object") return reply.code(400).send({ error: "缺少工作流 JSON" });
    const nodes = parseWorkflowNodes(workflow);
    if (nodes.length === 0) return reply.code(400).send({ error: "工作流里没有可暴露的字段" });
    const allowed = new Map(nodes.map(node => [node.nodeId, new Set(node.fields)]));
    const exposedRaw = Array.isArray(body.exposed) ? (body.exposed as unknown[]) : [];
    const exposed: ExposedField[] = [];
    for (const item of exposedRaw) {
      if (!item || typeof item !== "object") return reply.code(400).send({ error: "暴露字段格式不正确" });
      const entry = item as { nodeId?: unknown; field?: unknown; alias?: unknown; positive?: unknown };
      const nodeId = String(entry.nodeId ?? "");
      const field = String(entry.field ?? "");
      if (!allowed.get(nodeId)?.has(field)) {
        return reply.code(400).send({ error: `工作流里没有节点 ${nodeId || "?"} 的字段 ${field || "?"}` });
      }
      exposed.push({
        nodeId,
        field,
        alias: String(entry.alias ?? "").slice(0, 40),
        positive: Boolean(entry.positive),
      });
    }
    db.prepare(
      `INSERT INTO audio_service (id, provider, base_url, workflow_api, exposed, enabled, updated_at)
       VALUES (1, 'comfyui', '', ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET provider = 'comfyui', base_url = '', workflow_api = excluded.workflow_api,
         exposed = excluded.exposed, enabled = excluded.enabled, updated_at = excluded.updated_at`,
    ).run(JSON.stringify(workflow), JSON.stringify(exposed), body.enabled === false ? 0 : 1, now);
    return readConfig(db);
  });

  /** 探测当前音频服务是否在线：breeze 查 /health，comfyui 查 /system_stats。 */
  app.get("/api/audio-service/probe", async () => {
    const config = readConfig(db);
    if (!config.configured) return { ok: false, provider: config.provider, detail: "尚未配置" };
    const target = config.provider === "breeze"
      ? `${(config.baseUrl || BREEZE_DEFAULT_BASE).replace(/\/+$/, "")}/health`
      : `${comfyBase}/system_stats`;
    try {
      const response = await fetch(target, { signal: AbortSignal.timeout(5000) });
      if (!response.ok) return { ok: false, provider: config.provider, detail: `HTTP ${response.status}`, target };
      const payload = (await response.json().catch(() => ({}))) as Record<string, unknown>;
      const detail = config.provider === "breeze"
        ? `${String(payload.engine ?? "breeze")}${payload.sample_rate ? ` · ${payload.sample_rate}Hz` : ""}`
        : `ComfyUI ${String((payload.system as { comfyui_version?: string } | undefined)?.comfyui_version ?? "")}`.trim();
      return { ok: payload.ok !== false, provider: config.provider, detail, target };
    } catch (cause) {
      return { ok: false, provider: config.provider, detail: (cause as Error).message, target };
    }
  });

  app.delete("/api/audio-service", async () => {
    db.prepare("DELETE FROM audio_service WHERE id = 1").run();
    return readConfig(db);
  });
}
