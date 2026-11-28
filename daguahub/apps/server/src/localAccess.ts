import { randomBytes } from "node:crypto";
import type { FastifyInstance } from "fastify";

// Existing command-line/MCP clients remain local, origin-less clients. Browser
// writes additionally require a short-lived, in-memory capability from this Hub.
export function registerLocalApiAccess(app: FastifyInstance): string[] {
  const origins = ["http://127.0.0.1:8765", "http://localhost:8765",
    "http://127.0.0.1:5173", "http://localhost:5173"];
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
    if (!["127.0.0.1:8765", "localhost:8765", "127.0.0.1:5173", "localhost:5173"]
      .includes(request.headers.host ?? "")) {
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
