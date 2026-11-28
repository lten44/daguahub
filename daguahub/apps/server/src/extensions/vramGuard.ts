import type { VramQueue, VramStatus } from "@daguahub/core";
import type { FastifyInstance } from "fastify";

/**
 * 显存守护：ComfyUI 把模型常驻在显存里，跑完一整条流水线也不会自己放手，
 * 12G 卡很容易只剩几百兆，别的程序就开始卡。
 *
 * 这里做两件事：
 * 1) 手动：`POST /api/comfy/free` 立刻让 ComfyUI 卸载模型并释放显存缓存；
 * 2) 自动：每 `intervalMs` 看一眼——队列空、外部没有在跑的任务、距上次活动超过
 *    `idleMs`，就自动释放一次（同一个空闲期只放一次，避免反复打）。
 */

export interface VramGuardOptions {
  comfyUrl?: string;
  /** 空闲多久算「可以释放」，默认 5 分钟 */
  idleMs?: number;
  /** 巡检间隔，默认 60 秒 */
  intervalMs?: number;
  /** 关掉自动释放（仍可用手动接口） */
  enabled?: boolean;
  /** 外部还有活没干完时返回 true（例如 daguahub 自己的 job 队列还没跑完） */
  busy?: () => boolean;
}

export type { VramQueue };

export type { VramStatus };

interface Stats {
  reachable: boolean;
  device: string;
  usedMb: number;
  totalMb: number;
  freeMb: number;
}

const DEFAULT_BASE = "http://127.0.0.1:8188";
const clampInt = (value: number, min: number, max: number) => Math.min(max, Math.max(min, Math.round(value)));

function baseOf(options: VramGuardOptions): string {
  const raw = options.comfyUrl ?? process.env.DAGUAHUB_COMFY_URL ?? process.env.COMFY_URL ?? DEFAULT_BASE;
  return raw.replace(/\/+$/, "");
}

async function readStats(base: string): Promise<Stats> {
  try {
    const response = await fetch(`${base}/system_stats`, { signal: AbortSignal.timeout(4000) });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const raw = (await response.json()) as {
      devices?: { name?: string; vram_total?: number; vram_free?: number }[];
    };
    const device = raw.devices?.[0];
    if (!device) throw new Error("没有设备信息");
    const total = Number(device.vram_total ?? 0);
    const free = Number(device.vram_free ?? 0);
    return {
      reachable: true,
      device: String(device.name ?? "GPU"),
      totalMb: Math.round(total / 1024 / 1024),
      freeMb: Math.round(free / 1024 / 1024),
      usedMb: Math.max(0, Math.round((total - free) / 1024 / 1024)),
    };
  } catch {
    return { reachable: false, device: "", usedMb: 0, totalMb: 0, freeMb: 0 };
  }
}

async function readQueue(base: string): Promise<VramQueue> {
  try {
    const response = await fetch(`${base}/queue`, { signal: AbortSignal.timeout(4000) });
    if (!response.ok) return { running: 0, pending: 0 };
    const raw = (await response.json()) as { queue_running?: unknown[]; queue_pending?: unknown[] };
    return { running: raw.queue_running?.length ?? 0, pending: raw.queue_pending?.length ?? 0 };
  } catch {
    return { running: 0, pending: 0 };
  }
}

async function askFree(base: string): Promise<boolean> {
  try {
    const response = await fetch(`${base}/free`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ unload_models: true, free_memory: true }),
      signal: AbortSignal.timeout(15000),
    });
    return response.ok;
  } catch {
    return false;
  }
}

