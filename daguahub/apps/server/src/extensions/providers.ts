import type { ProviderKind, PublicProvider, ProviderTemplate, VendorPreset } from "@daguahub/core";
import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import type { DatabaseSync } from "node:sqlite";

/**
 * 模型提供商注册表。
 *
 * 目标：本地 ComfyUI 作为默认生成后端保留，同时把「接入网络 / 云端 API」的界面与能力保留下来。
 * 用户可在此登记任意 OpenAI 兼容 / MiniMax / 自定义端点，密钥只存服务端，列表接口只回掩码。
 * 该功能是导演大师「模型配置」的等价能力，自用不做任何付费闸口。
 */

export type { ProviderKind };

export interface ProviderRow {
  id: string;
  name: string;
  kind: ProviderKind;
  base_url: string;
  api_key: string;
  model: string;
  extra: string;
  enabled: number;
  created_at: number;
  updated_at: number;
}

export type { PublicProvider };

export type { ProviderTemplate };

export const PROVIDER_TEMPLATES: ProviderTemplate[] = [
  { kind: "comfyui", label: "本地 ComfyUI", baseUrl: "http://127.0.0.1:8188", model: "", hint: "本机 ComfyUI，无需密钥；视频/图像按工作流生成。" },
  { kind: "openai", label: "OpenAI 兼容", baseUrl: "https://api.openai.com/v1", model: "gpt-4o-mini", hint: "任意 OpenAI 兼容网关（官方、硅基流动、DeepSeek、OneAPI 等），填 baseUrl + 密钥 + 模型名。" },
  { kind: "minimax", label: "MiniMax", baseUrl: "https://api.minimax.chat/v1", model: "MiniMax-Text-01", hint: "MiniMax 文本/多模态；视频走 Hailuo 系列。" },
  { kind: "custom", label: "自定义端点", baseUrl: "", model: "", hint: "自填 baseUrl / 模型；用于私有网关或本地 vLLM/Ollama 兼容层。" },
];

const KIND_SET = new Set<ProviderKind>(["comfyui", "openai", "minimax", "custom"]);

/** 常见云厂商预设：点一下自动填 baseUrl / 模型，用户只需补 API Key。 */
export type { VendorPreset };

