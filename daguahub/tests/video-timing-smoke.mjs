// Build first, then: node tests/video-timing-smoke.mjs [--ui]
// A real compiled Hub, synthetic native video and fake ComfyUI; no model calls.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const base = "http://127.0.0.1:5173";
const probe = net.createServer();
await new Promise((resolve, reject) => { probe.once("error", reject); probe.listen(5173, "127.0.0.1", resolve); });
await new Promise(resolve => probe.close(resolve));
const root = mkdtempSync(path.join(os.tmpdir(), "daguahub-video-smoke-"));
const native = path.join(root, "native");
const assets = path.join(root, "assets");
mkdirSync(native); mkdirSync(assets);
const source = path.join(native, "native.mp4");
execFileSync("ffmpeg", ["-v", "error", "-nostdin", "-n", "-f", "lavfi", "-i", "testsrc2=size=160x96:rate=24:duration=5.166666667",
  "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=32000:duration=5.166666667", "-t", "5.166666667",
  "-c:v", "libx264", "-preset", "ultrafast", "-c:a", "aac", source], { windowsHide: true });
writeFileSync(path.join(assets, "reference.png"), Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6n1sAAAAASUVORK5CYII=", "base64"));
const sourceHash = createHash("sha256").update(readFileSync(source)).digest("hex");
const histories = new Map();
const prompts = [];
let missingNext = false;
let child;
let log = "";
const mock = createServer(async (request, response) => {
  try {
    let result = {};
    if (request.url === "/prompt" && request.method === "POST") {
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      prompts.push(JSON.parse(Buffer.concat(chunks).toString()).prompt);
      const id = `synthetic-${prompts.length}`;
      histories.set(id, { status: { status_str: "success" }, outputs: { "17": { images: [{
        filename: missingNext ? "missing.mp4" : "native.mp4", subfolder: "", type: "output" }] } } });
      missingNext = false;
      result = { prompt_id: id, node_errors: {} };
    } else if (request.url === "/upload/image") {
      for await (const _chunk of request) { /* consume test reference only */ }
      result = { name: "reference.png", subfolder: "" };
    } else if (request.url?.startsWith("/view?")) {
      const query = new URL(request.url, "http://127.0.0.1").searchParams;
      const file = path.resolve(native, query.get("subfolder") ?? "", query.get("filename") ?? "");
      const relative = path.relative(native, file);
      if (relative.startsWith("..") || path.isAbsolute(relative)) throw new Error("Unsafe fake preview path");
      response.writeHead(200, { "Content-Type": "video/mp4" }); response.end(readFileSync(file)); return;
    } else if (request.url?.startsWith("/history/")) {
      const id = request.url.slice("/history/".length);
      result = histories.has(id) ? { [id]: histories.get(id) } : {};
    } else if (request.url === "/queue") result = { queue_running: [], queue_pending: [] };
    response.writeHead(200, { "Content-Type": "application/json" });
    response.end(JSON.stringify(result));
  } catch (error) { response.writeHead(500); response.end(String(error)); }
});
await new Promise(resolve => mock.listen(0, "127.0.0.1", resolve));
const address = mock.address();
assert(address && typeof address !== "string");
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
async function api(url, method = "GET", body) {
  const response = await fetch(base + url, { method, signal: AbortSignal.timeout(30_000),
    ...(body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}) });
  return { status: response.status, data: await response.json() };
}
function launch(extraEnv = {}) {
  child = spawn(process.execPath, ["apps/server/dist/index.js"], { cwd: repo, windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, DAGUAHUB_PORT: "5173", DAGUAHUB_DATA: root,
      COMFY_OUTPUT_DIR: native, COMFY_URL: `http://127.0.0.1:${address.port}`,
      DAGUAHUB_MCP_TOKEN: "isolated-video-smoke-token", LOG_LEVEL: "warn", ...extraEnv } });
  child.stdout.on("data", data => { log += data; }); child.stderr.on("data", data => { log += data; });
}
async function ready() {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (child.exitCode !== null) throw new Error(`Isolated Hub exited: ${log}`);
    try { if ((await api("/api/health")).status === 200) return; }
    catch (error) { if (attempt === 99) throw error; }
    await pause(100);
  }
  throw new Error("Isolated Hub startup timeout");
}
async function finished(id) {
  for (let attempt = 0; attempt < 100; attempt++) {
    const { data } = await api(`/api/jobs/${id}`);
    if (data.job.finishedAt) return data.job;
    await pause(100);
  }
  throw new Error("Delivery job did not finish");
}
async function stop() {
  if (child && child.exitCode === null) { const exited = once(child, "exit"); child.kill(); await exited; }
}

