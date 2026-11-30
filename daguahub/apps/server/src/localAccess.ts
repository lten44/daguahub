import { randomBytes } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { DEV_HUB_PORT, hubPort } from "./runtimeIdentity.js";

// Existing command-line/MCP clients remain local, origin-less clients. Browser
// writes additionally require a short-lived, in-memory capability from this Hub.
export function registerLocalApiAccess(app: FastifyInstance): string[] {
  // 端口不再写死：本机接口只认「当前实际端口」，外加开发期 vite dev 的 5173。
  // 之前白名单里固定 8765/5173 的后果是——用户换成别的端口后，所有 /api/* 都被 403，
  // 界面只会报一堆看不懂的错误（GitHub issue #1）。
  const port = hubPort();
  const ports = port === DEV_HUB_PORT ? [port] : [port, DEV_HUB_PORT];
  const origins = ports.flatMap((item) => [
    `http://127.0.0.1:${item}`,
    `http://localhost:${item}`,
  ]);
  const hosts = new Set(ports.flatMap((item) => [`127.0.0.1:${item}`, `localhost:${item}`]));
  const allowed = new Set(origins);
  const token = randomBytes(32).toString("hex");
  app.addHook("onRequest", async (request, reply) => {
    if (!request.url.startsWith("/api/")) return;
    const origin = request.headers.origin;
    const fetchSite = request.headers["sec-fetch-site"];
    if ((origin !== undefined && !allowed.has(origin)) ||
        (!origin && (fetchSite === "cross-site" || fetchSite === "same-site"))) {
      return reply.code(403).send({ error: "仅允许工作台访问本机接口。" });
    }
    // Reject DNS rebinding and direct tunnel access to local APIs. The private
    // add-on's authenticated /mcp routes retain their own access contract.
    if (!hosts.has(request.headers.host ?? "")) {
      return reply.code(403).send({ error: "本机接口不接受该访问地址。" });
    }
    const browser = origin !== undefined || fetchSite !== undefined;
    const mutation = !["GET", "HEAD", "OPTIONS"].includes(request.method);
    if (browser && mutation && request.headers["x-daguahub-session"] !== token) {
      return reply.code(403).send({ code: "SESSION_REQUIRED", error: "工作台会话已失效，请重试。" });
    }
  });
  app.get("/api/session", async (_request, reply) => {
    return reply.header("Cache-Control", "no-store").send({ token });
  });
  return origins;
}