export const VENDOR_PRESETS: VendorPreset[] = [
  {
    id: "openai",
    label: "OpenAI",
    kind: "openai",
    baseUrl: "https://api.openai.com/v1",
    model: "gpt-4o-mini",
    models: ["gpt-4o-mini", "gpt-4o", "gpt-4.1-mini", "o4-mini"],
    keyHint: "sk-…（platform.openai.com 创建）",
  },
  {
    id: "deepseek",
    label: "DeepSeek",
    kind: "openai",
    baseUrl: "https://api.deepseek.com/v1",
    model: "deepseek-chat",
    models: ["deepseek-chat", "deepseek-reasoner"],
    keyHint: "sk-…（platform.deepseek.com）",
    note: "中文写作性价比高，长剧本友好。",
  },
  {
    id: "moonshot",
    label: "Kimi 月之暗面",
    kind: "openai",
    baseUrl: "https://api.moonshot.cn/v1",
    model: "moonshot-v1-8k",
    models: ["moonshot-v1-8k", "moonshot-v1-32k", "moonshot-v1-128k", "kimi-latest"],
    keyHint: "sk-…（platform.moonshot.cn）",
  },
  {
    id: "zhipu",
    label: "智谱 GLM",
    kind: "openai",
    baseUrl: "https://open.bigmodel.cn/api/paas/v4",
    model: "glm-4-flash",
    models: ["glm-4-flash", "glm-4-plus", "glm-4-air", "glm-z1-flash"],
    keyHint: "…（open.bigmodel.cn 的 API Key，注意不是密钥 ID）",
  },
  {
    id: "dashscope",
    label: "通义千问",
    kind: "openai",
    baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    model: "qwen-plus",
    models: ["qwen-plus", "qwen-max", "qwen-turbo", "qwen2.5-72b-instruct"],
    keyHint: "sk-…（bailian.console.aliyun.com）",
    note: "阿里百炼的 OpenAI 兼容模式。",
  },
  {
    id: "ark",
    label: "火山方舟 豆包",
    kind: "openai",
    baseUrl: "https://ark.cn-beijing.volces.com/api/v3",
    model: "doubao-1-5-pro-32k-250115",
    models: ["doubao-1-5-pro-32k-250115", "doubao-1-5-lite-32k-250115", "ep-2024…（推理接入点 ID）"],
    keyHint: "…（火山引擎控制台 → API Key）",
    note: "多数模型要填“推理接入点 ep-…”作为模型名。",
  },
  {
    id: "siliconflow",
    label: "硅基流动",
    kind: "openai",
    baseUrl: "https://api.siliconflow.cn/v1",
    model: "deepseek-ai/DeepSeek-V3",
    models: ["deepseek-ai/DeepSeek-V3", "Qwen/Qwen2.5-72B-Instruct", "Qwen/Qwen2.5-7B-Instruct"],
    keyHint: "sk-…（cloud.siliconflow.cn）",
    note: "国产聚合，注册常送额度。",
  },
  {
    id: "openrouter",
    label: "OpenRouter",
    kind: "openai",
    baseUrl: "https://openrouter.ai/api/v1",
    model: "openai/gpt-4o-mini",
    models: ["openai/gpt-4o-mini", "anthropic/claude-3.5-sonnet", "google/gemini-2.0-flash-001"],
    keyHint: "sk-or-v1-…（openrouter.ai/keys）",
    note: "一个 key 通吃多家；模型名带厂商前缀。",
  },
  {
    id: "groq",
    label: "Groq",
    kind: "openai",
    baseUrl: "https://api.groq.com/openai/v1",
    model: "llama-3.3-70b-versatile",
    models: ["llama-3.3-70b-versatile", "llama-3.1-8b-instant", "qwen-2.5-32b"],
    keyHint: "gsk_…（console.groq.com）",
    note: "推理极快，适合批量跑分集。",
  },
  {
    id: "xai",
    label: "xAI Grok",
    kind: "openai",
    baseUrl: "https://api.x.ai/v1",
    model: "grok-2-latest",
    models: ["grok-2-latest", "grok-beta"],
    keyHint: "xai-…（console.x.ai）",
  },
  {
    id: "minimax",
    label: "MiniMax",
    kind: "minimax",
    baseUrl: "https://api.minimaxi.com/v1",
    model: "MiniMax-Text-01",
    models: ["MiniMax-Text-01", "abab6.5s-chat"],
    keyHint: "…（platform.minimaxi.com，需与 GroupId 配对）",
  },
  {
    id: "sensenova",
    label: "商汤 日日新",
    kind: "openai",
    baseUrl: "https://api.sensenova.cn/compatible-mode/v1",
    model: "SenseChat-5",
    models: ["SenseChat-5", "SenseChat-Turbo"],
    keyHint: "…（console.sensenova.cn）",
  },
  {
    id: "ollama",
    label: "本地 Ollama",
    kind: "openai",
    baseUrl: "http://127.0.0.1:11434/v1",
    model: "qwen2.5:7b",
    models: ["qwen2.5:7b", "qwen2.5:14b", "llama3.1:8b"],
    keyHint: "本地服务，Key 随便填（如 ollama）",
    note: "先 `ollama serve` 并 `ollama pull` 过模型。",
    local: true,
  },
  {
    id: "lmstudio",
    label: "本地 LM Studio",
    kind: "openai",
    baseUrl: "http://127.0.0.1:1234/v1",
    model: "local-model",
    models: ["local-model"],
    keyHint: "本地服务，Key 可留空",
    note: "LM Studio 打开 Local Server 后使用。",
    local: true,
  },
  {
    id: "custom",
    label: "自定义 / 中转",
    kind: "custom",
    baseUrl: "",
    model: "",
    models: [],
    keyHint: "按你的中转站要求",
    note: "填自己的 OpenAI 兼容地址（一般以 /v1 结尾）。",
  },
];

function ensureSchema(db: DatabaseSync): void {
  db.exec(`CREATE TABLE IF NOT EXISTS model_providers (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    kind TEXT NOT NULL,
    base_url TEXT NOT NULL DEFAULT '',
    api_key TEXT NOT NULL DEFAULT '',
    model TEXT NOT NULL DEFAULT '',
    extra TEXT NOT NULL DEFAULT '{}',
    enabled INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`);
}

