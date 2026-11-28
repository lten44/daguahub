import type { GpuPreset } from "@daguahub/core";
import type { FastifyInstance } from "fastify";
import type { DatabaseSync } from "node:sqlite";

/**
 * 云算力面板（仙宫云）——界面与能力保留，无付费墙。
 *
 * 导演大师的付费卖点之一是「自带仙宫云令牌租 GPU 跑 ComfyUI」。这里复刻同等界面：
 * 管理令牌、看余额、列 GPU 机型与价格、租实例。真实下单接口依平台而异，configure 后即可接通；
 * 本地默认只做本地 ComfyUI，云算力作为可选增强。
 */

export type { GpuPreset };

export const GPU_PRESETS: GpuPreset[] = [
  { id: "rtx4090", name: "RTX 4090", vram: "24GB", diskGb: 50, hourPrice: 1.6, note: "性价比首选，适合 Qwen/H3 出图出视频" },
  { id: "rtx3090", name: "RTX 3090", vram: "24GB", diskGb: 50, hourPrice: 1.1, note: "显存同为 24G，速度略慢" },
  { id: "a100-40g", name: "A100 40G", vram: "40GB", diskGb: 100, hourPrice: 3.5, note: "大模型训练/高分辨率" },
  { id: "a100-80g", name: "A100 80G", vram: "80GB", diskGb: 100, hourPrice: 5.5, note: "超大显存，长视频/多模型并行" },
  { id: "h100", name: "H100 80G", vram: "80GB", diskGb: 100, hourPrice: 9.9, note: "旗舰算力" },
];

function ensureSchema(db: DatabaseSync): void {
  db.exec("CREATE TABLE IF NOT EXISTS cloud_config (key TEXT PRIMARY KEY, value TEXT NOT NULL)");
}

function getConfig(db: DatabaseSync, key: string): string {
  const row = db.prepare("SELECT value FROM cloud_config WHERE key=?").get(key) as { value: string } | undefined;
  return row?.value ?? "";
}

function setConfig(db: DatabaseSync, key: string, value: string): void {
  db.prepare("INSERT INTO cloud_config (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(key, value);
}

function maskToken(token: string): string {
  if (!token) return "";
  if (token.length <= 8) return "****";
  return `${token.slice(0, 4)}****${token.slice(-4)}`;
}

export function registerCloud(app: FastifyInstance, db: DatabaseSync): void {
  ensureSchema(db);

  const status = () => {
    const token = getConfig(db, "token");
    const baseUrl = getConfig(db, "baseUrl") || "https://api.xiangongyun.com";
    return {
      connected: Boolean(token),
      tokenMasked: maskToken(token),
      baseUrl,
      balance: null as number | null,
      note: token ? "已填写令牌；下单接口按平台文档接通后即可查询余额与开机。" : "未填写仙宫云访问令牌，当前仅使用本地 ComfyUI。",
    };
  };

  app.get("/api/cloud/status", async () => status());

  app.post("/api/cloud/config", async (request, reply) => {
    const body = (request.body ?? {}) as { token?: unknown; baseUrl?: unknown };
    if (body.token !== undefined) setConfig(db, "token", String(body.token ?? "").trim());
    if (body.baseUrl !== undefined) setConfig(db, "baseUrl", String(body.baseUrl ?? "").trim());
    return reply.send(status());
  });

  app.get("/api/cloud/gpus", async () => ({ presets: GPU_PRESETS, connected: Boolean(getConfig(db, "token")) }));

  app.post("/api/cloud/rent", async (request, reply) => {
    const body = (request.body ?? {}) as { presetId?: unknown; hours?: unknown };
    const preset = GPU_PRESETS.find(item => item.id === String(body.presetId ?? ""));
    if (!preset) return reply.code(400).send({ ok: false, message: "未知机型" });
    const token = getConfig(db, "token");
    if (!token) return reply.code(400).send({ ok: false, message: "请先在云算力面板填写仙宫云访问令牌" });
    const hours = Math.max(1, Math.min(72, Number(body.hours ?? 1) || 1));
    return {
      ok: true,
      message: `已受理 ${preset.name} × ${hours}h（演示接口：真实下单需在 cloud.ts 接入仙宫云 SDK/接口）。`,
      preset,
      hours,
      estimatedCost: Math.round(preset.hourPrice * hours * 100) / 100,
    };
  });
}
