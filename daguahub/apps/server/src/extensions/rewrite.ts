import type { StoredRewriteSettings } from "@daguahub/core";
import type { FastifyInstance } from "fastify";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import { homedir } from "node:os";
import path from "node:path";
import {
  activeProfile,
  newId as newProfileId,
  publicProfile,
  readProfileFile,
  writeProfileFile,
  type RewriteProfile,
} from "../rewriteProfiles.js";

/**
 * 文本模型（改写 / 扩写 / 视觉拉片）配置域：档案 CRUD、连通测试、规则清单、Ollama 托管、/api/rewrite 代理。
 * 单一事实来源是 data/rewrite-settings.json 的 activeProfile —— 这里不再保留一份平铺字段的读写实现，
 * 所有读取都走 rewriteProfiles.activeProfile()。
 */

/** 当前生效配置的四个字段；等价于 RewriteProfile 去掉 id/name，避免再抄一份字段定义。 */
export type { StoredRewriteSettings };

export function readRewriteSettings(settingsPath: string): StoredRewriteSettings {
  const active = activeProfile(readProfileFile(settingsPath));
  return {
    apiKey: active.apiKey,
    baseUrl: active.baseUrl,
    model: active.model,
    proxy: active.proxy,
  };
}

/** 本地/局域网 OpenAI 兼容服务（如 Ollama、LM Studio）不需要 API Key，也不应走系统代理。 */
export function isLocalAiBase(url: string): boolean {
  try {
    const host = new URL(url).hostname;
    return host === "127.0.0.1" || host === "localhost" || host === "0.0.0.0" || host === "::1";
  } catch {
    return /^(127\.0\.0\.1|localhost)/i.test(url.replace(/^https?:\/\//i, ""));
  }
}

export interface RewriteOptions {
  /** data/rewrite-settings.json */
  settingsPath: string;
  /** packages/prompts/qwen-image-2.1（规则与提示词正文） */
  promptsDir: string;
  /** 模型根：Ollama 模型目录跟随它，不写死开发机路径 */
  modelsRoot: string;
}

const OLLAMA_BASE = "http://127.0.0.1:11434";

export function registerRewrite(app: FastifyInstance, options: RewriteOptions): void {
  const settingsPath = options.settingsPath;
  const promptsDir = options.promptsDir;
  const modelsRoot = options.modelsRoot;
  const readSettings = () => readRewriteSettings(settingsPath);

  const OLLAMA_MODELS_DIR =
    process.env.OLLAMA_MODELS || path.join(path.dirname(modelsRoot), "ollama");

  const rulesPath = path.join(promptsDir, "rules.json");

  async function readRules(): Promise<
    { id: string; name: string; file: string; mode: string; description: string }[]
  > {
    return JSON.parse(await readFile(rulesPath, "utf8"));
  }

  app.get("/api/rewrite/settings", async () => {
    const settings = readSettings();
    const apiKey = settings.apiKey ?? process.env.DEEPSEEK_API_KEY ?? "";
    const baseUrl =
      settings.baseUrl ??
      process.env.DEEPSEEK_BASE_URL ??
      "https://api.deepseek.com/v1";
    return {
      hasKey: Boolean(apiKey),
      baseUrl,
      model: settings.model ?? process.env.DEEPSEEK_MODEL ?? "deepseek-flash",
      proxy: settings.proxy ?? "",
      local: isLocalAiBase(baseUrl),
    };
  });

  /** 多配置档案列表（不含 Key 明文）。 */
  app.get("/api/rewrite/profiles", async () => {
    const file = readProfileFile(settingsPath);
    return {
      activeId: (file.profiles.find((p) => p.id === file.activeId) ?? file.profiles[0])?.id ?? "",
      profiles: file.profiles.map(publicProfile),
    };
  });

  /** 新建或更新一个配置档案：带 id 更新，不带 id 新建。apiKey 留空表示保持原值。 */
  app.post<{
    Body: { id?: string; name?: string; baseUrl?: string; model?: string; apiKey?: string; proxy?: string };
  }>("/api/rewrite/profiles", async (request) => {
    const body = request.body ?? {};
    if (typeof body.baseUrl !== "string" || !body.baseUrl.trim()) throw { statusCode: 400, message: "Base URL 不能为空。" };
    if (typeof body.model !== "string" || !body.model.trim()) throw { statusCode: 400, message: "模型名不能为空。" };
    const file = readProfileFile(settingsPath);
    let profile: RewriteProfile;
    if (body.id && file.profiles.some((p) => p.id === body.id)) {
      profile = file.profiles.find((p) => p.id === body.id)!;
      if (typeof body.name === "string" && body.name.trim()) profile.name = body.name.trim().slice(0, 60);
      profile.baseUrl = body.baseUrl.trim();
      profile.model = body.model.trim();
      if (typeof body.proxy === "string") profile.proxy = body.proxy.trim() || undefined;
      if (typeof body.apiKey === "string" && body.apiKey.trim()) profile.apiKey = body.apiKey.trim();
    } else {
      profile = {
        id: newProfileId(),
        name: (typeof body.name === "string" && body.name.trim() ? body.name.trim() : `配置 ${file.profiles.length + 1}`).slice(0, 60),
        baseUrl: body.baseUrl.trim(),
        model: body.model.trim(),
        proxy: typeof body.proxy === "string" && body.proxy.trim() ? body.proxy.trim() : undefined,
        apiKey: typeof body.apiKey === "string" && body.apiKey.trim() ? body.apiKey.trim() : undefined,
      };
      file.profiles.push(profile);
      file.activeId = profile.id;
    }
    writeProfileFile(settingsPath, file);
    return { ok: true, id: profile.id, activeId: file.activeId, profiles: file.profiles.map(publicProfile) };
  });

  app.post<{ Body: { id: string } }>("/api/rewrite/profiles/activate", async (request) => {
    const id = String(request.body?.id ?? "");
    const file = readProfileFile(settingsPath);
    if (!file.profiles.some((p) => p.id === id)) throw { statusCode: 404, message: "配置不存在。" };
    file.activeId = id;
    writeProfileFile(settingsPath, file);
    return { ok: true, activeId: id, profiles: file.profiles.map(publicProfile) };
  });

  app.post<{ Params: { id: string } }>("/api/rewrite/profiles/:id/delete", async (request) => {
    const id = String(request.params?.id ?? "");
    const file = readProfileFile(settingsPath);
    const rest = file.profiles.filter((p) => p.id !== id);
    if (rest.length === file.profiles.length) throw { statusCode: 404, message: "配置不存在。" };
    if (!rest.length) throw { statusCode: 400, message: "至少保留一个配置。" };
    file.profiles = rest;
    if (file.activeId === id) file.activeId = rest[0].id;
    writeProfileFile(settingsPath, file);
    return { ok: true, activeId: file.activeId, profiles: rest.map(publicProfile) };
  });

  /** 真实连通测试：用该配置发一条 8 token 的 /chat/completions，返回延迟与回复片段。 */
  app.post<{ Body: { id?: string } }>("/api/rewrite/test", async (request) => {
    const id = String(request.body?.id ?? "");
    const file = readProfileFile(settingsPath);
    const profile = id ? file.profiles.find((p) => p.id === id) : activeProfile(file);
    if (!profile) throw { statusCode: 404, message: "配置不存在。" };
    const baseUrl = (profile.baseUrl ?? "").trim();
    const model = (profile.model ?? "").trim();
    if (!baseUrl || !model) throw { statusCode: 400, message: "Base URL 与模型名都要填。" };
    const started = Date.now();
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 30_000);
      const headers: Record<string, string> = { "content-type": "application/json" };
      const apiKey = profile.apiKey ?? process.env.DEEPSEEK_API_KEY ?? "";
      if (apiKey) headers.authorization = `Bearer ${apiKey}`;
      const response = await fetch(`${baseUrl.replace(/\/+$/, "")}/chat/completions`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          model,
          stream: false,
          max_tokens: 8,
          messages: [{ role: "user", content: "回复两个字：在线" }],
        }),
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!response.ok) {
        const text = (await response.text()).slice(0, 200);
        throw { statusCode: 502, message: `接口返回 HTTP ${response.status}${text ? "：" + text : ""}` };
      }
      const data = (await response.json()) as { choices?: Array<{ message?: { content?: string } }> };
      const reply = String(data.choices?.[0]?.message?.content ?? "").trim();
      return { ok: true, latencyMs: Date.now() - started, reply: reply.slice(0, 40) };
    } catch (error) {
      if ((error as { statusCode?: number })?.statusCode) throw error;
      const reason = error instanceof Error ? error.message : String(error);
      throw { statusCode: 502, message: `连接失败：${reason}` };
    }
  });

  app.post<{
    Body: { apiKey?: string; baseUrl?: string; model?: string; proxy?: string };
  }>("/api/rewrite/settings", async (request) => {
    const body = request.body ?? {};
    const file = readProfileFile(settingsPath);
    const profile = activeProfile(file);
    if (typeof body.baseUrl === "string" && body.baseUrl.trim()) profile.baseUrl = body.baseUrl.trim();
    if (typeof body.model === "string" && body.model.trim()) profile.model = body.model.trim();
    if (typeof body.apiKey === "string" && body.apiKey.trim()) profile.apiKey = body.apiKey.trim();
    if (typeof body.proxy === "string") profile.proxy = body.proxy.trim() || undefined;
    writeProfileFile(settingsPath, file);
    return {
      ok: true,
      hasKey: Boolean(profile.apiKey ?? process.env.DEEPSEEK_API_KEY),
      baseUrl: profile.baseUrl ?? process.env.DEEPSEEK_BASE_URL ?? "https://api.deepseek.com/v1",
      model: profile.model ?? process.env.DEEPSEEK_MODEL ?? "deepseek-flash",
    };
  });

  app.get("/api/rewrite/rules", async () => ({ rules: await readRules() }));

  async function ollamaStatus(): Promise<{ running: boolean; models: string[] }> {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 1500);
      const res = await fetch(`${OLLAMA_BASE}/api/tags`, {
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!res.ok) return { running: false, models: [] };
      const data = (await res.json()) as { models?: Array<{ name?: string }> };
      return {
        running: true,
        models: (data.models ?? [])
          .map((item) => String(item.name ?? ""))
          .filter(Boolean),
      };
    } catch {
      return { running: false, models: [] };
    }
  }

  function resolveOllamaExe(): string {
    // Ollama 默认装用户级；LOCALAPPDATA 缺失时按家目录推，不写死账号名。
    const candidates = [
      path.join(process.env.LOCALAPPDATA ?? path.join(homedir(), "AppData", "Local"), "Programs", "Ollama", "ollama.exe"),
      path.join(process.env.ProgramFiles ?? "", "Ollama", "ollama.exe"),
    ];
    for (const candidate of candidates) {
      try {
        if (candidate && existsSync(candidate)) return candidate;
      } catch {
        /* ignore */
      }
    }
    return "ollama";
  }

  app.get("/api/rewrite/ollama", async () => ollamaStatus());

  app.post("/api/rewrite/ollama/start", async (_request, reply) => {
    const before = await ollamaStatus();
    if (before.running) return { ...before, started: false };
    try {
      const child = spawn(resolveOllamaExe(), ["serve"], {
        detached: true,
        stdio: "ignore",
        windowsHide: true,
        env: { ...process.env, OLLAMA_MODELS: OLLAMA_MODELS_DIR },
      });
      child.unref();
    } catch (error) {
      return reply
        .code(500)
        .send({ error: `启动 Ollama 失败：${String(error)}` });
    }
    for (let i = 0; i < 24; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 500));
      const status = await ollamaStatus();
      if (status.running) return { ...status, started: true };
    }
    return reply
      .code(504)
      .send({ error: "Ollama 未在 12 秒内就绪，请稍后重试或手动启动。" });
  });

  app.post<{ Body: { prompt?: string; ruleId?: string } }>(
    "/api/rewrite",
    async (request, reply) => {
      const prompt = String(request.body?.prompt ?? "").trim();
      const ruleId = String(request.body?.ruleId ?? "qwen-t2i");
      if (!prompt) return reply.code(400).send({ error: "prompt is required" });
      if (prompt.length > 8000) {
        return reply.code(413).send({ error: "prompt is too long" });
      }
      const rules = await readRules().catch(() => []);
      const rule = rules.find((item) => item.id === ruleId);
      if (!rule) return reply.code(404).send({ error: `unknown rule: ${ruleId}` });

      const saved = readSettings();
      const baseUrl = (
        saved.baseUrl ??
        process.env.DEEPSEEK_BASE_URL ??
        "https://api.deepseek.com/v1"
      ).replace(/\/+$/, "");
      const local = isLocalAiBase(baseUrl);
      const apiKey = saved.apiKey ?? process.env.DEEPSEEK_API_KEY;
      if (!apiKey && !local) {
        return reply.code(501).send({
          error: "AI 扩写 API Key 未设置。请在扩写窗口的 API 设置里填写（本地模型可留空）。",
        });
      }
      const systemPrompt = await readFile(path.join(promptsDir, rule.file), "utf8");
      const model = saved.model ?? process.env.DEEPSEEK_MODEL ?? "deepseek-flash";
      try {
        const res = await fetch(`${baseUrl}/chat/completions`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
          },
          body: JSON.stringify({
            model,
            messages: [
              { role: "system", content: systemPrompt },
              { role: "user", content: prompt },
            ],
            temperature: 1.0,
            max_tokens: 2200,
          }),
          signal: AbortSignal.timeout(120_000),
        });
        if (!res.ok) {
          const detail = await res.text().catch(() => "");
          return reply.code(res.status).send({
            error: `DeepSeek HTTP ${res.status}`,
            detail: detail.slice(0, 4000),
          });
        }
        const data = (await res.json()) as {
          choices?: { message?: { content?: string } }[];
          usage?: unknown;
        };
        const text = data.choices?.[0]?.message?.content?.trim();
        if (!text) {
          return reply.code(502).send({ error: "DeepSeek returned an empty result" });
        }
        return { text, ruleId, model, usage: data.usage };
      } catch (error) {
        return reply.code(502).send({ error: String(error) });
      }
    },
  );
}
