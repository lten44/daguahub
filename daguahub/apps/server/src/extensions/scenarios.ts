import type { FastifyInstance } from "fastify";
import { activeProfile, readProfileFile, publicProfile } from "../rewriteProfiles.js";
import type { AudioBackendHandle } from "./audioBackend.js";

/** 视频字幕 / 翻译配音：代理 Aixora 的 scenario 子系统。
 *  前端只跟我们说话，Key 与 Aixora 地址都不出服务端。translate 时把
 *  设置页当前生效的文本模型配置塞进 request.llm（Aixora 侧会把 key 从日志里剔除）。 */

interface ScenarioOptions {
  workbench: AudioBackendHandle;
  rewriteSettingsPath: string;
}

const SCENARIO_PREFIX = "/api/workbench/scenarios";

function scenarioError(error: unknown): never {
  const anyError = error as { statusCode?: number; message?: string; detail?: string };
  if (anyError?.statusCode) throw anyError;
  const detail = anyError?.detail ?? anyError?.message ?? String(error);
  throw { statusCode: 502, message: `音频工作台通信失败：${String(detail).slice(0, 200)}` };
}

export function registerScenarios(app: FastifyInstance, options: ScenarioOptions): void {
  const workbench = options.workbench;
  const base = () => workbench.base.replace(/\/+$/, "") + SCENARIO_PREFIX;

  const scenarioJson = async <T>(path: string, init?: RequestInit, timeoutMs = 30_000): Promise<T> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(base() + path, {
        ...init,
        signal: controller.signal,
        headers: { "content-type": "application/json", ...(init?.headers ?? {}) },
      });
      const text = await response.text();
      const data = text ? JSON.parse(text) : {};
      if (!response.ok) {
        const detail = (data as { detail?: string }).detail ?? `HTTP ${response.status}`;
        throw { statusCode: response.status === 404 ? 404 : 502, message: String(detail).slice(0, 300) };
      }
      return data as T;
    } catch (error) {
      if ((error as { statusCode?: number })?.statusCode) throw error;
      const reason = error instanceof Error ? error.message : String(error);
      throw { statusCode: 502, message: `音频工作台通信失败：${reason}` };
    } finally {
      clearTimeout(timer);
    }
  };

  const currentLlm = (): { url: string; model: string; key: string } => {
    const profile = activeProfile(readProfileFile(options.rewriteSettingsPath));
    return {
      url: (profile.baseUrl ?? "").trim(),
      model: (profile.model ?? "").trim(),
      key: (profile.apiKey ?? "").trim(),
    };
  };

  /** Aixora 的 /capabilities 每次都要对 132 条目录逐条做磁盘扫描（catalog_by_id
   *  → catalog_models 全量重扫），实测一次 ~69 秒；这里做单飞 + 10 分钟缓存，
   *  首次慢、之后秒回，过期后先回旧值再后台刷新（stale-while-revalidate）。 */
  let capsCache: { at: number; data: Record<string, unknown> } | null = null;
  let capsInflight: Promise<Record<string, unknown>> | null = null;
  const CAPS_TTL_MS = 10 * 60 * 1000;

  const refreshCaps = (): Promise<Record<string, unknown>> => {
    if (!capsInflight) {
      capsInflight = scenarioJson<Record<string, unknown>>("/capabilities", undefined, 150_000)
        .then((data) => {
          capsCache = { at: Date.now(), data };
          return data;
        })
        .finally(() => {
          capsInflight = null;
        });
    }
    return capsInflight;
  };

  app.get("/api/video/capabilities", async () => {
    const llm = currentLlm();
    const llmReady = Boolean(llm.url && llm.model);
    if (capsCache) {
      if (Date.now() - capsCache.at >= CAPS_TTL_MS) {
        refreshCaps().catch(() => undefined);
      }
      return { ...capsCache.data, llmReady };
    }
    return { ...(await refreshCaps()), llmReady };
  });

  app.get("/api/video/projects", async () => {
    return await scenarioJson("/projects", undefined, 30_000);
  });

  app.get<{ Params: { id: string } }>("/api/video/projects/:id", async (request) => {
    return await scenarioJson(`/projects/${request.params.id}`, undefined, 30_000);
  });

  /** 新建项目：前端把视频读成 base64 传上来，服务端拼 multipart 转发给 Aixora。 */
  app.post<{
    Body: { fileB64: string; fileMime?: string; fileName: string; subtitleText?: string; name?: string; scenario?: string };
  }>("/api/video/projects", async (request) => {
    const body = request.body ?? {};
    const scenario = body.scenario === "dubbing" ? "dubbing" : "subtitles";
    if (!body.fileB64 || !body.fileName) throw { statusCode: 400, message: "缺少视频文件。" };
    const buffer = Buffer.from(body.fileB64, "base64");
    if (!buffer.byteLength) throw { statusCode: 400, message: "视频内容为空。" };
    const form = new FormData();
    form.append("file", new Blob([new Uint8Array(buffer)], { type: body.fileMime || "video/mp4" }), body.fileName);
    if (body.subtitleText) {
      form.append("subtitle", new Blob([body.subtitleText], { type: "text/plain" }), "subtitle.srt");
    }
    form.append("name", body.name ?? "");
    form.append("scenario", scenario);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 120_000);
    try {
      const response = await fetch(base() + "/projects", { method: "POST", body: form, signal: controller.signal });
      const text = await response.text();
      const data = text ? JSON.parse(text) : {};
      if (!response.ok) {
        const detail = (data as { detail?: string }).detail ?? `HTTP ${response.status}`;
        throw { statusCode: 502, message: String(detail).slice(0, 300) };
      }
      return data;
    } catch (error) {
      scenarioError(error);
    } finally {
      clearTimeout(timer);
    }
  });

  app.patch<{ Params: { id: string } }>("/api/video/projects/:id", async (request) => {
    return await scenarioJson(`/projects/${request.params.id}`, {
      method: "PATCH",
      body: JSON.stringify(request.body ?? {}),
    }, 60_000);
  });

  /** 提交流水线任务：recognize / translate / synthesize / mix / export / export_subtitles。
   *  translate 时注入当前生效的文本模型配置（Key 只在服务端停留，不回传前端）。 */
  app.post<{ Params: { id: string }; Body: { action?: string; revision?: number; options?: Record<string, unknown> } }>(
    "/api/video/projects/:id/actions",
    async (request) => {
      const body = { ...(request.body ?? {}) } as Record<string, unknown>;
      const action = String(body.action ?? "");
      if (!action) throw { statusCode: 400, message: "缺少任务操作。" };
      if (action === "translate") {
        const llm = currentLlm();
        if (!llm.url || !llm.model) {
          throw { statusCode: 400, message: "还没配置翻译用的大语言模型：去「设置 · 文本模型」添加并启用一个 API。" };
        }
        body.llm = llm;
      }
      return await scenarioJson(`/projects/${request.params.id}/actions`, {
        method: "POST",
        body: JSON.stringify(body),
      }, 30_000);
    },
  );

  app.get<{ Params: { id: string } }>("/api/video/jobs/:id", async (request) => {
    return await scenarioJson(`/jobs/${request.params.id}`, undefined, 20_000);
  });

  app.post<{ Params: { id: string } }>("/api/video/jobs/:id/cancel", async (request) => {
    return await scenarioJson(`/jobs/${request.params.id}/cancel`, { method: "POST", body: "{}" }, 20_000);
  });

  /** 文件代理：白名单 scenario 路径，前端把 project JSON 里的相对 url 换成这个。 */
  app.get<{ Querystring: { path?: string } }>("/api/audio/proxy", async (request, reply) => {
    const target = String(request.query?.path ?? "");
    if (!target.startsWith("/api/workbench/scenarios/")) {
      throw { statusCode: 400, message: "路径不在允许范围内。" };
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 60_000);
    try {
      const response = await fetch(workbench.base.replace(/\/+$/, "") + target, { signal: controller.signal });
      if (!response.ok || !response.body) {
        throw { statusCode: 502, message: `取文件失败：HTTP ${response.status}` };
      }
      reply.header("content-type", response.headers.get("content-type") ?? "application/octet-stream");
      reply.header("cache-control", "no-store");
      return response.body;
    } catch (error) {
      if ((error as { statusCode?: number })?.statusCode) throw error;
      const reason = error instanceof Error ? error.message : String(error);
      throw { statusCode: 502, message: `取文件失败：${reason}` };
    } finally {
      clearTimeout(timer);
    }
  });

  app.log.info("scenarios: video subtitle & dubbing proxy registered");
}
