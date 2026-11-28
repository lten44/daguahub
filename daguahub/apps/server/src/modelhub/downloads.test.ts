import { describe, it, expect } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { HUB_MODELS } from "../modelHubCatalog.js";
import { createDownloadManager, parseContentRange, partPathOf, sha256FromHeaders } from "./downloads.js";
import type { DownloadItem } from "@daguahub/core";

const FULL = Buffer.from("0123456789abcdefghij");
const FULL_SHA = createHash("sha256").update(FULL).digest("hex");

function tmpModelsDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "dg-dl-"));
}

/** 目标路径按目录契约推出来，不要靠起一个下载任务去问（那会真的开始下载）。 */
function targetFor(dir: string): string {
  const model = HUB_MODELS.find(entry => entry.id === "hub-sd15-pruned");
  if (!model) throw new Error("目录里缺 hub-sd15-pruned");
  const fileInRepo = model.fileInRepo ?? path.basename(model.relativePath);
  return path.join(dir, model.vendor || "hub", fileInRepo);
}

async function waitFor(manager: ReturnType<typeof createDownloadManager>, id: string): Promise<DownloadItem> {
  for (let i = 0; i < 400; i += 1) {
    const item = manager.get(id);
    if (item && item.status !== "queued" && item.status !== "running") return item;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  throw new Error("下载任务超时未结束");
}

function targetOf(item: DownloadItem): string {
  return item.targetPath;
}

/** 假 fetch：记录收到的请求，按调用顺序返回预设响应。 */
function fakeFetch(responses: Array<() => Response>) {
  const calls: Array<{ url: string; headers: Record<string, string> }> = [];
  const impl = (async (url: string, init?: RequestInit) => {
    calls.push({ url: String(url), headers: (init?.headers ?? {}) as Record<string, string> });
    const next = responses.shift();
    if (!next) throw new Error("没有更多预设响应");
    return next();
  }) as unknown as typeof fetch;
  return { impl, calls };
}

describe("下载队列：断点续传与校验", () => {
  it("响应头里的 SHA-256：认 X-Linked-Etag、认裸 ETag，其余当没有", () => {
    expect(sha256FromHeaders(new Headers({ "x-linked-etag": `"sha256:${FULL_SHA}"` }))).toBe(FULL_SHA);
    expect(sha256FromHeaders(new Headers({ etag: `"${FULL_SHA}"` }))).toBe(FULL_SHA);
    expect(sha256FromHeaders(new Headers({ etag: `W/"${FULL_SHA}"` }))).toBe(FULL_SHA);
    expect(sha256FromHeaders(new Headers({ etag: '"abc123"' }))).toBeNull();
    expect(sha256FromHeaders(new Headers())).toBeNull();
  });

  it("Content-Range 解析：带总长与 * 两种", () => {
    expect(parseContentRange("bytes 4-19/20")).toEqual({ start: 4, end: 19, total: 20 });
    expect(parseContentRange("bytes 4-19/*")).toEqual({ start: 4, end: 19, total: null });
    expect(parseContentRange(null)).toBeNull();
    expect(parseContentRange("garbage")).toBeNull();
  });

  it("首次下载：先写 .part 再落到目标，并校验通过", async () => {
    const dir = tmpModelsDir();
    const { impl } = fakeFetch([() => new Response(FULL, { headers: { "x-linked-etag": `"sha256:${FULL_SHA}"`, "content-length": String(FULL.length) } })]);
    const manager = createDownloadManager(dir, { fetch: impl });
    const item = manager.enqueue({ modelId: "hub-sd15-pruned" });
    const done = await waitFor(manager, item.id);
    expect(done.status).toBe("done");
    expect(done.verified).toBe(true);
    expect(done.sha256).toBe(FULL_SHA);
    expect(done.resumedFrom).toBe(0);
    expect(fs.readFileSync(targetOf(done))).toEqual(FULL);
    expect(fs.existsSync(partPathOf(targetOf(done)))).toBe(false);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("没有校验值：verified 为 null，但文件照常落地", async () => {
    const dir = tmpModelsDir();
    const { impl } = fakeFetch([() => new Response(FULL)]);
    const manager = createDownloadManager(dir, { fetch: impl });
    const item = manager.enqueue({ modelId: "hub-sd15-pruned" });
    const done = await waitFor(manager, item.id);
    expect(done.status).toBe("done");
    expect(done.verified).toBeNull();
    expect(done.sha256).toBe(FULL_SHA);
    expect(fs.readFileSync(targetOf(done))).toEqual(FULL);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("校验不符：任务失败、残片删除、错误里带期望与实际前缀", async () => {
    const dir = tmpModelsDir();
    const wrong = "0".repeat(64);
    const { impl } = fakeFetch([() => new Response(FULL, { headers: { etag: `"${wrong}"` } })]);
    const manager = createDownloadManager(dir, { fetch: impl });
    const item = manager.enqueue({ modelId: "hub-sd15-pruned" });
    const done = await waitFor(manager, item.id);
    expect(done.status).toBe("failed");
    expect(done.verified).toBe(false);
    expect(done.error).toContain("SHA-256 校验不符");
    expect(done.error).toContain(wrong.slice(0, 12));
    expect(fs.existsSync(targetOf(done))).toBe(false);
    expect(fs.existsSync(partPathOf(targetOf(done)))).toBe(false);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("续传：.part 已有 4 字节时发 Range，206 只补剩余部分", async () => {
    const dir = tmpModelsDir();
    const target = targetFor(dir);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(partPathOf(target), FULL.subarray(0, 4));

    const { impl, calls } = fakeFetch([
      () =>
        new Response(FULL.subarray(4), {
          status: 206,
          headers: { "content-range": `bytes 4-19/20`, "x-linked-etag": `"sha256:${FULL_SHA}"` },
        }),
    ]);
    const manager = createDownloadManager(dir, { fetch: impl });
    const item = manager.enqueue({ modelId: "hub-sd15-pruned" });
    const done = await waitFor(manager, item.id);
    expect(calls[0].headers.Range).toBe("bytes=4-");
    expect(done.status).toBe("done");
    expect(done.resumedFrom).toBe(4);
    expect(done.totalBytes).toBe(20);
    expect(done.verified).toBe(true);
    expect(fs.readFileSync(targetOf(done))).toEqual(FULL);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("服务端不认 Range 回 200：从头重下，不会重复拼接", async () => {
    const dir = tmpModelsDir();
    const target = targetFor(dir);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(partPathOf(target), FULL.subarray(0, 4));

    const { impl } = fakeFetch([() => new Response(FULL, { headers: { "content-length": String(FULL.length) } })]);
    const manager = createDownloadManager(dir, { fetch: impl });
    const item = manager.enqueue({ modelId: "hub-sd15-pruned" });
    const done = await waitFor(manager, item.id);
    expect(done.status).toBe("done");
    expect(done.resumedFrom).toBe(0);
    expect(fs.readFileSync(targetOf(done))).toEqual(FULL);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("网络失败保留残片，retry 才会续传", async () => {
    const dir = tmpModelsDir();
    const errors = [() => { throw new Error("ECONNRESET"); }];
    const okResponses = [() => new Response(FULL.subarray(4), { status: 206, headers: { "content-range": "bytes 4-19/20" } })];
    const { impl, calls } = fakeFetch([...errors, ...okResponses]);
    const manager = createDownloadManager(dir, { fetch: impl });
    const item = manager.enqueue({ modelId: "hub-sd15-pruned" });
    const failed = await waitFor(manager, item.id);
    expect(failed.status).toBe("failed");
    expect(failed.error).toContain("ECONNRESET");

    // 手工摆一个 4 字节残片（失败时一次都没写），验证 retry 走续传而不是清空
    fs.mkdirSync(path.dirname(failed.targetPath), { recursive: true });
    fs.writeFileSync(partPathOf(failed.targetPath), FULL.subarray(0, 4));
    const retried = manager.retry(item.id)!;
    expect(retried.id).toBe(item.id);
    const done = await waitFor(manager, item.id);
    expect(calls[1].headers.Range).toBe("bytes=4-");
    expect(done.status).toBe("done");
    expect(fs.readFileSync(targetOf(done))).toEqual(FULL);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("取消排队中的任务不再下载", async () => {
    const dir = tmpModelsDir();
    const { impl, calls } = fakeFetch([() => new Response(FULL)]);
    const manager = createDownloadManager(dir, { fetch: impl });
    const first = manager.enqueue({ modelId: "hub-sd15-pruned" });
    const second = manager.enqueue({ modelId: "hub-sdxl-vae" });
    expect(second.status).toBe("queued");
    const canceled = manager.cancel(second.id)!;
    expect(canceled.status).toBe("canceled");
    await waitFor(manager, first.id);
    expect(calls).toHaveLength(1);
    expect(manager.get(second.id)!.status).toBe("canceled");
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