function parseExtra(raw: string): Record<string, unknown> {
  try {
    const value = JSON.parse(raw);
    return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function toPublic(row: ProviderRow): PublicProvider {
  return {
    id: row.id,
    name: row.name,
    kind: row.kind,
    baseUrl: row.base_url,
    hasKey: Boolean(row.api_key),
    model: row.model,
    extra: parseExtra(row.extra),
    enabled: Boolean(row.enabled),
    updatedAt: row.updated_at,
  };
}

function listRows(db: DatabaseSync): ProviderRow[] {
  return db.prepare("SELECT * FROM model_providers ORDER BY created_at ASC").all() as unknown as ProviderRow[];
}

function seedDefault(db: DatabaseSync, comfyUrl: string): void {
  const count = db.prepare("SELECT COUNT(*) AS n FROM model_providers").get() as { n: number } | undefined;
  if ((count?.n ?? 0) > 0) return;
  const now = Date.now();
  db.prepare(
    "INSERT INTO model_providers (id, name, kind, base_url, api_key, model, extra, enabled, created_at, updated_at)" +
      " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
  ).run(randomUUID(), "本地 ComfyUI", "comfyui", comfyUrl || "http://127.0.0.1:8188", "", "", JSON.stringify({ active: true }), 1, now, now);
}

/** 当前生效的 ComfyUI 生成后端：优先 extra.active=true 的 comfyui 提供商，否则第一个启用的 comfyui。 */
export function resolveActiveComfy(db: DatabaseSync): { id: string; name: string; baseUrl: string } | null {
  const rows = listRows(db).filter(row => row.kind === "comfyui" && row.enabled);
  if (rows.length === 0) return null;
  const active = rows.find(row => parseExtra(row.extra).active === true) ?? rows[0];
  return { id: active.id, name: active.name, baseUrl: active.base_url };
}

interface UpsertBody {
  name?: unknown;
  kind?: unknown;
  baseUrl?: unknown;
  apiKey?: unknown;
  model?: unknown;
  extra?: unknown;
  enabled?: unknown;
}

function normalizeBody(body: UpsertBody | undefined): {
  name: string;
  kind: ProviderKind;
  baseUrl: string;
  apiKey: string | undefined;
  model: string;
  extra: string;
  enabled: number;
} {
  const name = String(body?.name ?? "").trim();
  const kind = String(body?.kind ?? "custom") as ProviderKind;
  if (!name) throw new Error("name is required");
  if (!KIND_SET.has(kind)) throw new Error("invalid kind");
  const extra = body?.extra && typeof body.extra === "object" ? JSON.stringify(body.extra) : "{}";
  return {
    name,
    kind,
    baseUrl: String(body?.baseUrl ?? "").trim(),
    apiKey: body?.apiKey === undefined ? undefined : String(body.apiKey ?? "").trim(),
    model: String(body?.model ?? "").trim(),
    extra,
    enabled: body?.enabled === false ? 0 : 1,
  };
}

/** 轻量连通性测试：ComfyUI 探 /system_stats，其余按 OpenAI 兼容探 /models。4 秒超时。 */
async function probe(baseUrl: string, kind: ProviderKind, apiKey: string): Promise<{ ok: boolean; status: number | null; message: string }> {
  if (!baseUrl) return { ok: false, status: null, message: "未填写 baseUrl" };
  const url = kind === "comfyui" ? `${baseUrl.replace(/\/$/, "")}/system_stats` : `${baseUrl.replace(/\/$/, "")}/models`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4000);
  try {
    const headers: Record<string, string> = {};
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
    const res = await fetch(url, { method: "GET", headers, signal: controller.signal });
    if (res.ok) return { ok: true, status: res.status, message: "连通正常" };
    if (res.status === 401 || res.status === 403) return { ok: false, status: res.status, message: "已连通但鉴权失败（检查密钥）" };
    return { ok: false, status: res.status, message: `端点返回 HTTP ${res.status}` };
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return { ok: false, status: null, message: /abort/i.test(reason) ? "连接超时" : `连接失败：${reason}` };
  } finally {
    clearTimeout(timer);
  }
}

export function registerProviders(
  app: FastifyInstance,
  db: DatabaseSync,
  options: { comfyUrl?: string; onActivateComfy?: (url: string) => void },
): void {
  ensureSchema(db);
  seedDefault(db, options.comfyUrl ?? "");

  // 启动即应用持久化的 ComfyUI 生成后端（若有自定义地址，覆盖 env 默认）。
  const boot = resolveActiveComfy(db);
  if (boot && options.onActivateComfy) options.onActivateComfy(boot.baseUrl);

  app.get("/api/generation/backend", async () => {
    const active = resolveActiveComfy(db);
    return {
      kind: "comfyui",
      connectedToProvider: Boolean(active),
      providerId: active?.id ?? null,
      providerName: active?.name ?? null,
      baseUrl: active?.baseUrl ?? "",
      note: active
        ? "图像/视频生成走此 ComfyUI 提供商。切换提供商后对后续任务生效。"
        : "尚未配置启用的 ComfyUI 提供商，将回退到环境变量 COMFY_URL / 默认地址。",
    };
  });

  app.get("/api/providers", async () => ({
    providers: listRows(db).map(toPublic),
    templates: PROVIDER_TEMPLATES,
    vendors: VENDOR_PRESETS,
  }));

  app.post("/api/providers", async (request, reply) => {
    try {
      const data = normalizeBody(request.body as UpsertBody);
      const now = Date.now();
      const id = randomUUID();
      db.prepare(
        "INSERT INTO model_providers (id, name, kind, base_url, api_key, model, extra, enabled, created_at, updated_at)" +
          " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      ).run(id, data.name, data.kind, data.baseUrl, data.apiKey ?? "", data.model, data.extra, data.enabled, now, now);
      return { provider: toPublic(listRows(db).find(row => row.id === id) as ProviderRow) };
    } catch (error) {
      return reply.code(400).send({ error: error instanceof Error ? error.message : String(error) });
    }
  });

  app.put("/api/providers/:id", async (request, reply) => {
    const { id } = request.params as { id: string };
    const existing = listRows(db).find(row => row.id === id);
    if (!existing) return reply.code(404).send({ error: "provider not found" });
    try {
      const data = normalizeBody({ ...(request.body as UpsertBody), kind: (request.body as UpsertBody)?.kind ?? existing.kind });
      // apiKey 省略时保留原密钥
      const apiKey = data.apiKey === undefined ? existing.api_key : data.apiKey;
      db.prepare(
        "UPDATE model_providers SET name=?, kind=?, base_url=?, api_key=?, model=?, extra=?, enabled=?, updated_at=? WHERE id=?",
      ).run(data.name, data.kind, data.baseUrl, apiKey, data.model, data.extra, data.enabled, Date.now(), id);
      return { provider: toPublic(listRows(db).find(row => row.id === id) as ProviderRow) };
    } catch (error) {
      return reply.code(400).send({ error: error instanceof Error ? error.message : String(error) });
    }
  });

  app.delete("/api/providers/:id", async (request, reply) => {
    const { id } = request.params as { id: string };
    db.prepare("DELETE FROM model_providers WHERE id=?").run(id);
    return { ok: true };
  });

  app.post("/api/providers/:id/activate", async (request, reply) => {
    const { id } = request.params as { id: string };
    const row = listRows(db).find(item => item.id === id);
    if (!row) return reply.code(404).send({ error: "provider not found" });
    if (row.kind !== "comfyui") return reply.code(400).send({ error: "只有 ComfyUI 提供商可作为图像/视频生成后端" });
    if (!row.enabled) return reply.code(400).send({ error: "该提供商已停用，请先启用" });
    // 只保留一个 active：先清空所有 comfyui 的 active，再给当前置 true
    for (const item of listRows(db).filter(r => r.kind === "comfyui")) {
      const extra = parseExtra(item.extra);
      if (extra.active) {
        extra.active = false;
        db.prepare("UPDATE model_providers SET extra=?, updated_at=? WHERE id=?").run(JSON.stringify(extra), Date.now(), item.id);
      }
    }
    const extra = parseExtra(row.extra);
    extra.active = true;
    db.prepare("UPDATE model_providers SET extra=?, updated_at=? WHERE id=?").run(JSON.stringify(extra), Date.now(), id);
    if (options.onActivateComfy) options.onActivateComfy(row.base_url);
    return { ok: true, backend: { kind: "comfyui", providerId: row.id, providerName: row.name, baseUrl: row.base_url } };
  });

  /** 拉取某个 OpenAI 兼容端点的模型列表（可用草稿地址/密钥，不必先保存）。 */
  app.post("/api/providers/discover", async (request, reply) => {
    const body = (request.body ?? {}) as { providerId?: unknown; baseUrl?: unknown; apiKey?: unknown; kind?: unknown };
    const providerId = String(body.providerId ?? "").trim();
    const row = providerId ? listRows(db).find(item => item.id === providerId) : undefined;
    const kind = (row?.kind ?? String(body.kind ?? "custom")) as ProviderKind;
    const baseUrl = (String(body.baseUrl ?? "").trim() || row?.base_url || "").replace(/\/+$/, "");
    const apiKey = String(body.apiKey ?? "").trim() || row?.api_key || "";
    if (!baseUrl) return reply.code(400).send({ error: "先填写 Base URL" });
    if (kind === "comfyui") {
      return reply.code(400).send({ error: "ComfyUI 提供商没有模型列表；图像/视频后端请用「测试连接」" });
    }

    const url = `${baseUrl}/models`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    try {
      const headers: Record<string, string> = { accept: "application/json" };
      if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
      const res = await fetch(url, { method: "GET", headers, signal: controller.signal });
      const text = await res.text().catch(() => "");
      if (!res.ok) {
        const hint = res.status === 401 || res.status === 403
          ? "鉴权失败：检查 API Key"
          : text.slice(0, 200) || `HTTP ${res.status}`;
        return reply.code(502).send({ error: `拉取模型失败（${res.status}）：${hint}` });
      }
      const payload = JSON.parse(text) as { data?: { id?: unknown }[]; models?: { name?: unknown }[] };
      const ids = (payload.data ?? []).map(item => String(item.id ?? "").trim()).filter(Boolean);
      const names = (payload.models ?? []).map(item => String(item.name ?? "").trim()).filter(Boolean);
      const models = [...new Set([...ids, ...names])].sort((a, b) => a.localeCompare(b));
      if (models.length === 0) return reply.code(502).send({ error: "端点返回了空列表，可能不支持 /models" });
      return { models, count: models.length, source: url };
    } catch (cause) {
      const reason = cause instanceof Error ? cause.message : String(cause);
      return reply.code(502).send({ error: /abort/i.test(reason) ? "拉取模型超时（12 秒）" : `拉取模型失败：${reason}` });
    } finally {
      clearTimeout(timer);
    }
  });

  app.post("/api/providers/:id/test", async (request, reply) => {
    const { id } = request.params as { id: string };
    const row = listRows(db).find(item => item.id === id);
    if (!row) return reply.code(404).send({ error: "provider not found" });
    return probe(row.base_url, row.kind, row.api_key);
  });

  /**
   * 换模型后的真实体检：用该提供商当前的 model 发一次 1 token 的对话。
   * 只有真的能出字才算通——/models 能列出来不代表这个模型可用。
   */
  app.post("/api/providers/:id/ping", async (request, reply) => {
    const { id } = request.params as { id: string };
    const row = findProviderRow(db, id);
    if (!row) return reply.code(404).send({ error: "provider not found" });
    if (row.kind === "comfyui") return reply.code(400).send({ error: "ComfyUI 是图像/视频后端，用「测试连接」探 system_stats" });
    if (!row.model.trim()) return reply.code(400).send({ error: "还没选模型，先选一个再测" });

    const base = row.base_url.replace(/\/+$/, "");
    const started = Date.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 45000);
    try {
      const headers: Record<string, string> = { "content-type": "application/json", accept: "application/json" };
      if (row.api_key) headers.Authorization = `Bearer ${row.api_key}`;
      const res = await fetch(`${base}/chat/completions`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          model: row.model,
          messages: [{ role: "user", content: "ping" }],
          max_tokens: 1,
          stream: false,
        }),
        signal: controller.signal,
      });
      const ms = Date.now() - started;
      if (!res.ok) {
        const detail = await res.text().catch(() => "");
        return { ok: false, model: row.model, ms, status: res.status, message: `模型 ${row.model} 不可用（HTTP ${res.status}）`, detail: detail.slice(0, 400) };
      }
      const payload = (await res.json().catch(() => null)) as { choices?: { message?: { content?: string } }[] } | null;
      const text = payload?.choices?.[0]?.message?.content ?? "";
      return { ok: true, model: row.model, ms, message: `模型 ${row.model} 可用（${ms}ms）`, sample: String(text).slice(0, 40) };
    } catch (error) {
      const ms = Date.now() - started;
      const message = error instanceof Error ? error.message : String(error);
      return { ok: false, model: row.model, ms, message: `连不上 ${base}：${message}` };
    } finally {
      clearTimeout(timer);
    }
  });
}

export function hasProvidersTable(db: DatabaseSync): boolean {
  const row = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='model_providers'").get();
  return Boolean(row);
}

/** 供其他模块（如技能运行）取某条提供商（含密钥）。 */
export function findProviderRow(db: DatabaseSync, id: string): ProviderRow | undefined {
  return (db.prepare("SELECT * FROM model_providers WHERE id=?").get(id) as ProviderRow | undefined) ?? undefined;
}
