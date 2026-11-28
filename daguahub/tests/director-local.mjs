// Explicit opt-in local GPU acceptance. Keeps evidence/data; never calls external AI services.
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import path from "node:path";
import net from "node:net";
import { fileURLToPath } from "node:url";
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const root = path.resolve(repo, "../analysis/director-20261108/local"); mkdirSync(root, { recursive: true });
const stage = process.argv.includes("--two") ? "two" : "single";
assert(process.argv.includes("--generate"), "Add --generate to authorize local GPU work explicitly");
const base = "http://127.0.0.1:5173";
const probe = net.createServer(); await new Promise((resolve, reject) => { probe.once("error", reject); probe.listen(5173, "127.0.0.1", resolve); }); await new Promise(resolve => probe.close(resolve));
const comfy = await (await fetch("http://127.0.0.1:8188/queue")).json();
assert(!comfy.queue_running.length && !comfy.queue_pending.length, "Comfy queue is occupied; no new work submitted");
const formal = await (await fetch("http://127.0.0.1:8765/api/jobs")).json(); assert(!formal.active, "Workbench already has active jobs");
let log = "";
const child = spawn(process.execPath, ["apps/server/dist/index.js"], { cwd: repo, windowsHide: true, stdio: ["ignore", "pipe", "pipe"],
  env: { ...process.env, DAGUAHUB_DATA: path.join(root, "data"), DAGUAHUB_PORT: "5173", DAGUAHUB_URL: base,
    COMFY_URL: "http://127.0.0.1:8188", LOG_LEVEL: "warn" } });
child.stdout.on("data", data => { log += data; }); child.stderr.on("data", data => { log += data; });
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function api(url, method = "GET", body) {
  const response = await fetch(base + url, { method, signal: AbortSignal.timeout(30_000), ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }) });
  const result = await response.json(); assert(response.ok, JSON.stringify(result)); return result;
}
try {
  for (let i = 0; i < 100; i++) { if (child.exitCode !== null) throw new Error(log); try { await api("/api/health"); break; } catch (error) { if (i === 99) throw error; } await sleep(100); }
  const manifest = path.join(root, `${stage}.json`); let run;
  if (existsSync(manifest)) {
    const saved = JSON.parse(readFileSync(manifest, "utf8")); run = await api(`/api/director/runs/${saved.id}`);
  } else {
    const voices = (await api("/api/director/voices")).voices;
    const female = voices.find(item => item.language === "zh-CN" && item.gender === "Female");
    const male = voices.find(item => item.language === "zh-CN" && item.gender === "Male"); assert(female && male);
    const board = await api("/api/storyboard/script", "POST", { mode: "local", title: `真实本机${stage === "two" ? "双镜" : "单镜"}验收`, text:
      "[2s] 场景：无文字的暖色家门口\n画面：A single orange tabby cat with a blue collar sits beside a closed plain wooden door, warm evening light, eye-level medium shot, realistic fur, clean composition, no signs or lettering\n女主人：来啦。" +
      (stage === "two" ? "\n\n[2s] 场景：无文字的暖色家门口\n画面：Close-up of the same orange tabby cat with a blue collar at the same plain wooden door, the cat gently lifts its head and looks toward the door, warm evening light, realistic cinematic shot, no signs or lettering\n旁白：回家。" : "") });
    Object.assign(board.director, { width: 256, height: 256, imageWorkflow: "qwen-turbo", continuity: "motion",
      style: "Photoreal cinematic, one small orange tabby cat, blue fabric collar, same plain wooden door, warm evening lighting, no text anywhere.",
      musicPrompt: stage === "two" ? "Gentle warm piano, soft acoustic instrumental, light playful cat homecoming mood, no vocals, no singing, no speech" : "" });
    for (const member of board.director.cast) member.voice = member.name === "旁白" ? male.id : female.id;
    for (const shot of board.shots) shot.characters = [];
    if (stage === "two") { const fx = await api("/api/director/sfx", "POST", { preset: "ding" }); board.director.cues = [{ id: "door-chime", kind: "sfx", shot: 2, offset: 1, gain: .35, url: fx.url }]; }
    const project = await api("/api/storyboard/projects", "POST", board);
    run = await api("/api/director/runs", "POST", { projectId: project.id, version: project.version, shots: board.shots.map(shot => shot.index), config: board.director });
    writeFileSync(manifest, JSON.stringify(run, null, 2));
  }
  if (run.status === "paused") await api(`/api/director/runs/${run.id}/resume`, "POST", {});
  if (run.status === "blocked" && process.argv.includes("--retry-confirmed")) await api(`/api/director/runs/${run.id}/retry`, "POST", {});
  let previous = "";
  for (;;) {
    run = await api(`/api/director/runs/${run.id}`);
    const state = `${run.status} ${run.steps.map(step => `${step.kind}:${step.status}`).join(" ")}`;
    if (state !== previous) { console.log(state); previous = state; writeFileSync(manifest, JSON.stringify(run, null, 2)); }
    if (run.status !== "running") break;
    await sleep(2000);
  }
  assert.equal(run.status, "ready", run.error);
  for (const step of run.steps) {
    assert(step.output, "Missing real output");
    const response = await fetch(base + step.output.url); assert(response.ok);
    const file = path.join(root, `${stage}-${step.shot}-${step.kind}${path.extname(step.output.filename)}`);
    writeFileSync(file, Buffer.from(await response.arrayBuffer()));
    if (step.kind === "video") {
      const streams = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-count_frames", "-show_streams", "-of", "json", file], { encoding: "utf8", windowsHide: true })).streams;
      assert(!streams.some(stream => stream.codec_type === "audio" || stream.codec_type === "subtitle"));
      const video = streams.find(stream => stream.codec_type === "video"); assert.equal(Number(video.nb_read_frames), 48);
      execFileSync("ffmpeg", ["-v", "error", "-y", "-i", file, "-vf", "fps=1,scale=256:256,tile=2x1", "-frames:v", "1", path.join(root, `${stage}-${step.shot}-frames.jpg`)], { windowsHide: true });
    }
  }
  const prepared = await api(`/api/director/runs/${run.id}/audio`, "POST", {});
  let audio;
  do { await sleep(500); audio = (await api(`/api/director/media?runId=${run.id}`)).jobs.find(job => job.id === prepared.id); } while (audio.status === "running");
  assert.equal(audio.status, "ready", audio.error); writeFileSync(path.join(root, `${stage}-audio.json`), JSON.stringify(audio, null, 2));
  console.log(JSON.stringify({ stage, runId: run.id, realOutputs: run.steps.length, audioTracks: audio.tracks.length, readyForVisualReview: true, evidence: root }));
} finally {
  writeFileSync(path.join(root, `${stage}-server.log`), log);
  if (child.exitCode === null) { const exited = once(child, "exit"); child.kill(); await exited; }
}