export function registerVramGuard(app: FastifyInstance, options: VramGuardOptions = {}) {
  const base = baseOf(options);
  const envOff = String(process.env.DAGUAHUB_VRAM_IDLE ?? "").toLowerCase();
  let enabled = options.enabled ?? !(envOff === "off" || envOff === "0" || envOff === "false");
  let idleMs = clampInt(options.idleMs ?? 5 * 60_000, 30_000, 6 * 60 * 60_000);
  const intervalMs = clampInt(options.intervalMs ?? 60_000, 15_000, 600_000);

  let lastActiveAt: number = Date.now();
  let lastFreedAt: number | null = null;
  let lastFreedMb = 0;
  let firedForIdle = false; // 同一个空闲期只放一次
  let timer: NodeJS.Timeout | null = null;
  let running = false;

  const busyNow = (queue: VramQueue) => queue.running > 0 || queue.pending > 0 || (options.busy?.() ?? false);

  async function snapshot(): Promise<VramStatus> {
    const [stats, queue] = await Promise.all([readStats(base), readQueue(base)]);
    const busy = busyNow(queue);
    if (busy) {
      lastActiveAt = Date.now();
      firedForIdle = false;
    }
    const idleSeconds = Math.max(0, Math.round((Date.now() - lastActiveAt) / 1000));
    let message = "ComfyUI 没在跑，显存是空的";
    if (!stats.reachable) message = "连不上 ComfyUI，暂时看不到显存";
    else if (busy) message = "有任务在跑，先不动显存";
    else if (!enabled) message = `自动释放已关，显存占用 ${stats.usedMb} MB`;
    else if (idleSeconds * 1000 >= idleMs) message = `空闲 ${Math.floor(idleSeconds / 60)} 分钟，会自动释放`;
    else message = `空闲 ${Math.floor(idleSeconds / 60)} 分 ${idleSeconds % 60} 秒，到 ${Math.floor(idleMs / 60000)} 分钟自动释放`;
    return {
      enabled,
      comfyUrl: base,
      reachable: stats.reachable,
      device: stats.device,
      vramUsedMb: stats.usedMb,
      vramTotalMb: stats.totalMb,
      vramFreeMb: stats.freeMb,
      queue,
      busy,
      idleSeconds,
      idleMs,
      lastActiveAt,
      lastFreedAt,
      lastFreedMb,
      message,
    };
  }

  async function freeNow(reason: string) {
    const before = await readStats(base);
    const ok = await askFree(base);
    // ComfyUI 释放是异步的，给它一点时间再读一次
    await new Promise(resolve => setTimeout(resolve, 600));
    const after = await readStats(base);
    if (ok) {
      lastFreedAt = Date.now();
      lastFreedMb = Math.max(0, before.usedMb - after.usedMb);
      lastActiveAt = Date.now();
    }
    app.log.info(
      { reason, ok, usedBeforeMb: before.usedMb, usedAfterMb: after.usedMb, freedMb: lastFreedMb },
      "vram guard: release",
    );
    return {
      ok,
      reason,
      usedBeforeMb: before.usedMb,
      usedAfterMb: after.usedMb,
      freedMb: lastFreedMb,
      status: await snapshot(),
    };
  }

  async function tick() {
    if (running) return;
    running = true;
    try {
      const queue = await readQueue(base);
      if (busyNow(queue)) {
        lastActiveAt = Date.now();
        firedForIdle = false;
        return;
      }
      if (!enabled || firedForIdle) return;
      if (Date.now() - lastActiveAt < idleMs) return;
      const stats = await readStats(base);
      firedForIdle = true;
      // 显存本来就很空就别折腾
      if (!stats.reachable || stats.usedMb < 512) return;
      await freeNow("idle");
    } catch (error) {
      app.log.warn({ err: error }, "vram guard: tick failed");
    } finally {
      running = false;
    }
  }

  app.get("/api/comfy/vram", async () => snapshot());

  app.post("/api/comfy/free", async (_request, reply) => {
    const result = await freeNow("manual");
    if (!result.ok) return reply.code(502).send({ error: "ComfyUI 没响应释放请求", ...result });
    return result;
  });

  app.patch("/api/comfy/vram", async (request, reply) => {
    const body = (request.body ?? {}) as { enabled?: unknown; idleMinutes?: unknown };
    if (body.enabled !== undefined) enabled = Boolean(body.enabled);
    if (body.idleMinutes !== undefined) {
      const minutes = Number(body.idleMinutes);
      if (!Number.isFinite(minutes)) return reply.code(400).send({ error: "idleMinutes 要是数字" });
      idleMs = clampInt(minutes * 60_000, 30_000, 6 * 60 * 60_000);
    }
    firedForIdle = false;
    return snapshot();
  });

  if (enabled) {
    timer = setInterval(() => void tick(), intervalMs);
    timer.unref?.();
  }

  return {
    status: snapshot,
    freeNow,
    tick,
    stop: () => {
      if (timer) clearInterval(timer);
      timer = null;
    },
  };
}
