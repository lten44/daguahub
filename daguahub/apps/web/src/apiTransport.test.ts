import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => { vi.unstubAllGlobals(); });
describe("browser API session", () => {
  it("adds a session to multipart and JSON writes and refreshes once after a Hub restart", async () => {
    vi.resetModules();
    const fetch = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ token: "old" })))
      .mockResolvedValueOnce(new Response(JSON.stringify({ code: "SESSION_REQUIRED" }), { status: 403 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ token: "new" })))
      .mockResolvedValueOnce(new Response("{}"))
      .mockResolvedValueOnce(new Response("{}"));
    vi.stubGlobal("fetch", fetch);
    const { apiFetch } = await import("./apiTransport");
    const form = new FormData();
    form.append("file", "test");
    expect((await apiFetch("/api/upload", { method: "POST", body: form })).status).toBe(200);
    expect(new Headers(fetch.mock.calls[1][1]?.headers).get("x-daguahub-session")).toBe("old");
    expect(new Headers(fetch.mock.calls[3][1]?.headers).get("x-daguahub-session")).toBe("new");
    expect(fetch.mock.calls[3][1]?.body).toBe(form);
    await apiFetch("/api/canvas", { method: "PUT", headers: { "Content-Type": "application/json" }, body: "{}" });
    expect(new Headers(fetch.mock.calls[4][1]?.headers).get("content-type")).toBe("application/json");
    expect(fetch).toHaveBeenCalledTimes(5);
  });
  it("does not retry unrelated forbidden mutations", async () => {
    vi.resetModules();
    const fetch = vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({ token: "token" })))
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: "denied" }), { status: 403 }));
    vi.stubGlobal("fetch", fetch);
    const { apiFetch } = await import("./apiTransport");
    expect((await apiFetch("/api/write", { method: "POST" })).status).toBe(403);
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});