try {
  launch(); await ready();
  const measured = [];
  for (const [mode, fps, duration] of [["t2v", 12, 5], ["i2v", 24, 5], ["ref2v", 48, 5], ["t2v", 30, 2.37]]) {
    const request = { mode, fps, duration, prompt: "Synthetic timing verification", width: 160, height: 96,
      ...(mode !== "t2v" ? { referenceImageUrls: ["/api/assets/reference.png"] } : {}),
      ...(mode !== "t2v" || fps === 30 ? { productionMode: "storyboard", generateAudio: true } : {}) };
    const submitted = await api("/api/generate", "POST", request);
    assert.equal(submitted.status, 200, JSON.stringify(submitted.data));
    const graph = prompts.at(-1);
    const mux = Object.values(graph).find(node => node.class_type === "CreateVideo");
    assert.equal(mux.inputs.fps, 24);
    if (request.productionMode) assert(!("audio" in mux.inputs));
    const job = await finished(submitted.data.job.id);
    assert.equal(job.status, "succeeded", JSON.stringify(job));
    const result = job.outputs[0];
    assert.equal(result.fps, fps); assert.equal(result.frameCount, Math.round(duration * fps));
    assert(Math.abs(result.duration - Math.round(duration * fps) / fps) < 1e-4);
    assert.equal(result.subfolder, "daguahub/delivery");
    assert.match(result.url, /^\/api\/preview\?/);
    assert.equal((await fetch(base + result.url)).status, 200);
    measured.push({ mode, fps, requestedDuration: duration, measuredDuration: result.duration,
      frameCount: result.frameCount, silent: Boolean(request.productionMode), jobId: job.id, output: result });
  }
  const beforeInvalid = prompts.length;
  for (const body of [{ fps: "invalid" }, { fps: 0 }, { duration: -1 }, { duration: null }]) {
    assert.equal((await api("/api/generate", "POST", { mode: "t2v", prompt: "must not submit", ...body })).status, 400);
  }
  assert.equal(prompts.length, beforeInvalid);
  // The cancel response must also finalize already-generated results, not bypass validation.
  const cancelRace = await api("/api/generate", "POST", { mode: "t2v", fps: 48, duration: 5, prompt: "completion race" });
  const cancellation = await api(`/api/jobs/${cancelRace.data.job.id}/cancel`, "POST", {});
  assert.equal(cancellation.status, 200); assert.equal(cancellation.data.job.status, "succeeded");
  assert.equal(cancellation.data.job.outputs[0].frameCount, 240);
  missingNext = true;
  const bad = await api("/api/generate", "POST", { mode: "t2v", prompt: "missing isolated output" });
  const failed = await finished(bad.data.job.id);
  assert.equal(failed.status, "failed"); assert.match(failed.error, /交付文件/);
  assert.equal(failed.outputs[0].filename, "missing.mp4");
  assert.equal(createHash("sha256").update(readFileSync(source)).digest("hex"), sourceHash);
  const recorded = JSON.parse(readFileSync(path.join(root, "jobs-state.json"), "utf8"));
  assert.equal(recorded.find(job => job.id === measured[3].jobId).videoTiming.outputFrames, 71);
  assert.equal(recorded.find(job => job.id === measured[3].jobId).outputs[0].fps, 30);
  assert.equal(readdirSync(path.join(native, "daguahub", "delivery")).filter(name => name.startsWith("video-")).length, 5);
  const library = (await api("/api/library")).data.items;
  assert(measured.every(item => library.some(asset => asset.source === "generate" && asset.relativePath.endsWith(item.output.filename))));
  await stop(); launch({ PATH: root }); await ready();
  const missingTools = await api("/api/generate", "POST", { mode: "t2v", prompt: "must not submit without delivery tools" });
  assert.equal(missingTools.status, 503); assert.match(missingTools.data.error, /尚未提交/);
  assert.equal(prompts.length, 6);
  await stop(); launch(); await ready();
  assert.equal((await api(`/api/jobs/${measured[3].jobId}`)).data.job.outputs[0].frameCount, 71);
  const report = { measured: measured.map(({ output, jobId, ...item }) => item), nativeMuxFps: 24,
    invalidTimingRejectedBeforeSubmission: true, completedDuringCancelValidated: true, missingOutputFails: true,
    originalUnchanged: true, deliveryAssetsRetainGeneratedSource: true, missingToolsBlocksBeforeSubmission: true,
    persistedTimingSurvivesRestart: true, fakeSubmissions: prompts.length, realModelCalls: 0 };
  console.log(JSON.stringify(report, null, 2));
  if (process.argv.includes("--ui")) {
    const item = measured[3];
    await api("/api/canvas", "PUT", { id: "main", name: "视频时长验收 · 合成素材", edges: [], nodes: [{
      id: "measured-video", type: "generation", position: { x: 100, y: 100 }, data: {
        kind: "generation", title: "合成验证 · 目标 2.37 秒", mode: "t2v", modelId: "h3-t2v", workflowId: "h3-pika",
        productionMode: "storyboard", generateAudio: false, width: 160, height: 96, duration: 2.37, fps: 30,
        prompt: "Synthetic test footage, not an AI-generated result", steps: 6, seed: 1, aspect: "16:9", resolution: "1K",
        status: "succeeded", outputs: [item.output], videoUrl: item.output.url, jobId: item.jobId } }] });
    console.log(JSON.stringify({ uiReady: true, url: base, isolatedData: root }));
    await new Promise(resolve => process.once("SIGINT", resolve));
  }
} finally {
  await stop(); await new Promise(resolve => mock.close(resolve));
  const resolved = path.resolve(root);
  const relative = path.relative(path.resolve(os.tmpdir()), resolved);
  if (relative.startsWith("..") || path.isAbsolute(relative) || !relative.startsWith("daguahub-video-smoke-")) throw new Error("Unsafe smoke cleanup");
  rmSync(resolved, { recursive: true, force: true });
}
