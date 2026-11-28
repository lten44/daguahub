// Run after building, with port 8765 free: node tests/job-state-smoke.mjs
// Uses an isolated data directory and a fake local ComfyUI; never starts a model.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, mkdirSync, readFileSync, renameSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const base = "http://127.0.0.1:8765";
const probe = net.createServer();
await new Promise((resolve, reject) => { probe.once("error", reject); probe.listen(8765, "127.0.0.1", resolve); });
await new Promise(resolve => probe.close(resolve));

const root = mkdtempSync(path.join(os.tmpdir(), "daguahub-job-smoke-"));
const state = path.join(root, "jobs-state.json");
const preserved = path.join(root, "preserved-test-state.json");
const fixture = { id: "restored-shot", promptId: "comfy-restored", status: "queued", outputs: [],
  startedAt: Date.now(), mode: "t2v", request: { prompt: "isolated test", productionMode: "storyboard", generateAudio: false } };
writeFileSync(state, JSON.stringify([fixture]));
const queue = new Map([[fixture.promptId, "queued"]]);
const histories = new Map();
let submissions = 0;
let breakNextSubmit = false;
let child;
let childLog = "";
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const mock = createServer(async (request, response) => {
  const url = request.url ?? "";
  let result = {};
  try {
    if (url === "/queue") result = {
      queue_running: [...queue].filter(([, status]) => status === "running").map(([id]) => [0, id]),
      queue_pending: [...queue].filter(([, status]) => status === "queued").map(([id]) => [0, id]),
    };
    else if (url.startsWith("/history/")) {
      const id = decodeURIComponent(url.slice("/history/".length));
      result = histories.has(id) ? { [id]: histories.get(id) } : {};
    } else if (url === "/prompt" && request.method === "POST") {
      for await (const _chunk of request) { /* consume the isolated fixture workflow */ }
      submissions += 1;
      const id = `comfy-submitted-${submissions}`;
      queue.set(id, "queued");
      if (breakNextSubmit) {
        breakNextSubmit = false;
        // A directory cannot be replaced by the temporary file. This injects a
        // real OS write failure after submission, only inside our owned fixture.
        renameSync(state, preserved);
        mkdirSync(state);
      }
      result = { prompt_id: id, node_errors: {} };
    }
    response.writeHead(200, { "Content-Type": "application/json" });
    response.end(JSON.stringify(result));
  } catch (error) {
    response.writeHead(500);
    response.end(String(error));
  }
});
await new Promise(resolve => mock.listen(0, "127.0.0.1", resolve));
const address = mock.address();
assert(address && typeof address !== "string");

function launch() {
  childLog = "";
  child = spawn(process.execPath, ["apps/server/dist/index.js"], { cwd: repo,
    windowsHide: true, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env,
      DAGUAHUB_DATA: root, COMFY_URL: `http://127.0.0.1:${address.port}`,
      DAGUAHUB_MCP_TOKEN: "isolated-test-token", LOG_LEVEL: "warn" } });
  child.stdout.on("data", data => { childLog += data.toString(); });
  child.stderr.on("data", data => { childLog += data.toString(); });
}
async function ready() {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null || child.signalCode !== null) throw new Error(`Hub exited before ready: ${childLog}`);
    try {
      const response = await fetch(`${base}/api/health`, { signal: AbortSignal.timeout(500) });
      if (response.ok && (await response.json()).comfy) return;
    } catch (error) {
      if (Date.now() >= deadline) throw error;
    }
    await pause(100);
  }
  throw new Error(`Hub ready timeout: ${childLog}`);
}
async function stop() {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  const exited = once(child, "exit");
  child.kill();
  await exited;
}
async function api(url, method = "GET", body) {
  const response = await fetch(base + url, { method, signal: AbortSignal.timeout(5000),
    ...(body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}) });
  return { status: response.status, data: await response.json() };
}

try {
  launch(); await ready();
  assert.equal((await api(`/api/jobs/${fixture.id}`)).data.job.status, "queued");
  queue.set(fixture.promptId, "running");
  assert.equal((await api(`/api/jobs/${fixture.id}`)).data.job.status, "running");
  queue.delete(fixture.promptId);
  histories.set(fixture.promptId, { status: { status_str: "success" }, outputs: {
    "17": { images: [{ filename: "test.mp4", subfolder: "isolated", type: "output",
      metadata: { kind: "video", duration: 2.5, width: 480, height: 864 } }] },
  } });
  const completed = (await api(`/api/jobs/${fixture.id}`)).data.job;
  assert.equal(completed.status, "succeeded");
  assert.equal(completed.outputs[0].duration, 2.5);
  assert.equal(JSON.parse(readFileSync(state, "utf8"))[0].status, "succeeded");

  breakNextSubmit = true;
  const generated = await api("/api/generate", "POST", { mode: "t2i", prompt: "isolated fixture", width: 256, height: 256, steps: 1 });
  assert.equal(generated.status, 200);
  assert.equal(generated.data.job.promptId, "comfy-submitted-1");
  assert.match(generated.data.job.error, /未能保存/);
  const id = generated.data.job.id;
  assert.match((await api(`/api/jobs/${id}`)).data.job.error, /未能保存/);
  const blocked = await api("/api/generate", "POST", { mode: "t2i", prompt: "must not resubmit" });
  assert.equal(blocked.status, 503);
  assert.match(blocked.data.error, /尚未提交新任务/);
  assert.equal(submissions, 1);
  rmdirSync(state); // Known empty directory created above, never user data.
  renameSync(preserved, state);
  assert.equal((await api(`/api/jobs/${id}`)).data.job.error, undefined);
  assert(JSON.parse(readFileSync(state, "utf8")).some(job => job.id === id));

  await stop(); launch(); await ready();
  assert.equal((await api(`/api/jobs/${id}`)).data.job.status, "queued");
  assert.equal((await api(`/api/jobs/${fixture.id}`)).data.job.status, "succeeded");
  await stop();

  const corrupt = "[{corrupt-isolated-fixture";
  writeFileSync(state, corrupt);
  launch();
  const exitResult = await Promise.race([
    once(child, "exit"), pause(10_000).then(() => { throw new Error("Corrupt-state Hub did not stop"); }),
  ]);
  assert.notEqual(exitResult[0], 0);
  assert.match(childLog, /任务记录损坏或格式无效/);
  assert.equal(readFileSync(state, "utf8"), corrupt);
  console.log(JSON.stringify({ restoredQueuedRunningCompleted: true, outputDurationPreserved: true,
    postSubmitWriteFailureVisible: true, newSubmissionBlockedDuringStorageFailure: true,
    submissions, saveRecoveredAfterStorageRestored: true, recordsRestoredAfterHubRestart: true,
    corruptedHistoryStopsStartupWithoutOverwrite: true, realModelInvocations: 0 }, null, 2));
} finally {
  await stop();
  await new Promise(resolve => mock.close(resolve));
  const resolved = path.resolve(root);
  if (!resolved.startsWith(path.join(path.resolve(os.tmpdir()), "daguahub-job-smoke-"))) {
    throw new Error("Unsafe smoke cleanup path");
  }
  rmSync(resolved, { recursive: true });
}
