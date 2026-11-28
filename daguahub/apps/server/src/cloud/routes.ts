// 云端模型的 HTTP 面：配置管理 + 模型清单 + 提交/轮询。
//
// 路由前缀全部是 /api/cloud/*，**不碰任何已有 URL**（本地 ComfyUI 那条路一字未动）。
// 前端 api 层在 modelId 以 `cloud:` 开头时改走这里，对画布暴露同样的 JobSnapshot 形状。
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { cancelCloudJob, cloudJobSnapshot, getCloudJob, listCloudJobs, submitCloudJob } from "./jobs.js";
import { CloudError } from "./protocols.js";
import {
  cloudConfigPath,
  findTemplate,
  providerFromTemplate,
  publicProvider,
  readCloudStore,
  templateList,
  writeCloudStore,
} from "./store.js";
import { cloudModelKey, parseCloudModelKey, type CloudProviderConfig } from "./types.js";

export interface CloudOptions {
  /** dataDir：cloud-providers.json 落这里。 */
  dataDir: string;
  /** library/generated：云端产物落这里，和本地 ComfyUI 同一个目录。 */
  outputDir: string;
  /** 相对路径 → 对外 URL。由 index.ts 传入，保证和库路由用的是同一个拼法。 */
  toUrl: (relative: string) => string;
}

const modelSchema = z.object({
  id: z.string(),
  label: z.string().default(""),
  kind: z.enum(["image", "video"]).default("image"),
  protocol: z.enum(["openai-images", "openai-images-edit", "ark-video"]).default("openai-images"),
  params: z.record(z.string(), z.unknown()).optional(),
});

const providerSchema = z.object({
  id: z.string().min(1).regex(/^[a-z0-9][a-z0-9_-]*$/i, "provider id 只能用字母数字、下划线和短横线"),
  name: z.string().min(1).default(""),
  baseUrl: z.string().min(1),
  apiKey: z.string().optional(),
  enabled: z.boolean().default(true),
  models: z.array(modelSchema).default([]),
});

