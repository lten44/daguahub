import { randomUUID } from "node:crypto";

/**
 * 端口与进程身份的**唯一事实来源**。
 *
 * 历史问题（见 GitHub issue #1）：端口号曾经被当成编译期常量抄在 6 个地方
 * （index.ts 白名单、localAccess CORS/Host、studioRender/studioTaskKinds 的 inject host、
 * mcp.ts 的 HUB_URL），导致「换个端口就必死」，而白名单又把「端口冲突」伪装成
 * 「服务没起来」，用户只能空等 90 秒。
 *
 * 现在的规则：
 *   - 只在这里解析 DAGUAHUB_PORT，其它模块一律 import 本文件取端口；
 *   - 接受 1024–65535 的任意整数（5173 作为开发端口自然在范围内）；
 *   - 非法值直接在启动时抛错，错误信息带上「实际值」和「来源」，不再只说一句
 *     「仅支持 8765 或 5173」。
 */

export const DEFAULT_HUB_PORT = 8765;
/** 开发验收端口，只用于 vite dev；仅作文档语义，解析上不做特殊处理。 */
export const DEV_HUB_PORT = 5173;
export const MIN_HUB_PORT = 1024;
export const MAX_HUB_PORT = 65535;

export interface HubPortResolution {
  port: number;
  /** 这个值是怎么来的，写进错误信息和日志，便于用户自查。 */
  source: string;
  raw: string | undefined;
}

export function resolveHubPort(env: NodeJS.ProcessEnv = process.env): HubPortResolution {
  const raw = (env.DAGUAHUB_PORT ?? "").trim();
  if (!raw) return { port: DEFAULT_HUB_PORT, source: "默认值", raw: undefined };
  const port = Number(raw);
  if (!Number.isInteger(port) || port < MIN_HUB_PORT || port > MAX_HUB_PORT) {
    throw new Error(
      `DAGUAHUB_PORT 的值无效：实际值 "${raw}"，来源 环境变量 DAGUAHUB_PORT；` +
        `只接受 ${MIN_HUB_PORT}–${MAX_HUB_PORT} 之间的整数。`,
    );
  }
  return { port, source: "环境变量 DAGUAHUB_PORT", raw };
}

let cached: HubPortResolution | null = null;

/** 当前进程实际使用的端口（首次调用时解析并缓存）。 */
export function hubPort(env: NodeJS.ProcessEnv = process.env): number {
  cached ??= resolveHubPort(env);
  return cached.port;
}

export function hubResolution(): HubPortResolution {
  cached ??= resolveHubPort();
  return cached;
}

export function hubOrigin(port: number = hubPort()): string {
  return `http://127.0.0.1:${port}`;
}

/** Fastify inject 时伪造的 Host 头：必须和真实监听端口一致，否则被本机访问校验挡成 403。 */
export function hubHostHeader(port: number = hubPort()): string {
  return `127.0.0.1:${port}`;
}

/**
 * 进程身份。桌面端 spawn 时注入 DAGUAHUB_BOOT_ID；`/api/health` 原样回显，
 * 桌面端据此确认「回答我的是我刚拉起的那个进程」，而不是占了同一端口的别人。
 */
export const HUB_BOOT_ID = (process.env.DAGUAHUB_BOOT_ID ?? "").trim() || randomUUID();
export const HUB_STARTED_AT = new Date().toISOString();
