// Opt-in acceptance for the user's existing heroine/cat references. No external AI or full-film generation.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import path from "node:path";
import net from "node:net";
import { fileURLToPath } from "node:url";
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const root = path.resolve(repo, "../analysis/director-20261109-15/local"); mkdirSync(root, { recursive: true });
assert(process.argv.includes("--generate"), "Explicit --generate is required for local GPU work");
const base = "http://127.0.0.1:5173";
const probe = net.createServer(); await new Promise((resolve, reject) => { probe.once("error", reject); probe.listen(5173, "127.0.0.1", resolve); }); await new Promise(resolve => probe.close(resolve));
const queue = await (await fetch("http://127.0.0.1:8188/queue")).json(); assert(!queue.queue_running.length && !queue.queue_pending.length, "Comfy is occupied");
const formalRuns = (await (await fetch("http://127.0.0.1:8765/api/director/runs")).json()).runs;
assert(!formalRuns.some(item => ["running", "paused", "blocked", "canceling"].includes(item.status)), "Director is occupied");
let log = "";
const child = spawn(process.execPath, ["apps/server/dist/index.js"], { cwd: repo, windowsHide: true, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env,
  DAGUAHUB_DATA: path.join(root, "data"), DAGUAHUB_PORT: "5173", DAGUAHUB_URL: base, COMFY_URL: "http://127.0.0.1:8188", LOG_LEVEL: "warn" } });
child.stdout.on("data", data => { log += data; }); child.stderr.on("data", data => { log += data; });
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function api(url, method = "GET", body) {
  const response = await fetch(base + url, { method, signal: AbortSignal.timeout(30_000), ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }) });
  const result = await response.json(); assert(response.ok, JSON.stringify(result)); return result;
}
try {
  for (let i = 0; i < 100; i++) { if (child.exitCode !== null) throw new Error(log); try { await api("/api/health"); break; } catch (error) { if (i === 99) throw error; } await sleep(100); }
  const manifest = path.join(root, "paw-run.json"); let run;
  if (existsSync(manifest)) run = await api(`/api/director/runs/${JSON.parse(readFileSync(manifest, "utf8")).id}`);
  else {
    const refs = formalRuns.find(item => item.purpose === "references" && item.steps.some(step => step.reference?.id === "protagonist")); assert(refs);
    const board = { title: "巨猫接下班-双角色参考实测", shots: [{ index: 7, start: 0, end: 3, duration: 3,
      summary: "东亚女主角坐在伸进办公室的巨猫前爪上", characters: ["protagonist", "giant_cat"], sceneId: "office", continuity: "office",
      action: "办公室内朝破碎落地窗拍摄的全景。巨型奶油白长毛猫留在高楼窗外，将一只前爪水平伸进窗洞，掌心朝上像宽大的软坐垫。参考照片中的东亚成年女主角侧坐在这只前爪的粉色肉垫上，臀部确实接触肉垫，屈膝，双腿自然垂向爪边，双手放在膝上，脸部清晰可见。她保持正常成年人体型、原照片的黑发、浅蓝细条纹衬衫、米色长裤和黑腰带；不是缩小人或另一名女性。猫的前肢与身体连接，猫脸在窗外后方，女主全身高度约为猫前爪宽度的一半；室内前景有少量玻璃碎片，背景高楼可见。单幅完整画面，不出现同事。",
      promptVideo: "女主角坐稳在巨猫掌心，猫爪轻轻抬起；保持人物脸型、服装、接触点与办公室空间。" }],
      director: { ...refs.config, width: 480, height: 864, musicPrompt: "", cues: [], sceneImages: [],
        style: "写实电影摄影，真实人物与毛发质感，冷蓝灰现代办公室，窗外阴天柔和日光，自然皮肤纹理，统一低饱和蓝灰色板；人物与巨猫同一真实世界，禁止动画、插画、玩偶与卡通大眼风格。",
        cast: ["protagonist", "giant_cat"].map(id => { const step = refs.steps.find(item => item.reference?.id === id); assert(step?.output); return { id, name: step.reference.name, description: step.reference.description, images: [step.output.url] }; }),
        scenes: [{ id: "office", name: "高层开放式办公室", description: "现代高层开放式办公室，落地玻璃窗、办公桌、红色椅子，窗外城市天际线；冷蓝灰环境与柔和日光。", images: [refs.steps.find(item => item.reference?.kind === "scene").output.url] }] } };
    const project = await api("/api/storyboard/projects", "POST", board);
    run = await api("/api/director/runs", "POST", { projectId: project.id, version: project.version, shots: [7], config: board.director, purpose: "images" });
    writeFileSync(manifest, JSON.stringify(run, null, 2));
  }
  if (run.status === "paused") await api(`/api/director/runs/${run.id}/resume`, "POST", {});
  let previous = "";
  for (;;) {
    run = await api(`/api/director/runs/${run.id}`); const state = `${run.status} ${run.steps.map(step => step.status).join(" ")}`;
    if (state !== previous) { console.log(state); previous = state; writeFileSync(manifest, JSON.stringify(run, null, 2)); }
    if (run.status !== "running") break; await sleep(2000);
  }
  assert.equal(run.status, "ready", run.error); assert.equal(run.steps.length, 1);
  const step = run.steps[0]; assert.equal(step.request.mode, "i2i"); assert.equal(step.request.referenceImageUrls.length, 3);
  assert(step.request.prompt.includes('<Picture 1>：角色“女主角”')); assert(step.request.prompt.includes('<Picture 2>：角色“巨猫”'));
  const response = await fetch(base + step.output.url); assert(response.ok);
  writeFileSync(path.join(root, "paw-result.png"), Buffer.from(await response.arrayBuffer()));
  console.log(JSON.stringify({ image: path.join(root, "paw-result.png"), realImages: 1, inputReferences: 3, reviewRequired: true, UI_READY: base }));
  if (process.argv.includes("--ui")) { console.log(`Close acceptance by creating ${path.join(root, "finish-ui")}`); while (!existsSync(path.join(root, "finish-ui"))) await sleep(1000); }
} finally {
  writeFileSync(path.join(root, "server.log"), log);
  if (child.exitCode === null) { const exit = once(child, "exit"); child.kill(); await exit; }
}
