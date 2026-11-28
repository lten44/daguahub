import { describe, it, expect, beforeEach, afterEach } from "vitest";
import Fastify from "fastify";
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { registerModelRoots } from "./roots.js";
import { classifyFile, guessArch, matchCatalog, walkModelFiles } from "./scan.js";
import type { HubModel } from "../modelHubCatalog.js";

function make(modelsDir: string) {
  const db = new DatabaseSync(":memory:");
  const app = Fastify();
  registerModelRoots(app, db, { modelsDir, comfyAppDir: path.join(modelsDir, "ComfyUI") });
  return { app, db };
}

/** 造一个头部合法的 safetensors：8 字节长度 + JSON。 */
function writeSafetensors(file: string, bytes = 2048) {
  const header = Buffer.from(JSON.stringify({ __metadata__: { format: "pt" }, weight: { dtype: "F16" } }));
  const size = Buffer.alloc(8);
  size.writeBigUInt64LE(BigInt(header.length), 0);
  fs.writeFileSync(file, Buffer.concat([size, header, Buffer.alloc(Math.max(0, bytes - 8 - header.length))]));
}

describe("模型库多路径 roots", () => {
  let tmp: string;
  let modelsDir: string;

  beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dg-model-roots-"));
    modelsDir = path.join(tmp, "models");
    fs.mkdirSync(modelsDir, { recursive: true });
  });

  afterEach(() => {
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it("默认登记自有模型目录，列表里能看到", async () => {
    const { app } = make(modelsDir);
    const res = await app.inject({ method: "GET", url: "/api/model-hub/roots" });
    expect(res.statusCode).toBe(200);
    const items = (res.json() as { items: { path: string; mode: string }[] }).items;
    expect(items).toHaveLength(1);
    expect(items[0].path).toBe(modelsDir);
    expect(items[0].mode).toBe("readwrite");
  });

  it("登记外部目录：重复 409、不存在 400", async () => {
    const { app } = make(modelsDir);
    const external = path.join(tmp, "comfy-models");
    fs.mkdirSync(external, { recursive: true });
    const ok = await app.inject({ method: "POST", url: "/api/model-hub/roots", payload: { path: external } });
    expect(ok.statusCode).toBe(200);
    const again = await app.inject({ method: "POST", url: "/api/model-hub/roots", payload: { path: external } });
    expect(again.statusCode).toBe(409);
    const missing = await app.inject({
      method: "POST",
      url: "/api/model-hub/roots",
      payload: { path: path.join(tmp, "nope") },
    });
    expect(missing.statusCode).toBe(400);
  });

  it("扫描外部目录：识别权重、命中目录、坏文件判 bad", async () => {
    const { app } = make(modelsDir);
    const external = path.join(tmp, "comfy-models");
    fs.mkdirSync(path.join(external, "checkpoints"), { recursive: true });
    writeSafetensors(path.join(external, "checkpoints", "v1-5-pruned-emaonly.safetensors"));
    fs.writeFileSync(path.join(external, "checkpoints", "broken.safetensors"), "not-a-real-header");
    fs.writeFileSync(path.join(external, "readme.txt"), "ignore me");
    // 超过 depth 的目录不应被扫到
    fs.mkdirSync(path.join(external, "a", "b", "c", "d"), { recursive: true });
    writeSafetensors(path.join(external, "a", "b", "c", "d", "deep.safetensors"));

    await app.inject({ method: "POST", url: "/api/model-hub/roots", payload: { path: external, scanDepth: 2 } });
    const scan = await app.inject({ method: "POST", url: "/api/model-hub/scan", payload: {} });
    expect(scan.statusCode).toBe(200);
    const result = scan.json() as { files: number; scannedRoots: number; truncated: boolean };
    expect(result.scannedRoots).toBe(2);
    expect(result.files).toBe(2);
    expect(result.truncated).toBe(false);

    const inventory = await app.inject({ method: "GET", url: "/api/model-hub/inventory" });
    const body = inventory.json() as {
      files: { fileName: string; status: string; matchedModelId: string | null }[];
      totalBytes: number;
    };
    const good = body.files.find((file) => file.fileName === "v1-5-pruned-emaonly.safetensors");
    const broken = body.files.find((file) => file.fileName === "broken.safetensors");
    // 名字命中模型目录但大小不符 → suspect（真实权重 4.27 GiB，测试文件很小）
    expect(good?.status).toBe("suspect");
    expect(good?.matchedModelId).toBe("hub-sd15-pruned");
    expect(broken?.status).toBe("bad");
    expect(body.totalBytes).toBeGreaterThan(0);
  });

  it("目录被删后 inventory 标 missingRoots，不阻塞其它根", async () => {
    const { app } = make(modelsDir);
    const external = path.join(tmp, "gone");
    fs.mkdirSync(external, { recursive: true });
    const created = await app.inject({ method: "POST", url: "/api/model-hub/roots", payload: { path: external } });
    const root = (created.json() as { root: { id: string } }).root;
    fs.rmSync(external, { recursive: true, force: true });
    const inventory = await app.inject({ method: "GET", url: "/api/model-hub/inventory" });
    const body = inventory.json() as { missingRoots: { id: string }[] };
    expect(body.missingRoots.map((item) => item.id)).toContain(root.id);
  });

  it("删除登记只移除记录，不动磁盘文件", async () => {
    const { app } = make(modelsDir);
    const external = path.join(tmp, "keep-me");
    fs.mkdirSync(external, { recursive: true });
    const file = path.join(external, "x.safetensors");
    writeSafetensors(file);
    const created = await app.inject({ method: "POST", url: "/api/model-hub/roots", payload: { path: external } });
    const root = (created.json() as { root: { id: string } }).root;
    const res = await app.inject({ method: "DELETE", url: `/api/model-hub/roots/${root.id}` });
    expect(res.statusCode).toBe(200);
    expect(fs.existsSync(file)).toBe(true);
  });

  it("采纳本地模型：写登记并在无 ComfyUI 时返回手动片段", async () => {
    const { app } = make(modelsDir);
    const external = path.join(tmp, "reuse");
    fs.mkdirSync(external, { recursive: true });
    const file = path.join(external, "v1-5-pruned-emaonly.safetensors");
    writeSafetensors(file);
    const res = await app.inject({
      method: "POST",
      url: "/api/model-hub/adopt",
      payload: { modelId: "hub-sd15-pruned", filePath: file },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { mode: string; snippet?: string; note: string };
    expect(body.mode).toBe("manual");
    expect(body.snippet).toContain("daguahub_external");
    expect(body.note.length).toBeGreaterThan(0);
  });

  it("采纳未登记的 modelId 返回 404", async () => {
    const { app } = make(modelsDir);
    const file = path.join(tmp, "whatever.safetensors");
    writeSafetensors(file);
    const res = await app.inject({
      method: "POST",
      url: "/api/model-hub/adopt",
      payload: { modelId: "hub-not-exist", filePath: file },
    });
    expect(res.statusCode).toBe(404);
  });

  it("校验接口：存在/不存在两种结果", async () => {
    const { app } = make(modelsDir);
    const file = path.join(tmp, "verify.safetensors");
    writeSafetensors(file);
    const ok = await app.inject({ method: "POST", url: "/api/model-hub/verify", payload: { path: file } });
    const okBody = ok.json() as { exists: boolean; status: string; sizeBytes: number };
    expect(okBody.exists).toBe(true);
    expect(okBody.status).toBe("ok");
    expect(okBody.sizeBytes).toBeGreaterThan(0);
    const missing = await app.inject({
      method: "POST",
      url: "/api/model-hub/verify",
      payload: { path: path.join(tmp, "nope.safetensors") },
    });
    expect((missing.json() as { exists: boolean }).exists).toBe(false);
  });
});

describe("扫描工具函数", () => {
  it("guessArch 按文件名判架构，判不出返回 unknown", () => {
    expect(guessArch("flux1-dev.safetensors")).toBe("flux");
    expect(guessArch("sd_xl_base_1.0.safetensors")).toBe("sdxl");
    expect(guessArch("v1-5-pruned-emaonly.safetensors")).toBe("sd15");
    expect(guessArch("minimax-h3.safetensors")).toBe("h3");
    expect(guessArch("something.bin")).toBe("unknown");
  });

  it("matchCatalog 命中基名并核对大小", () => {
    const model = { id: "m1", fileInRepo: "a/b/model.safetensors", relativePath: "checkpoints/model.safetensors", sizeGiB: 1 } as unknown as HubModel;
    const exact = matchCatalog("model.safetensors", 1024 ** 3, [model]);
    expect(exact?.modelId).toBe("m1");
    expect(exact?.sizeMatches).toBe(true);
    const wayOff = matchCatalog("model.safetensors", 512 * 1024 ** 2, [model]);
    expect(wayOff?.sizeMatches).toBe(false);
    expect(matchCatalog("other.safetensors", 1024, [model])).toBeNull();
  });

  it("classifyFile：未命中目录仍算 ok，坏头算 bad", () => {
    expect(classifyFile({ fileName: "x.safetensors", sizeBytes: 10, models: [], hasHead: true }).status).toBe("ok");
    expect(classifyFile({ fileName: "x.safetensors", sizeBytes: 10, models: [], hasHead: false }).status).toBe("bad");
  });

  it("walkModelFiles 对不存在目录返回 skipped 而不是抛错", async () => {
    const result = await walkModelFiles(path.join(os.tmpdir(), "definitely-not-here-dg"));
    expect(result.files).toEqual([]);
    expect(result.skipped).toBeTruthy();
  });
});
