// Build first. Real Hub + FFmpeg/SAPI; fake Comfy only. --ui keeps the isolated app open.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const base = "http://127.0.0.1:5173";
const probe = net.createServer(); await new Promise((resolve, reject) => { probe.once("error", reject); probe.listen(5173, "127.0.0.1", resolve); }); await new Promise(resolve => probe.close(resolve));
const root = mkdtempSync(path.join(os.tmpdir(), "daguahub-director-smoke-"));
const native = path.join(root, "native"); mkdirSync(native);
const ffmpeg = args => execFileSync("ffmpeg", ["-v", "error", "-nostdin", "-n", ...args], { windowsHide: true });
for (const [index, color] of [[1, "red"], [2, "blue"]]) ffmpeg(["-f", "lavfi", "-i", `color=c=${color}:s=256x256`, "-frames:v", "1", path.join(native, `image-${index}.png`)]);
ffmpeg(["-f", "lavfi", "-i", "testsrc2=s=256x256:r=24:d=5.166666667", "-f", "lavfi", "-i", "sine=frequency=1000:sample_rate=48000:duration=5.166666667", "-c:v", "libx264", "-preset", "ultrafast", "-c:a", "aac", path.join(native, "native.mp4")]);
ffmpeg(["-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000:duration=8", path.join(native, "music.wav")]);
const sha = data => createHash("sha256").update(data).digest("hex");
const original = sha(readFileSync(path.join(native, "native.mp4")));
const prompts = [], uploads = [], histories = new Map(); let imageCount = 0;
let finishUI; const waitUI = new Promise(resolve => { finishUI = resolve; });
const mock = createServer(async (request, response) => {
  try {
    let body = {};
    if (request.url === "/finish") { finishUI(); body = { closing: true }; }
    else if (request.url === "/chat/completions") {
      const chunks = []; for await (const chunk of request) chunks.push(chunk);
      const input = JSON.parse(Buffer.concat(chunks).toString()); const text = JSON.parse(input.messages.at(-1).content);
      const cast = text.cast.map((member, index) => ({ ...member, description: member.description || `角色 ${index + 1}，固定蓝色衣服，黑发` }));
      const plan = { cast, scenes: [{ id: "door", name: "家门口", description: "木门，暖色灯光" }],
        shots: text.shots.map((shot, index) => ({ index: shot.index, summary: index ? "男孩蹲下抚摸橘猫" : "女孩看着门前的橘猫", characters: cast[index % cast.length] ? [cast[index % cast.length].id] : [], sceneId: "door" })) };
      body = { choices: [{ message: { content: JSON.stringify(plan) } }] };
    } else if (request.url === "/prompt") {
      const chunks = []; for await (const chunk of request) chunks.push(chunk);
      const graph = JSON.parse(Buffer.concat(chunks).toString()).prompt; prompts.push(graph);
      const nodes = Object.values(graph); const video = nodes.some(node => node.class_type === "CreateVideo");
      const music = nodes.some(node => node.class_type.startsWith("SaveAudio"));
      const filename = video ? "native.mp4" : music ? "music.wav" : `image-${++imageCount}.png`;
      if (!video && !music && imageCount > 2) writeFileSync(path.join(native, filename), readFileSync(path.join(native, `image-${imageCount % 2 ? 1 : 2}.png`)));
      const id = `fake-${prompts.length}`;
      histories.set(id, { status: { status_str: "success" }, outputs: { result: { [music ? "audio" : "images"]: [{ filename, subfolder: "", type: "output" }] } } });
      body = { prompt_id: id, node_errors: {} };
    } else if (request.url === "/upload/image") {
      const chunks = []; for await (const chunk of request) chunks.push(chunk);
      const form = await new Response(Buffer.concat(chunks), { headers: { "Content-Type": request.headers["content-type"] } }).formData();
      const image = form.get("image"); assert(image && typeof image !== "string"); const name = `input-${uploads.length}${path.extname(image.name)}`;
      uploads.push({ name, hash: sha(Buffer.from(await image.arrayBuffer())) }); body = { name, subfolder: "" };
    } else if (request.url?.startsWith("/history/")) { const id = request.url.slice(9); body = histories.has(id) ? { [id]: histories.get(id) } : {}; }
    else if (request.url === "/queue") body = { queue_running: [], queue_pending: [] };
    else if (request.url?.startsWith("/view?")) {
      const url = new URL(request.url, base); const file = path.resolve(native, url.searchParams.get("subfolder") || "", url.searchParams.get("filename") || "");
      const rel = path.relative(native, file); assert(!rel.startsWith("..") && !path.isAbsolute(rel));
      response.writeHead(200, { "Content-Type": file.endsWith(".png") ? "image/png" : file.endsWith(".wav") ? "audio/wav" : "video/mp4" }); response.end(readFileSync(file)); return;
    }
    response.writeHead(200, { "Content-Type": "application/json" }); response.end(JSON.stringify(body));
  } catch (error) { response.writeHead(500); response.end(String(error)); }
});
await new Promise(resolve => mock.listen(0, "127.0.0.1", resolve)); const address = mock.address(); assert(address && typeof address !== "string");
// Explicit isolated fake provider: the guided-flow harness must never contact the configured real AI service.
writeFileSync(path.join(root, "rewrite-settings.json"), JSON.stringify({ apiKey: "fixture-only", model: "fixture", proxy: "", baseUrl: `http://127.0.0.1:${address.port}` }));
let child, log = "";
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
async function api(url, method = "GET", body, expected = 200) {
  const response = await fetch(base + url, { method, signal: AbortSignal.timeout(30_000), ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }) });
  const result = await response.json(); assert.equal(response.status, expected, JSON.stringify(result)); return result;
}
async function launch() {
  child = spawn(process.execPath, ["apps/server/dist/index.js"], { cwd: repo, windowsHide: true, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env,
    DAGUAHUB_DATA: root, DAGUAHUB_PORT: "5173", DAGUAHUB_URL: base, COMFY_OUTPUT_DIR: native,
    COMFY_URL: `http://127.0.0.1:${address.port}`, DAGUAHUB_MCP_TOKEN: "isolated-director-token", LOG_LEVEL: "warn" } });
  child.stdout.on("data", data => { log += data; }); child.stderr.on("data", data => { log += data; });
  for (let i = 0; i < 100; i++) { if (child.exitCode !== null) throw new Error(log); try { await api("/api/health"); return; } catch (error) { if (i === 99) throw error; } await pause(100); }
}
async function stop() { if (child && child.exitCode === null) { const exited = once(child, "exit"); child.kill(); await exited; } }
async function runDone(id) {
  for (let i = 0; i < 200; i++) { const run = await api(`/api/director/runs/${id}`); if (run.status !== "running") { assert.equal(run.status, "ready", run.error); return run; } await pause(100); }
  throw new Error("Run timeout");
}
async function mediaDone(runId, id) {
  for (let i = 0; i < 300; i++) { const job = (await api(`/api/director/media?runId=${runId}`)).jobs.find(item => item.id === id); if (job.status !== "running") { assert.equal(job.status, "ready", job.error); return job; } await pause(100); }
  throw new Error("Media timeout");
}
try {
  await launch();
  assert.equal((await api("/api/health")).directorRevision, 3);
  const voices = (await api("/api/director/voices")).voices;
  const female = voices.find(item => item.language === "zh-CN" && item.gender === "Female");
  const male = voices.find(item => item.language === "zh-CN" && item.gender === "Male"); assert(female && male);
  const board = await api("/api/storyboard/script", "POST", { title: "导演台隔离验收", mode: "local", text: "[3.5s] 场景：家门口\n画面：橘猫走到门前停下\n女孩：回家啦。\n\n[3.5s] 场景：家门口\n画面：男孩蹲下摸猫\n男孩：乖猫猫。" });
  board.director.width = 256; board.director.height = 256; board.director.imageWorkflow = "qwen-turbo"; board.director.continuity = "motion"; board.director.musicPrompt = "warm instrumental piano";
  board.director.cast[0].voice = female.id; board.director.cast[1].voice = male.id;
  const fx = await api("/api/director/sfx", "POST", { preset: "tap" });
  board.director.cues = [{ id: "touch", kind: "sfx", shot: 2, offset: 1, gain: .5, url: fx.url }];
  const project = await api("/api/storyboard/projects", "POST", board, 201);
  const fxName = fx.url.split("/").at(-1);
  const protectedDelete = await api("/api/library/delete", "POST", { items: [{ source: "upload", path: fxName }] });
  assert.equal(protectedDelete.deleted.length, 0); assert.equal(protectedDelete.skipped.length, 1);
  await api("/api/library", "DELETE", { source: "upload", path: fxName }, 409);
  assert(readFileSync(path.join(root, "assets", fxName)).length > 0);
  const created = await api("/api/director/runs", "POST", { projectId: project.id, version: project.version, shots: [1, 2], config: board.director }, 201);
  await api(`/api/director/runs/${created.id}/resume`, "POST", {}); await api(`/api/director/runs/${created.id}/resume`, "POST", {});
  const run = await runDone(created.id); assert.equal(prompts.length, 5);
  for (const index of [1, 2]) {
    const image = run.steps.find(step => step.shot === index && step.kind === "image"); const video = run.steps.find(step => step.shot === index && step.kind === "video");
    assert(image && video); assert.equal(video.request.referenceImageUrls[0], image.output.url); assert.equal(video.request.generateAudio, false);
  }
  assert.equal(run.steps[3].request.mode, "ref2v"); assert(run.steps[3].request.referenceVideoUrls.length === 1);
  const first = run.steps[0]; const repeat = await api("/api/generate", "POST", first.request); assert.equal(repeat.job.id, first.jobId); assert.equal(prompts.length, 5);
  const prepared = await mediaDone(run.id, (await api(`/api/director/runs/${run.id}/audio`, "POST", {})).id);
  assert.equal(prepared.tracks.length, 4, JSON.stringify(prepared)); assert.equal(prepared.tracks.find(track => track.id === "touch").start, 4.5);
  assert.equal(new Set(prepared.tracks.filter(track => track.kind === "dialogue").map(track => track.voice)).size, 2);
  await api(`/api/director/runs/${run.id}/export`, "POST", { audioId: prepared.id }, 409);
  for (const index of [1, 2]) await api(`/api/director/runs/${run.id}/review`, "POST", { shot: index, approved: true });
  await api(`/api/director/runs/${run.id}/export`, "POST", { audioId: prepared.id }, 409);
  await api(`/api/director/media/${prepared.id}/review`, "POST", { approved: true });
  const film = await mediaDone(run.id, (await api(`/api/director/runs/${run.id}/export`, "POST", { audioId: prepared.id })).id);
  const measured = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-count_frames", "-show_streams", "-of", "json", path.join(root, "assets", film.output.filename)], { windowsHide: true, encoding: "utf8" }));
  const video = measured.streams.find(stream => stream.codec_type === "video"); assert.equal(Number(video.nb_read_frames), 168); assert.equal(Number(video.duration), 7);
  assert(measured.streams.some(stream => stream.codec_type === "audio")); assert(!measured.streams.some(stream => stream.codec_type === "subtitle"));
  assert.equal(sha(readFileSync(path.join(native, "native.mp4"))), original);
  await stop(); await launch();
  assert.deepEqual((await api(`/api/director/media?runId=${run.id}`)).jobs.find(job => job.id === film.id), film);
  const guidedBoard = await api("/api/director/reference-plan", "POST", board);
  assert.deepEqual(guidedBoard.shots.map(({ index, duration, action, dialogue }) => ({ index, duration, action, dialogue })), board.shots.map(({ index, duration, action, dialogue }) => ({ index, duration, action, dialogue })));
  let guided = await api("/api/storyboard/projects", "POST", { ...guidedBoard, title: "新手分步验收" }, 201);
  const refs = await api("/api/director/runs", "POST", { projectId: guided.id, version: guided.version, shots: [1, 2], config: guided.storyboard.director, purpose: "references" }, 201);
  await api(`/api/director/runs/${refs.id}/resume`, "POST", {}); const refsReady = await runDone(refs.id); assert.equal(refsReady.steps.length, 3);
  for (const graph of prompts.slice(-3)) assert(Object.values(graph).some(node => node.class_type === "SaveImage" && node.inputs.filename_prefix.startsWith("daguahub/新手分步验收-")));
  for (const step of refsReady.steps) {
    const collection = step.reference.kind === "cast" ? guided.storyboard.director.cast : guided.storyboard.director.scenes;
    collection.find(item => item.id === step.reference.id).images = [step.output.url];
  }
  guided = await api(`/api/storyboard/projects/${guided.id}`, "PUT", { version: guided.version, storyboard: guided.storyboard });
  const images = await api("/api/director/runs", "POST", { projectId: guided.id, version: guided.version, shots: [1, 2], config: guided.storyboard.director, purpose: "images" }, 201);
  await api(`/api/director/runs/${images.id}/resume`, "POST", {}); const imagesReady = await runDone(images.id); assert.equal(imagesReady.steps.length, 2);
  assert.equal(imagesReady.imagePromptRevision, 3);
  for (const step of imagesReady.steps) assert.equal(step.request.referenceImageUrls.length, 2);
  const filmInput = { projectId: guided.id, version: guided.version, shots: [1, 2], config: guided.storyboard.director, purpose: "film", sourceRunId: images.id };
  await api("/api/director/runs", "POST", filmInput, 409);
  for (const index of [1, 2]) await api(`/api/director/runs/${images.id}/review`, "POST", { shot: index, approved: true });
  await api("/api/director/runs", "POST", { ...filmInput, config: { ...filmInput.config, style: "changed identity" } }, 409);
  const guidedFilm = await api("/api/director/runs", "POST", filmInput, 201); const beforeVideo = prompts.length;
  await api(`/api/director/runs/${guidedFilm.id}/resume`, "POST", {}); await runDone(guidedFilm.id);
  assert.equal(prompts.length - beforeVideo, 3); // two videos + music; approved images are not generated again
  const guidedAudio = await mediaDone(guidedFilm.id, (await api(`/api/director/runs/${guidedFilm.id}/audio`, "POST", {})).id);
  assert.equal(guidedAudio.tracks.length, 4);
  const sequential = await mediaDone(guidedFilm.id, (await api(`/api/director/runs/${guidedFilm.id}/audio`, "POST", { scriptDialogue: false, cues: [
    { id: "first-line", kind: "dialogue", shot: 1, offset: 0, gain: .9, speaker: board.director.cast[0].id, url: fx.url, autoSequence: true },
    { id: "second-line", kind: "dialogue", shot: 1, offset: 0, gain: .9, speaker: board.director.cast[1].id, url: fx.url, autoSequence: true }
  ] })).id);
  assert.equal(sequential.tracks.length, 3); // two current lines plus generated music; frozen script dialogue is disabled
  const lines = sequential.tracks.filter(track => track.kind === "dialogue");
  assert.equal(lines[0].start, 0); assert(lines[1].start >= lines[0].duration + .079);
  const target = guided.storyboard.director.cast[0];
  const regenerated = await api("/api/director/runs", "POST", { projectId: guided.id, version: guided.version, shots: [1], config: guided.storyboard.director,
    purpose: "references", referenceTargets: [{ kind: "cast", id: target.id }] }, 201);
  await api(`/api/director/runs/${regenerated.id}/resume`, "POST", {});
  const regeneratedReady = await runDone(regenerated.id); assert.equal(regeneratedReady.steps.length, 1);
  assert.equal(regeneratedReady.steps[0].reference.id, target.id);
  assert.notEqual(regeneratedReady.steps[0].request.seed, refsReady.steps.find(step => step.reference.id === target.id).request.seed);
  guided.storyboard.shots[0].promptImage = "Same girl sitting on the giant cat paw; retain face and wardrobe.";
  guided.storyboard.shots[0].useSceneReference = false;
  guided.storyboard.shots[0].refs = [imagesReady.steps[0].output.url];
  guided = await api(`/api/storyboard/projects/${guided.id}`, "PUT", { version: guided.version, storyboard: guided.storyboard });
  const revised = await api("/api/director/runs", "POST", { projectId: guided.id, version: guided.version, shots: [1], config: guided.storyboard.director, purpose: "images" }, 201);
  await api(`/api/director/runs/${revised.id}/resume`, "POST", {}); const revisedReady = await runDone(revised.id);
  assert.equal(revisedReady.shots[0].useSceneReference, false);
  assert.equal(revisedReady.steps[0].request.referenceImageUrls.length, 2); assert(revisedReady.steps[0].request.prompt.includes("动作与构图参考"));
  await api(`/api/director/runs/${revised.id}/review`, "POST", { shot: 1, approved: true });
  const combined = await api("/api/director/runs", "POST", { projectId: guided.id, version: guided.version, shots: [1, 2], config: guided.storyboard.director,
    purpose: "film", sourceRunIds: [images.id, revised.id] }, 201);
  assert.equal(combined.steps[0].output.url, revisedReady.steps[0].output.url); assert.equal(combined.steps[2].output.url, imagesReady.steps[1].output.url);
  const beforeCombined = prompts.length; await api(`/api/director/runs/${combined.id}/resume`, "POST", {}); await runDone(combined.id);
  assert.equal(prompts.length - beforeCombined, 3);
  const report = { twoShotsAutomatic: true, matchingShotImages: true, previousMotionReference: true, duplicateRequestReused: true,
    roleVoices: 2, actionSfxAt: 4.5, generatedMusicReused: true, visualAndAudioReviewEnforced: true,
    duration: 7, fps: 24, frames: 168, audio: true, subtitleStream: false, persistedAfterRestart: true, originalUnchanged: true,
    namedRoleAndSceneReferences: true, shotReferenceAssignment: true, approvedImagesReused: true, changedInputsRejected: true, currentDialogueSequential: true,
    targetedReferenceRegeneration: true, scenePhotoOptOut: true, poseReferenceMapped: true, singleShotRegeneration: true, multipleImageVersionsReused: true,
    fakeModelCalls: prompts.length, realModelCalls: 0 };
  writeFileSync(path.join(root, "validation.json"), JSON.stringify(report, null, 2)); console.log(JSON.stringify(report, null, 2));
  if (process.env.DAGUAHUB_SMOKE_EVIDENCE) { mkdirSync(process.env.DAGUAHUB_SMOKE_EVIDENCE, { recursive: true }); writeFileSync(path.join(process.env.DAGUAHUB_SMOKE_EVIDENCE, "http-validation.json"), JSON.stringify(report, null, 2)); }
  if (process.argv.includes("--ui")) { await api("/api/storyboard/projects", "POST", { ...board, title: "新手点击验收" }, 201); console.log(JSON.stringify({ UI_READY: base, fixtureRoot: root, finish: `http://127.0.0.1:${address.port}/finish` })); await waitUI; }
} finally {
  await stop(); await new Promise(resolve => mock.close(resolve));
  const rel = path.relative(os.tmpdir(), root); assert(!rel.startsWith("..") && !path.isAbsolute(rel) && rel.startsWith("daguahub-director-smoke-"));
  rmSync(root, { recursive: true, force: true });
}