export function registerCloud(app: FastifyInstance, options: CloudOptions): void {
  const file = cloudConfigPath(options.dataDir);
  const store = () => readCloudStore(file);

  const findProvider = (id: string): CloudProviderConfig | undefined =>
    store().providers.find((item) => item.id === id);

  /** 保存整份配置：只覆盖同名 id，其它 provider 原样保留。 */
  const saveProvider = (provider: CloudProviderConfig) => {
    const current = store();
    const index = current.providers.findIndex((item) => item.id === provider.id);
    if (index >= 0) current.providers[index] = provider;
    else current.providers.push(provider);
    writeCloudStore(file, current);
    return provider;
  };

  app.get("/api/cloud/providers", async () => {
    const current = store();
    return {
      templates: templateList(),
      providers: current.providers.map(publicProvider),
      configPath: file,
    };
  });

  // 保存一个 provider：给 templateId 就按模板建，给完整对象就按对象存。
  app.post("/api/cloud/providers", async (request, reply) => {
    const body = request.body as { templateId?: string } | undefined;
    if (body && typeof body.templateId === "string") {
      const template = findTemplate(body.templateId);
      if (!template) return reply.code(404).send({ error: `没有这个模板：${body.templateId}` });
      const existing = findProvider(template.id);
      // 模板已经配过就不要覆盖用户填的 key：只补缺失字段。
      const provider = existing
        ? { ...existing, name: existing.name || template.name, baseUrl: existing.baseUrl || template.baseUrl, models: existing.models.length ? existing.models : template.models }
        : providerFromTemplate(template);
      return { provider: publicProvider(saveProvider(provider)) };
    }
    const parsed = providerSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: "provider 配置不完整", issues: parsed.error.issues.map((issue) => issue.message) });
    }
    const previous = findProvider(parsed.data.id);
    // apiKey 传空串表示「不动原来的 key」：设置页不回显明文，用户不改就不会丢。
    const apiKey = parsed.data.apiKey === undefined || parsed.data.apiKey === "" ? previous?.apiKey ?? "" : parsed.data.apiKey;
    return { provider: publicProvider(saveProvider({ ...parsed.data, apiKey })) };
  });

  app.delete("/api/cloud/providers/:id", async (request, reply) => {
    const { id } = request.params as { id: string };
    const current = store();
    const next = current.providers.filter((item) => item.id !== id);
    if (next.length === current.providers.length) return reply.code(404).send({ error: `没有这个 provider：${id}` });
    writeCloudStore(file, { providers: next });
    return { ok: true, removed: id };
  });

  // 连通测试：打 GET {base}/models。不花生成费用，能验证 baseUrl 与 key 两件事。
  app.post("/api/cloud/providers/:id/test", async (request, reply) => {
    const { id } = request.params as { id: string };
    const provider = findProvider(id);
    if (!provider) return reply.code(404).send({ error: `没有这个 provider：${id}` });
    const key = (provider.apiKey ?? "").trim();
    if (!key) return reply.code(400).send({ error: "还没填 API Key", ok: false });
    const started = Date.now();
    try {
      const res = await fetch(`${provider.baseUrl.replace(/\/+$/, "")}/models`, {
        headers: { Authorization: `Bearer ${key}` },
        signal: AbortSignal.timeout(15000),
      });
      const text = await res.text().catch(() => "");
      if (!res.ok) {
        return reply.code(200).send({
          ok: false,
          status: res.status,
          ms: Date.now() - started,
          detail: text.slice(0, 300),
          hint: res.status === 401 || res.status === 403 ? "Key 无效或没有权限" : "接口地址可能不对（要填到 /v1 为止）",
        });
      }
      let models: string[] = [];
      try {
        const parsed = JSON.parse(text) as { data?: { id?: string }[] };
        models = (parsed.data ?? []).map((item) => item.id ?? "").filter(Boolean).slice(0, 40);
      } catch {
        /* 有些兼容实现不回 JSON 列表，只要能 200 就算通 */
      }
      return { ok: true, status: res.status, ms: Date.now() - started, models };
    } catch (error) {
      const message = (error as Error)?.message || String(error);
      return reply.code(200).send({ ok: false, status: 0, ms: Date.now() - started, detail: message, hint: "连不上：检查网络、代理或 baseUrl" });
    }
  });

  // 模型清单：只列「启用 + 有 key + 模型名非空」的，避免下拉里出现点了就报错的项。
  app.get("/api/cloud/models", async () => {
    const current = store();
    const models = current.providers
      .filter((provider) => provider.enabled && (provider.apiKey ?? "").trim())
      .flatMap((provider) =>
        provider.models
          .filter((model) => model.id.trim())
          .map((model) => ({
            id: cloudModelKey(provider.id, model.id),
            name: model.label || model.id,
            provider: "cloud" as const,
            providerName: provider.name,
            kind: model.kind,
            available: true,
            tagline: `${provider.name} · 网络 API`,
            modes: [model.kind === "video" ? "t2v" : "t2i"],
          })),
      );
    return { models };
  });

  const generateSchema = z.object({
    model: z.string().min(1),
    prompt: z.string().min(1),
    width: z.number().optional(),
    height: z.number().optional(),
    n: z.number().optional(),
    referenceImages: z.array(z.string()).optional(),
  });

  app.post("/api/cloud/generate", async (request, reply) => {
    const parsed = generateSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "参数不完整：需要 model 与 prompt" });
    const target = parseCloudModelKey(parsed.data.model);
    if (!target) return reply.code(400).send({ error: `不是云端模型 id：${parsed.data.model}` });
    const provider = findProvider(target.providerId);
    if (!provider) return reply.code(404).send({ error: `没有配置 provider：${target.providerId}` });
    if (!provider.enabled) return reply.code(400).send({ error: `${provider.name} 已停用` });
    const model = provider.models.find((item) => item.id === target.modelId);
    if (!model) return reply.code(404).send({ error: `${provider.name} 里没有模型 ${target.modelId}` });
    if (!(provider.apiKey ?? "").trim()) return reply.code(400).send({ error: `${provider.name} 还没填 API Key` });

    const job = submitCloudJob({
      provider,
      model,
      prompt: parsed.data.prompt,
      width: parsed.data.width,
      height: parsed.data.height,
      n: parsed.data.n,
      referenceImages: parsed.data.referenceImages,
      outputDir: options.outputDir,
      toUrl: options.toUrl,
    });
    return { job: cloudJobSnapshot(job) };
  });

  app.get("/api/cloud/jobs/:id", async (request, reply) => {
    const { id } = request.params as { id: string };
    const job = getCloudJob(id);
    if (!job) return reply.code(404).send({ error: `没有这个云端任务：${id}` });
    return { job: cloudJobSnapshot(job) };
  });

  app.post("/api/cloud/jobs/:id/cancel", async (request, reply) => {
    const { id } = request.params as { id: string };
    const job = cancelCloudJob(id);
    if (!job) return reply.code(404).send({ error: `没有这个云端任务：${id}` });
    return { job: cloudJobSnapshot(job) };
  });

  app.get("/api/cloud/jobs", async () => {
    const all = listCloudJobs();
    return { jobs: all.map(cloudJobSnapshot), active: all.filter((job) => !job.finishedAt).length };
  });
}

export { CloudError };
