import { describe, it, expect, vi, afterEach } from "vitest";
import Fastify from "fastify";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { registerExtensions } from "./extensions/index.js";
import { buildDigestPrompt, fetchVideoBrief, parseBvid, stripSubtitle } from "./extensions/videoDigest.js";

const brief = {
  bvid: "BV1p6xe6PEMQ",
  title: "导演大师全流程",
  desc: "从选题到成片",
  duration: 640,
  owner: "某UP",
  cover: "https://example.com/c.jpg",
  parts: [{ title: "P1 选题", duration: 300 }],
};

function make() {
  const db = new DatabaseSync(":memory:");
  const app = Fastify();
  const dataDir = mkdtempSync(path.join(os.tmpdir(), "daguahub-video-"));
  registerExtensions(app, db, { dataDir, repoRoot: path.resolve(process.cwd(), "..", "..") });
  return { app, db };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("video digest", () => {
  it("parses BV ids from messy links", () => {
    expect(parseBvid("https://www.bilibili.com/video/BV1p6xe6PEMQ/?spm_id_from=333")).toBe("BV1p6xe6PEMQ");
    expect(parseBvid("av170001")).toBe("av170001");
    expect(parseBvid("nonsense")).toBe("");
  });

  it("builds a structured digest prompt", () => {
    const { system, user } = buildDigestPrompt(brief, "第一段口播", "界面交互");
    expect(system).toContain("## 全流程步骤");
    expect(user).toContain(brief.title);
    expect(user).toContain("第一段口播");
    expect(user).toContain("界面交互");
  });

  it("reads upstream video metadata", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        json: async () => ({ code: 0, data: { ...brief, owner: { name: "某UP" } } }),
      })),
    );
    const result = await fetchVideoBrief("https://www.bilibili.com/video/BV1p6xe6PEMQ/");
    expect(result.bvid).toBe(brief.bvid);
    expect(result.owner).toBe("某UP");
  });

  it("runs a digest through a configured text provider", async () => {
    const { app } = make();
    await app.inject({
      method: "POST",
      url: "/api/providers",
      payload: { name: "Mock", kind: "openai", baseUrl: "http://127.0.0.1:9/v1", model: "mock-1", apiKey: "k" },
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (String(url).includes("bilibili.com")) {
          return { ok: true, json: async () => ({ code: 0, data: brief }) };
        }
        return {
          ok: true,
          json: async () => ({ choices: [{ message: { content: "## 一句话结论\n可复用" } }] }),
        };
      }),
    );
    const res = await app.inject({
      method: "POST",
      url: "/api/video/digest",
      payload: { url: "https://www.bilibili.com/video/BV1p6xe6PEMQ/", transcript: "口播稿正文" },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { digest: string; brief: { title: string } };
    expect(body.digest).toContain("一句话结论");
    expect(body.brief.title).toBe(brief.title);
  });

  it("strips srt scaffolding into plain lines", () => {
    const raw = [
      "WEBVTT",
      "",
      "1",
      "00:00:01,000 --> 00:00:03,500",
      "<i>第一句台词</i>",
      "",
      "2",
      "00:00:04,000 --> 00:00:06,000",
      "第二句台词",
    ].join("\n");
    const text = stripSubtitle(raw);
    expect(text).toContain("第一句台词");
    expect(text).toContain("第二句台词");
    expect(text).not.toContain("-->");
    expect(text).not.toContain("WEBVTT");
    expect(text.split("\n")).toHaveLength(2);
  });

  it("rejects unknown links", async () => {
    const { app } = make();
    const res = await app.inject({ method: "POST", url: "/api/video/inspect", payload: { url: "https://example.com/x" } });
    expect(res.statusCode).toBe(400);
  });
});