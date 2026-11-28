import { describe, it, expect, beforeEach, afterEach } from "vitest";
import Fastify from "fastify";
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { GenerateImageRequest, JobOutput } from "@daguahub/core";
import {
  ensureLineageTable,
  jobLineageKey,
  recordJobLineage,
  recordLineage,
  relativePathFromUrl,
  slotLineageKey,
  urlLineageKey,
  readSidecar,
  writeSidecar,
} from "./lineageRecord.js";
import { registerAssets } from "./index.js";

const request = {
  prompt: "雨夜街头，霓虹反光，中景",
  mode: "t2i",
  modelId: "qwen21-pro",
  seed: 42,
  width: 1024,
  height: 1024,
} as unknown as GenerateImageRequest;

const outputs = [
  {
    filename: "001.png",
    subfolder: "",
    type: "output",
    url: "/api/library/file?source=generate&path=001.png",
    kind: "image",
    width: 1024,
    height: 1024,
  },
] as JobOutput[];

describe("溯源写入器", () => {
  let db: DatabaseSync;

  beforeEach(() => {
    db = new DatabaseSync(":memory:");
    ensureLineageTable(db);
  });

  it("relativePathFromUrl 只认库里文件，其它 URL 返回 null", () => {
    expect(relativePathFromUrl("/api/library/file?source=generate&path=a%2Fb.png")).toBe("a/b.png");
    expect(relativePathFromUrl("http://127.0.0.1:8188/view?filename=x.png")).toBeNull();
    expect(relativePathFromUrl("")).toBeNull();
  });

  it("任务溯源：一个 job 节点 + 每个产物一个节点，重复写不堆行", () => {
    recordLineage(db, { key: urlLineageKey("/api/library/file?source=generate&path=ref.png"), kind: "clip", label: "参考图" });
    recordJobLineage(db, { id: "job-1", request, outputs });
    recordJobLineage(db, { id: "job-1", request, outputs });

    const rows = db.prepare("SELECT asset_key, kind, label, parent_keys_json, params_json FROM asset_lineage ORDER BY asset_key").all() as unknown as {
      asset_key: string;
      kind: string;
      label: string;
      parent_keys_json: string;
      params_json: string;
    }[];
    // ref.png / job:job-1 / url:<output> 三条，没有重复
    expect(rows).toHaveLength(3);
    const job = rows.find(row => row.asset_key === jobLineageKey("job-1"));
    expect(job?.kind).toBe("job");
    expect(JSON.parse(job?.params_json ?? "{}")).toMatchObject({ mode: "t2i", modelId: "qwen21-pro", seed: 42 });
    expect(job?.label).toContain("雨夜街头");

    const output = rows.find(row => row.asset_key.startsWith("url:"));
    expect(output?.kind).toBe("clip");
    expect(JSON.parse(output?.parent_keys_json ?? "[]")).toEqual([jobLineageKey("job-1")]);
  });

  it("参考素材会作为 job 的父节点", () => {
    const withRefs = { ...request, referenceImageUrls: ["/api/library/file?source=generate&path=ref.png"] } as GenerateImageRequest;
    recordJobLineage(db, { id: "job-2", request: withRefs, outputs: [] });
    const row = db.prepare("SELECT parent_keys_json FROM asset_lineage WHERE asset_key = ?").get(jobLineageKey("job-2")) as {
      parent_keys_json: string;
    };
    expect(JSON.parse(row.parent_keys_json)).toEqual([urlLineageKey("/api/library/file?source=generate&path=ref.png")]);
  });

  it("边车写入后能原地读回", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dg-sidecar-"));
    const file = path.join(dir, "a.png");
    fs.writeFileSync(file, "x");
    await writeSidecar(file, { jobId: "job-9", prompt: "测试", status: "succeeded", at: 123 });
    expect(fs.existsSync(`${file}.meta.json`)).toBe(true);
    const back = await readSidecar(file);
    expect(back).toMatchObject({ jobId: "job-9", prompt: "测试", status: "succeeded" });
    expect(await readSidecar(path.join(dir, "missing.png"))).toBeNull();
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe("槽位产物落溯源", () => {
  it("登记槽位后按 asset:<cardId> 前缀能查到", async () => {
    const db = new DatabaseSync(":memory:");
    const app = Fastify();
    db.exec("CREATE TABLE IF NOT EXISTS canvas_state (id TEXT, name TEXT, nodes_json TEXT, edges_json TEXT)");
    registerAssets(app, db, {});
    const created = await app.inject({ method: "POST", url: "/api/assets/casts", payload: { kind: "character", name: "薛莎" } });
    const cardId = (created.json() as { card: { id: string } }).card.id;
    await app.inject({
      method: "POST",
      url: `/api/assets/casts/${cardId}/views`,
      payload: { slotKey: "front", url: "/api/library/file?source=generate&path=front.png", jobId: "job-77", prompt: "正面全身" },
    });
    const res = await app.inject({ method: "GET", url: `/api/assets/lineage?key=${encodeURIComponent(`asset:${cardId}`)}` });
    expect(res.statusCode).toBe(200);
    const nodes = (res.json() as { nodes: { key: string; kind: string }[] }).nodes;
    expect(nodes.some(node => node.key === slotLineageKey(cardId, "front") && node.kind === "slot")).toBe(true);
  });
});
