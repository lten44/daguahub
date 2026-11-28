import Fastify from "fastify";
import cors from "@fastify/cors";
import { describe, expect, it } from "vitest";
import { registerLocalApiAccess } from "./localAccess.js";

describe("local API browser boundary", () => {
  it("blocks hostile reads, forms, preflights, opaque origins and DNS rebinding before handlers", async () => {
    const app = Fastify();
    const origins = registerLocalApiAccess(app);
    await app.register(cors, { origin: origins });
    let writes = 0;
    app.get("/api/jobs", async () => ({ private: true }));
    app.post("/api/change", async () => { writes += 1; return { ok: true }; });
    try {
      for (const origin of ["https://example.invalid", "null", "http://localhost:9999"]) {
        for (const method of ["GET", "POST", "OPTIONS"] as const) {
          const result = await app.inject({ method, url: method === "GET" ? "/api/jobs" : "/api/change",
            headers: { host: "127.0.0.1:8765", origin, "access-control-request-method": "POST" } });
          expect(result.statusCode).toBe(403);
          expect(result.headers["access-control-allow-origin"]).toBeUndefined();
        }
      }
      expect((await app.inject({ url: "/api/jobs", headers: { host: "evil.invalid:8765" } })).statusCode).toBe(403);
      expect((await app.inject({ url: "/api/session", headers: { host: "127.0.0.1:8765", "sec-fetch-site": "cross-site" } })).statusCode).toBe(403);
      const headers = { host: "127.0.0.1:8765", origin: "http://127.0.0.1:8765" };
      expect((await app.inject({ method: "POST", url: "/api/change", headers })).statusCode).toBe(403);
      const session = await app.inject({ url: "/api/session", headers });
      const token: string = session.json<{ token: string }>().token;
      expect(session.headers["cache-control"]).toBe("no-store");
      expect((await app.inject({ method: "POST", url: "/api/change", headers: { ...headers, "x-daguahub-session": token } })).statusCode).toBe(200);
      expect(writes).toBe(1);
      // Existing local non-browser integrations continue to work.
      expect((await app.inject({ method: "POST", url: "/api/change", headers: { host: "127.0.0.1:8765" } })).statusCode).toBe(200);
    } finally { await app.close(); }
  });
});
