import { describe, it, expect } from "vitest";
import Fastify from "fastify";
import { registerSecurityHeaders } from "./securityHeaders.js";

async function build(enabled?: boolean, connectSources?: string[]) {
  const app = Fastify();
  registerSecurityHeaders(app, enabled === undefined && connectSources === undefined
    ? {}
    : { ...(enabled === undefined ? {} : { enabled }), ...(connectSources === undefined ? {} : { connectSources }) });
  app.get("/", async (_request, reply) => {
    return reply.type("text/html; charset=utf-8").send("<!doctype html><title>t</title>");
  });
  app.get("/api/ping", async (_request, reply) => {
    return reply.header("Vary", "Accept-Encoding").send({ ok: true });
  });
  app.get("/api/blob", async (_request, reply) => {
    return reply.type("image/png").send(Buffer.from([137, 80, 78, 71]));
  });
  return app;
}

describe("security headers", () => {
  it("hardens the document while leaving api responses cache-safe", async () => {
    const app = await build();
    try {
      const doc = await app.inject({ method: "GET", url: "/" });
      expect(doc.statusCode).toBe(200);
      expect(doc.headers["x-content-type-options"]).toBe("nosniff");
      expect(doc.headers["referrer-policy"]).toBe("strict-origin-when-cross-origin");
      expect(doc.headers["x-frame-options"]).toBe("DENY");
      expect(doc.headers["cross-origin-opener-policy"]).toBe("same-origin-allow-popups");
      expect(String(doc.headers["permissions-policy"])).toContain("camera=()");
      expect(String(doc.headers["permissions-policy"])).toContain("microphone=()");
      const csp = String(doc.headers["content-security-policy"]);
      expect(csp).toContain("script-src 'self'");
      expect(csp).toContain("object-src 'none'");
      expect(csp).toContain("base-uri 'none'");
      expect(csp).toContain("frame-ancestors 'none'");
      expect(csp).toContain("connect-src 'self' http://127.0.0.1:*");
      // 同源之外的远程脚本来源一律不出现。
      expect(csp).not.toContain("script-src 'self' https:");
      expect(doc.headers["cross-origin-resource-policy"]).toBeUndefined();

      const api = await app.inject({ method: "GET", url: "/api/ping" });
      expect(api.headers["cross-origin-resource-policy"]).toBe("same-origin");
      expect(String(api.headers.vary)).toBe("Accept-Encoding, Sec-Fetch-Site, Sec-Fetch-Mode, Sec-Fetch-Dest");
      expect(api.headers["content-security-policy"]).toBeUndefined();
      expect(api.headers["x-frame-options"]).toBeUndefined();

      const image = await app.inject({ method: "GET", url: "/api/blob" });
      expect(image.headers["cross-origin-resource-policy"]).toBe("same-origin");
      expect(String(image.headers.vary)).toBe("Sec-Fetch-Site, Sec-Fetch-Mode, Sec-Fetch-Dest");
      expect(image.headers["content-security-policy"]).toBeUndefined();
    } finally {
      await app.close();
    }
  });

  it("lets a deployment widen connect-src for lan or cloud sidecars", async () => {
    const app = await build(undefined, ["http://192.168.1.5:7861", "https://api.example.com"]);
    try {
      const doc = await app.inject({ method: "GET", url: "/" });
      const csp = String(doc.headers["content-security-policy"]);
      expect(csp).toContain("connect-src 'self' http://127.0.0.1:* http://localhost:* ws://127.0.0.1:* ws://localhost:* http://192.168.1.5:7861 https://api.example.com");
      // 脚本来源不因逃生阀而放宽。
      expect(csp).toContain("script-src 'self'");
      expect(csp).not.toMatch(/script-src[^;]*https:/);
    } finally {
      await app.close();
    }
  });

  it("can be switched off for compatibility triage", async () => {    const app = await build(false);
    try {
      const doc = await app.inject({ method: "GET", url: "/" });
      expect(doc.headers["content-security-policy"]).toBeUndefined();
      expect(doc.headers["x-content-type-options"]).toBeUndefined();
      const api = await app.inject({ method: "GET", url: "/api/ping" });
      expect(api.headers["cross-origin-resource-policy"]).toBeUndefined();
      expect(String(api.headers.vary)).toBe("Accept-Encoding");
    } finally {
      await app.close();
    }
  });
});
