// pnpm exec tsx tests/start-ui-fixture.mjs
// Runs the real Hub/Web on the already allowed development port 5173, with
// isolated data and a fake ComfyUI. Does not touch the services on 8765/8188.
import { createServer } from "node:http";
import { existsSync, mkdirSync, mkdtempSync, renameSync, rmdirSync, writeFileSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";

const probe = net.createServer();
await new Promise((resolve, reject) => { probe.once("error", reject); probe.listen(5173, "127.0.0.1", resolve); });
await new Promise(resolve => probe.close(resolve));
const root = mkdtempSync(path.join(os.tmpdir(), "daguahub-ui-fixture-"));
const state = path.join(root, "jobs-state.json");
const preserved = path.join(root, "preserved-test-state.json");
const queues = new Set(["visual-warning-prompt"]);
writeFileSync(state, JSON.stringify([{ id: "visual-warning-job", promptId: "visual-warning-prompt", status: "running",
  startedAt: Date.now(), mode: "t2i", request: { prompt: "isolated warning fixture" }, outputs: [] }]));
let armed = false;
let submissions = 0;
const fake = createServer(async (request, response) => {
  let result = {};
  try {
    const url = request.url ?? "";
    if (url === "/__test/arm" && request.method === "POST") { armed = true; result = { armed }; }
    else if (url === "/__test/restore" && request.method === "POST") {
      if (existsSync(preserved)) { rmdirSync(state); renameSync(preserved, state); }
      result = { restored: true };
    } else if (url === "/__test/status") result = { submissions, armed, storageBlocked: existsSync(preserved) };
    else if (url === "/queue") result = { queue_running: [...queues].map(id => [0, id]), queue_pending: [] };
    else if (url.startsWith("/history/")) result = {};
    else if (url === "/prompt" && request.method === "POST") {
      for await (const _chunk of request) { /* read fixture workflow only */ }
      submissions += 1;
      const promptId = `visual-submitted-${submissions}`;
      queues.add(promptId);
      if (armed) { armed = false; renameSync(state, preserved); mkdirSync(state); }
      result = { prompt_id: promptId, node_errors: {} };
    } else if (url === "/daguahub/memory/status") {
      result = { devices: [], ram: { total: 0, free: 0 }, pending: 0, running: queues.size };
    }
    response.writeHead(200, { "Content-Type": "application/json" });
    response.end(JSON.stringify(result));
  } catch (error) { response.writeHead(500); response.end(String(error)); }
});
await new Promise(resolve => fake.listen(0, "127.0.0.1", resolve));
const address = fake.address();
if (!address || typeof address === "string") throw new Error("Fixture listener missing");
process.env.DAGUAHUB_DATA = root;
process.env.DAGUAHUB_PORT = "5173";
process.env.COMFY_URL = `http://127.0.0.1:${address.port}`;
process.env.DAGUAHUB_MCP_TOKEN = "isolated-ui-fixture-token";
process.env.LOG_LEVEL = "warn";
await import("../apps/server/src/index.ts");

const base = "http://127.0.0.1:5173";
async function put(url, method, data) {
  const response = await fetch(base + url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) });
  if (!response.ok) throw new Error(`Fixture setup failed: ${response.status}`);
  return response.json();
}
const project = await put("/api/storyboard/projects", "POST", { id: "visual-isolated", title: "视觉验收 · 隔离分镜",
  source: { duration: 6 }, format: { aspect: "9:16", fps: 24 },
  shots: [1, 2, 3].map((index) => ({ index, start: (index - 1) * 2, end: index * 2, duration: 2,
    frameUrl: "/logo-dagua.png", shotSize: "中景", camera: "固定",
    action: `镜头${index}：隔离测试画面`, dialogue: `角色${index}的测试台词`,
    promptImage: "A cat by a window, clean cinematic frame", promptVideo: "The cat turns toward the window" })) });
await put("/api/canvas", "PUT", { id: "main", name: "视觉验收 · 隔离画布", edges: [], nodes: [
  { id: "fixture-ready", type: "generation", position: { x: 50, y: 80 }, data: { kind: "generation",
    title: "保存警告验证", mode: "t2i", prompt: "Isolated fixture, never sent to a real model", modelId: "qwen21-pro",
    width: 480, height: 864, steps: 1, seed: 1, aspect: "9:16", resolution: "1K", status: "idle" } },
] });
console.log(JSON.stringify({ ready: true, url: base, testControl: `http://127.0.0.1:${address.port}`,
  dataDir: root, projectId: project.id, realModelCalls: 0 }));
