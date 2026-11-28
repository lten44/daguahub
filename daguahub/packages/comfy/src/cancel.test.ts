import { afterEach, describe, expect, it, vi } from "vitest";
import { ComfyClient } from "./index.js";

const queue = (running = false) => new Response(JSON.stringify({ queue_running: running ? [[0, "job"]] : [], queue_pending: running ? [] : [[0, "job"]] }));
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });
describe("confirmed cancellation", () => {
  it("rejects queue deletion errors", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(queue()).mockResolvedValueOnce(new Response("failed", { status: 500 })));
    await expect(new ComfyClient("http://test").cancelPrompt("job")).rejects.toThrow("HTTP 500");
  });
  it("rejects interrupt errors", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(queue(true)).mockResolvedValueOnce(new Response("{}")).mockResolvedValueOnce(new Response("failed", { status: 503 })));
    await expect(new ComfyClient("http://test").cancelPrompt("job")).rejects.toThrow("HTTP 503");
  });
  it("waits for the requested job to leave the queue", async () => {
    vi.useFakeTimers();
    const fetch = vi.fn().mockResolvedValueOnce(queue(true)).mockResolvedValueOnce(new Response("{}"))
      .mockResolvedValueOnce(new Response("{}")).mockResolvedValueOnce(queue(true))
      .mockResolvedValueOnce(new Response(JSON.stringify({ queue_running: [[0, "other"]], queue_pending: [] })));
    vi.stubGlobal("fetch", fetch);
    const result = new ComfyClient("http://test").cancelPrompt("job");
    const assertion = expect(result).resolves.toBeUndefined();
    await vi.runAllTimersAsync();
    await assertion;
    expect(fetch).toHaveBeenCalledTimes(5);
  });
  it("does not confirm cancellation while a job remains active", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", vi.fn().mockImplementation(async (url: string, init?: RequestInit) =>
      init?.method === "POST" ? new Response("{}") : queue(true)));
    const assertion = expect(new ComfyClient("http://test").cancelPrompt("job")).rejects.toThrow("still active");
    await vi.runAllTimersAsync();
    await assertion;
  });
});
