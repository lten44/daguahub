import Fastify from "fastify";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import type { GenerateImageRequest, JobSnapshot } from "@daguahub/core";
import { Director, directorConfig, type DirectorJobs } from "./drama/director.js";
import { registerStoryboardProjects } from "./drama/storyboardProjects.js";
import { inputHash, registerGenerationIntents, GenerationNotSubmitted } from "./generationIntents.js";

const resources: Array<() => Promise<void>> = [];
afterEach(async () => { for (const close of resources.splice(0).reverse()) await close(); });
async function setup(overrides: Partial<DirectorJobs> = {}) {
  const db = new DatabaseSync(":memory:"); const app = Fastify(); registerStoryboardProjects(app, db);
  const shots = [1, 2].map(index => ({ index, start: (index - 1) * 2, end: index * 2, duration: 2,
    action: `shot ${index}`, continuity: "room", characters: ["cat"] }));
  const project = (await app.inject({ method: "POST", url: "/api/storyboard/projects", payload: { title: "film", shots } })).json<{ id: string }>();
  const requests: GenerateImageRequest[] = []; const jobs = new Map<string, JobSnapshot>();
  const dependencies: DirectorJobs = {
    submit: async request => {
      requests.push(request); const id = `job-${requests.length}`;
      const kind = request.mode === "t2m" ? "audio" : request.mode === "i2i" || request.mode === "t2i" ? "image" : "video";
      const job: JobSnapshot = { id, promptId: id, status: "succeeded", startedAt: Date.now(), finishedAt: Date.now(),
        outputs: [{ filename: id, subfolder: "", type: "output", url: `/api/preview?filename=${id}`, kind }] };
      jobs.set(id, job); return job;
    }, read: async id => { const job = jobs.get(id); if (!job) throw new Error("missing"); return job; },
    recover: () => undefined, cancel: async id => { const job = jobs.get(id); if (!job) throw new Error("missing"); return job; },
    busy: () => false, exists: async () => true, context: async output => output.url,
    lastFrame: async () => "/api/assets/motion-last-test.png", ...overrides,
  };
  const director = new Director(db, dependencies, 1);
  resources.push(async () => { await director.close(); await app.close(); db.close(); });
  const config = directorConfig.parse({ cast: [{ id: "cat", name: "Cat", description: "orange cat, blue collar", images: [] }], continuity: "motion" });
  return { db, director, project, requests, jobs, config };
}
async function finished(director: Director, id: string) {
  for (let i = 0; i < 100; i++) {
    const run = director.get(id); if (run.status !== "running") return run;
    await new Promise(resolve => setTimeout(resolve, 2));
  }
  throw new Error("test execution timeout");
}
describe("director durable sequential execution", () => {
  it("honors the selected edit model and stores spatial anchors in the actual request", async () => {
    const { db, director, project, config, requests } = await setup();
    config.cast[0].images = ["/api/assets/cat.png"]; config.imageEditModel = "moss-edit";
    const shot = { index: 1, start: 0, end: 2, duration: 2, action: "cat paw beside window", characters: ["cat"], staging: "猫在楼外，爪垫朝上" };
    db.prepare("UPDATE storyboard_projects SET document_json = ? WHERE id = ?").run(JSON.stringify({ shots: [shot] }), project.id);
    const images = director.create(project.id, 1, [1], config, "images");
    await director.resume(images.id); expect((await finished(director, images.id)).status).toBe("ready");
    const imageFinishedAt = director.get(images.id).finishedAt;
    expect(imageFinishedAt).toBeGreaterThanOrEqual(images.createdAt);
    expect(requests[0]).toMatchObject({ modelId: "moss-edit", mode: "i2i", referenceImageUrls: ["/api/assets/cat.png"] });
    expect(requests[0].prompt).toContain(shot.staging); expect(director.get(images.id).shots[0].staging).toBe(shot.staging);
    director.review(images.id, 1, true);
    expect(director.get(images.id).finishedAt).toBe(imageFinishedAt);
    const film = director.create(project.id, 1, [1], config, "film", images.id);
    await director.resume(film.id); expect((await finished(director, film.id)).status).toBe("ready");
    expect(requests[1].prompt).toContain(shot.staging);
    config.sceneImages = ["/api/assets/room.png"];
    expect(() => director.create(project.id, 1, [1], config, "images")).toThrow("当前有 2 张");
    config.sceneImages = [];
    db.prepare("UPDATE storyboard_projects SET document_json = ? WHERE id = ?").run(JSON.stringify({ shots: [{ ...shot, promptNeedsSync: true }] }), project.id);
    expect(() => director.create(project.id, 1, [1], config, "images")).toThrow("同步提示词");
    expect(requests).toHaveLength(2);
  });
  it("generates MiniMax identity references at its verified size independently of film dimensions", async () => {
    const { director, project, config, requests } = await setup(); config.imageWorkflow = "minimax-image-text";
    const run = director.create(project.id, 1, [1], config, "references");
    await director.resume(run.id); expect((await finished(director, run.id)).status).toBe("ready");
    expect(requests[0]).toMatchObject({ workflowId: "minimax-image-text", width: 1024, height: 1024, mode: "t2i" });
    expect(director.get(run.id).config).toMatchObject({ width: 480, height: 864 });
  });
  it("rejects dialogue fields and impossible reference ordinals before any generation or run creation", async () => {
    const { db, director, project, config, requests } = await setup();
    for (const promptVideo of ["<d>[Chinese] 回家</d>", "overall_soundscape: talking", "Use <Picture 99>", "Use @视频9"]) {
      const board = { shots: [{ index: 1, start: 0, end: 2, duration: 2, action: "cat on a paw", characters: ["cat"], promptVideo }] };
      db.prepare("UPDATE storyboard_projects SET document_json = ? WHERE id = ?").run(JSON.stringify(board), project.id);
      expect(() => director.create(project.id, 1, [1], config, "film")).toThrow();
      expect(requests).toHaveLength(0); expect(director.list()).toHaveLength(0);
    }
  });
  it("regenerates only the requested existing reference with a fresh stable request and shared style", async () => {
    const { director, project, config, requests } = await setup();
    config.cast[0].images = ["/api/assets/old-cat.png"]; config.style = "统一二维动画，暖色";
    const run = director.create(project.id, 1, [1], config, "references", undefined, { referenceTargets: [{ kind: "cast", id: "cat" }] });
    await director.resume(run.id); expect((await finished(director, run.id)).status).toBe("ready");
    expect(requests).toHaveLength(1); expect(requests[0].prompt).toContain(config.style); expect(requests[0].prompt).toContain("orange cat, blue collar");
    expect(director.get(run.id).config.cast[0].images).toEqual(["/api/assets/old-cat.png"]);
    expect(() => director.create(project.id, 1, [1], config, "references", undefined, { referenceTargets: [{ kind: "cast", id: "missing" }] })).toThrow("不存在");
  });
  it("keeps unedited shots usable after single-shot regeneration and composes their latest reviewed takes", async () => {
    const { db, director, project, config, requests } = await setup(); config.cast[0].images = ["/api/assets/cat.png"];
    const first = director.create(project.id, 1, [1, 2], config, "images"); await director.resume(first.id); await finished(director, first.id);
    director.review(first.id, 1, true); director.review(first.id, 2, true);
    const row = db.prepare("SELECT document_json FROM storyboard_projects WHERE id = ?").get(project.id);
    const board = JSON.parse(String(row?.document_json)); board.shots[0].promptImage = "cat sitting ON the paw, not a table";
    db.prepare("UPDATE storyboard_projects SET document_json = ?, version = 2 WHERE id = ?").run(JSON.stringify(board), project.id);
    const revised = director.create(project.id, 2, [1], config, "images"); await director.resume(revised.id); await finished(director, revised.id);
    expect(requests).toHaveLength(3); director.review(revised.id, 1, true);
    const film = director.create(project.id, 2, [1, 2], config, "film", undefined, { sourceRunIds: [first.id, revised.id] });
    expect(film.steps.filter(item => item.kind === "image").map(item => item.output?.url)).toEqual([director.get(revised.id).steps[0].output?.url, director.get(first.id).steps[1].output?.url]);
    expect(film.steps.filter(item => item.kind === "image").every(item => item.status === "succeeded")).toBe(true);
    expect(requests[2].prompt).toContain('<Picture 1>：角色“Cat”'); expect(requests[2].prompt).toContain("统一写实电影摄影");
  });
  it("generates named role/scene references, skips existing images and never renders narrator", async () => {
    const { director, project, config, requests } = await setup();
    const planned = directorConfig.parse({ ...config, cast: [...config.cast,
      { id: "narrator", name: "旁白", description: "", images: [] }, { id: "girl", name: "女孩", description: "blue shirt", images: ["/api/assets/girl.png"] }],
      scenes: [{ id: "room", name: "家门口", description: "wooden door, warm light", images: [] }] });
    const run = director.create(project.id, 1, [1, 2], planned, "references");
    await director.resume(run.id); const ready = await finished(director, run.id);
    expect(ready.status).toBe("ready"); expect(requests).toHaveLength(2);
    expect(requests[0].outputName).toBe("film-角色-Cat"); expect(requests[1].outputName).toBe("film-场景-家门口");
    expect(ready.steps.map(item => item.reference?.id)).toEqual(["cat", "room"]);
  });
  it("persists the scene opt-out and maps an extra pose reference without borrowing its identity", async () => {
    const { db, director, project, config, requests } = await setup();
    config.cast[0].images = ["/api/assets/cat.png"];
    config.scenes = [{ id: "office", name: "办公室", description: "冷蓝灰办公室", images: [] }];
    db.prepare("UPDATE storyboard_projects SET document_json = ? WHERE id = ?").run(JSON.stringify({ shots: [{ index: 1, start: 0, end: 2, duration: 2, action: "cat paw", characters: ["cat"], sceneId: "office", useSceneReference: false, refs: ["/api/assets/pose.png"] }] }), project.id);
    const images = director.create(project.id, 1, [1], config, "images"); await director.resume(images.id); await finished(director, images.id);
    expect(director.get(images.id).shots[0].useSceneReference).toBe(false);
    expect(requests[0].referenceImageUrls).toEqual(["/api/assets/cat.png", "/api/assets/pose.png"]);
    expect(requests[0].prompt).toContain("动作与构图参考"); expect(requests[0].prompt).toContain("冷蓝灰办公室");
    expect(requests[0].prompt).toContain("接触面的朝向");
    expect(requests[0].prompt).not.toContain("参考只用于对应身份、服装与空间");
    expect(requests[0].prompt).toContain("人物年龄与体型遵守角色设定"); expect(requests[0].prompt).not.toContain("人物保持正常成年体型");
    director.review(images.id, 1, true);
    const film = director.create(project.id, 1, [1], { ...config, scenes: [{ ...config.scenes[0], images: ["/api/assets/room-new.png"] }] }, "film", images.id);
    expect(film.steps[0].status).toBe("succeeded");
    await director.resume(film.id); expect((await finished(director, film.id)).status).toBe("ready");
    expect(requests[1].referenceImageUrls).toEqual([director.get(images.id).steps[0].output?.url, "/api/assets/cat.png", "/api/assets/pose.png"]);
    expect(requests[1].prompt).toContain('<Picture 1> is the opening composition');
    expect(requests[1].prompt).toContain('<Subject 1> is the character identity and clothing referenced in <Picture 2>: Cat: orange cat, blue collar');
    expect(requests[1].prompt).toContain('<Picture 3> is an action and staging reference');
    expect(requests[1].prompt).toContain("glass and props change only as specified in the action");
    expect(requests[1].prompt).toContain("contact surfaces and relative body scale");
    expect(requests[1].prompt).toContain("Keep limbs connected to the same body");
    expect(requests[1].prompt).toContain("change contact orientation only when specified");
  });
  it("requires image review, reuses the approved images, and rejects changed script/reference inputs", async () => {
    const { db, director, project, config, requests } = await setup();
    config.cast[0].images = ["/api/assets/cat.png"];
    const images = director.create(project.id, 1, [1, 2], config, "images"); await director.resume(images.id);
    expect((await finished(director, images.id)).status).toBe("ready"); expect(requests).toHaveLength(2);
    expect(() => director.create(project.id, 1, [1, 2], config, "film", images.id)).toThrow("先确认");
    director.review(images.id, 1, true); director.review(images.id, 2, true);
    expect(() => director.create(project.id, 1, [1, 2], { ...config, style: "different" }, "film", images.id)).toThrow("已修改");
    const film = director.create(project.id, 1, [1, 2], { ...config, h3Profile: "lightx2v-4" }, "film", images.id);
    expect(film.steps.filter(item => item.kind === "image").every(item => item.status === "succeeded")).toBe(true);
    await director.resume(film.id); expect((await finished(director, film.id)).status).toBe("ready");
    expect(requests).toHaveLength(4); expect(requests.slice(2).map(item => item.mode)).toEqual(["ref2v", "i2v"]);
    expect(requests.slice(2).every(item => item.h3Profile === "lightx2v-4")).toBe(true);
    const raw = db.prepare("SELECT document_json FROM storyboard_projects WHERE id=?").get(project.id);
    if (!raw || typeof raw.document_json !== "string") throw new Error("fixture missing");
    const document: { shots: { action: string }[] } = JSON.parse(raw.document_json); document.shots[0].action = "changed shot";
    db.prepare("UPDATE storyboard_projects SET document_json=? WHERE id=?").run(JSON.stringify(document), project.id);
    expect(() => director.create(project.id, 1, [1, 2], config, "film", images.id)).toThrow("已修改");
  });
  it("rejects cut-detection placeholder text before any generation", async () => {
    const { db, director, project, config, requests } = await setup();
    db.prepare("UPDATE storyboard_projects SET document_json = ? WHERE id = ?").run(JSON.stringify({ shots: [{ index: 1, start: 0, end: 2, duration: 2, action: "自动切镜结果，请补充画面描述。" }] }), project.id);
    expect(() => director.create(project.id, 1, [1], config)).toThrow("尚未形成画面脚本");
    expect(requests).toHaveLength(0);
  });
  it("keeps legacy images visible but rejects approval and film reuse after an image pipeline change", async () => {
    const { db, director, project, config, requests } = await setup();
    config.cast[0].images = ["/api/assets/cat.png"];
    const images = director.create(project.id, 1, [1], config, "images"); await director.resume(images.id); await finished(director, images.id);
    director.review(images.id, 1, true);
    const old = { ...director.get(images.id), imagePromptRevision: 3 };
    db.prepare("UPDATE director_runs SET state=? WHERE id=?").run(JSON.stringify(old), images.id);
    expect(director.get(images.id).steps[0].output).toBeDefined();
    expect(() => director.review(images.id, 1, true)).toThrow("制作方式已更新");
    expect(() => director.create(project.id, 1, [1], config, "film", images.id)).toThrow("制作方式已更新");
    expect(requests).toHaveLength(1);
    expect(director.review(images.id, 1, false).reviewed).toEqual([]);
  });
  it("serializes concurrent failed-step retries without losing a submitted job", async () => {
    let release = () => {}; let gated = false; let submits = 0;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const jobs = new Map<string, JobSnapshot>();
    const { director, project, config } = await setup({ submit: async request => {
      submits += 1; const id = `parallel-${submits}`;
      const job: JobSnapshot = { id, promptId: id, startedAt: Date.now(), status: submits === 1 ? "failed" : "succeeded",
        outputs: submits === 1 ? [] : [{ filename: id, subfolder: "", type: "output", url: `/api/preview?filename=${id}`, kind: request.mode === "i2v" ? "video" : "image" }] };
      jobs.set(id, job); return job;
    }, read: async id => { if (gated && id === "parallel-1") await gate;
      const job = jobs.get(id); if (!job) throw new Error("missing"); return job; } });
    const run = director.create(project.id, 1, [1], config); await director.resume(run.id);
    expect((await finished(director, run.id)).status).toBe("blocked");
    await new Promise(resolve => setTimeout(resolve, 0)); gated = true;
    const first = director.retry(run.id), second = director.retry(run.id); release();
    const results = await Promise.allSettled([first, second]);
    expect(results.filter(item => item.status === "fulfilled")).toHaveLength(1);
    expect(results.filter(item => item.status === "rejected")).toHaveLength(1);
    const ready = await finished(director, run.id);
    expect(ready.status).toBe("ready"); expect(submits).toBe(3);
    expect(ready.steps[0].jobId).toBe("parallel-2");
    expect(ready.steps[0].attempts).toHaveLength(1);
  });
  it("keeps submitting cancellation unconfirmed when the eventual cancel fails", async () => {
    let release: (job: JobSnapshot) => void = () => { throw new Error("deferred submit not initialized"); };
    const response = new Promise<JobSnapshot>(resolve => { release = resolve; });
    const { director, project, config } = await setup({ submit: () => response, cancel: async () => { throw new Error("cancel connection lost"); } });
    const run = director.create(project.id, 1, [1], config); await director.resume(run.id);
    expect((await director.pause(run.id, true)).status).toBe("canceling");
    release({ id: "still-running", promptId: "still-running", status: "running", startedAt: Date.now(), outputs: [] });
    for (let i = 0; i < 100 && director.get(run.id).status === "canceling"; i++) await new Promise(resolve => setTimeout(resolve, 2));
    expect(director.get(run.id)).toMatchObject({ status: "blocked", cancelRequested: true });
    expect(director.get(run.id).error).toContain("未确认");
    expect(director.get(run.id).steps[0].jobId).toBe("still-running");
  });
  it("retries a confirmed failed video with a new request while retaining its successful image and old attempt", async () => {
    const requests: GenerateImageRequest[] = []; const jobs = new Map<string, JobSnapshot>();
    let failVideo = true;
    let submits = 0;
    const nextFixture = await setup({ submit: async request => {
      submits += 1; requests.push(request);
      const video = request.mode === "i2v"; const failed = video && failVideo;
      const job: JobSnapshot = { id: `retry-${submits}`, promptId: `retry-${submits}`, startedAt: Date.now(), status: failed ? "failed" : "succeeded",
        outputs: failed ? [] : [{ filename: "out", subfolder: "", type: "output", url: "/api/preview?filename=out", kind: video ? "video" : "image" }] };
      jobs.set(job.id, job); return job;
    }, read: async id => { const job = jobs.get(id); if (!job) throw new Error("missing"); return job; } });
    const target = nextFixture.director.create(nextFixture.project.id, 1, [1], nextFixture.config);
    await nextFixture.director.resume(target.id); const blocked = await finished(nextFixture.director, target.id);
    expect(blocked.status).toBe("blocked"); expect(submits).toBe(2);
    await new Promise(resolve => setTimeout(resolve, 0)); failVideo = false;
    await nextFixture.director.retry(target.id);
    const ready = await finished(nextFixture.director, target.id); expect(ready.status).toBe("ready"); expect(submits).toBe(3);
    expect(ready.steps[1].attempts?.[0]).toMatchObject({ jobId: "retry-2", status: "failed" });
    expect(requests[1].requestId).not.toBe(requests[2].requestId);
  });
  it("allows a definitely unsubmitted step to continue, while explicit empty cast stays empty", async () => {
    let fail = true; let calls = 0;
    const { db, director, project, config } = await setup({ submit: async () => { calls += 1; if (fail) throw new GenerationNotSubmitted("tools missing");
      return { id: "done", promptId: "done", status: "succeeded", startedAt: Date.now(), outputs: [{ filename: "out", subfolder: "", type: "output", url: "/api/preview?filename=out", kind: calls === 2 ? "image" : "video" }] }; } });
    const raw = db.prepare("SELECT document_json FROM storyboard_projects WHERE id = ?").get(project.id);
    if (!raw || typeof raw.document_json !== "string") throw new Error("fixture missing");
    const board: { shots: { characters: string[] }[] } = JSON.parse(raw.document_json); board.shots[0].characters = [];
    db.prepare("UPDATE storyboard_projects SET document_json = ? WHERE id = ?").run(JSON.stringify(board), project.id);
    const run = director.create(project.id, 1, [1], config); await director.resume(run.id); const blocked = await finished(director, run.id);
    expect(blocked.steps[0].status).toBe("pending"); expect(blocked.steps[0].request?.prompt).not.toContain("orange cat, blue collar");
    fail = false; await director.resume(run.id); expect((await finished(director, run.id)).status).toBe("ready"); expect(calls).toBe(3);
  });
  it("uses the matching image, stable role references and previous motion across two shots", async () => {
    const { director, project, requests, config } = await setup();
    const created = director.create(project.id, 1, [1, 2], config);
    await director.resume(created.id); await director.resume(created.id);
    const run = await finished(director, created.id);
    expect(run.status).toBe("ready"); expect(requests).toHaveLength(4);
    expect(requests[1]).toMatchObject({ mode: "i2v", generateAudio: false, productionMode: "storyboard", referenceImageUrls: ["/api/preview?filename=job-1"] });
    expect(requests[3]).toMatchObject({ mode: "i2v", workflowId: "h3-pika", firstFrameUrl: "/api/assets/motion-last-test.png", lastFrameUrl: "/api/preview?filename=job-3" });
    expect(requests[3].prompt).toContain("orange cat, blue collar");
    expect(run.steps.every(step => step.status === "succeeded")).toBe(true);
    await expect(director.resume(run.id)).rejects.toThrow("已结束");
  });
  it("stops on failed/canceled/missing upstream outputs instead of running a video", async () => {
    for (const failure of ["failed", "canceled", "missing"] as const) {
      let submits = 0;
      const { director, project, config } = await setup({ submit: async () => {
        submits += 1; return { id: "bad", promptId: "bad", startedAt: Date.now(), status: failure === "missing" ? "succeeded" : failure, outputs: [] };
      } });
      const run = director.create(project.id, 1, [1], config); await director.resume(run.id);
      expect((await finished(director, run.id)).status).toBe("blocked"); expect(submits).toBe(1);
    }
  });
  it("rejects stale versions and reference overflow before submission", async () => {
    const { director, project, requests, config } = await setup();
    expect(() => director.create(project.id, 2, [1], config)).toThrow("已更新");
    expect(() => director.create(project.id, 1, [1], { ...config, sceneImages: ["/api/assets/1", "/api/assets/2", "/api/assets/3"],
      cast: [{ id: "cat", name: "cat", description: "cat", images: ["/api/assets/4"] }] })).toThrow("超过 3");
    expect(requests).toHaveLength(0); expect(director.list()).toEqual([]);
  });
  it("freezes project inputs and reconciles a waiting job after restart without resubmitting", async () => {
    const { db, director, project, requests, jobs, config } = await setup({ submit: async request => {
      requests.push(request); const job: JobSnapshot = { id: "running", promptId: "running", status: "running", startedAt: Date.now(), outputs: [] };
      jobs.set(job.id, job); return job;
    } });
    const run = director.create(project.id, 1, [1], config); await director.resume(run.id);
    await new Promise(resolve => setTimeout(resolve, 5)); await director.close();
    const pending = director.get(run.id).steps[0]; expect(pending.jobId).toBe("running");
    const next = new Director(db, { submit: async () => { throw new Error("must not resubmit"); },
      recover: () => undefined, read: async () => jobs.get("running")!, exists: async () => true, busy: () => false,
      cancel: async () => jobs.get("running")! }, 1);
    resources.push(() => next.close());
    expect(next.get(run.id).status).toBe("paused");
    const changed = JSON.stringify({ shots: [{ index: 1, start: 0, end: 2, duration: 2, action: "changed" }] });
    db.prepare("UPDATE storyboard_projects SET document_json = ?, version = 2 WHERE id = ?").run(changed, project.id);
    await next.resume(run.id); await new Promise(resolve => setTimeout(resolve, 5)); await next.pause(run.id);
    expect(next.get(run.id).shots[0].action).toBe("shot 1"); expect(requests).toHaveLength(1);
  });
  it("blocks ambiguous submissions on resume, preserves the same request id, and stops after pause", async () => {
    let calls = 0;
    const { director, project, config } = await setup({ submit: async () => { calls += 1; throw new Error("response lost"); } });
    const run = director.create(project.id, 1, [1], config); await director.resume(run.id);
    expect((await finished(director, run.id)).status).toBe("blocked");
    await director.resume(run.id); expect((await finished(director, run.id)).error).toContain("提交结果未确认");
    expect(calls).toBe(1);
    await director.pause(run.id, true); expect(director.get(run.id)).toMatchObject({ status: "blocked", cancelRequested: true });
  });
});
describe("durable generation intent", () => {
  it("allows retries after preflight rejection and blocks concurrent preparation of the same intent", async () => {
    const db = new DatabaseSync(":memory:"); const app = Fastify(); let available = false, submissions = 0;
    const guard = registerGenerationIntents(app, db, () => undefined);
    app.post("/api/generate", async (request, reply) => {
      if (!available) return reply.code(503).send({ error: "missing tools" });
      await new Promise(resolve => setTimeout(resolve, 10));
      guard.submitting("same"); submissions += 1; return { ok: true };
    });
    resources.push(async () => { await app.close(); db.close(); });
    const payload = { requestId: "same", prompt: "cat" };
    const rejected = await app.inject({ method: "POST", url: "/api/generate", payload });
    expect(rejected.headers["x-daguahub-submission"]).toBe("not-submitted");
    available = true;
    const responses = await Promise.all([1, 2].map(() => app.inject({ method: "POST", url: "/api/generate", payload })));
    expect(responses.map(response => response.statusCode).sort()).toEqual([200, 409]); expect(submissions).toBe(1);
  });
  it("deduplicates retries, rejects changed payloads and blocks unconfirmed intents after restart", async () => {
    const db = new DatabaseSync(":memory:"); const app = Fastify();
    const jobs = new Map<string, JobSnapshot>(); let calls = 0;
    const record = registerGenerationIntents(app, db, key => jobs.get(key));
    app.post("/api/generate", request => {
      const body = request.body as GenerateImageRequest; calls += 1;
      const job: JobSnapshot = { id: "once", promptId: "once", status: "queued", startedAt: Date.now(), outputs: [] };
      if (body.requestId) { record.submitting(body.requestId); jobs.set(body.requestId, job); record.complete(body.requestId, job.id); }
      return { job };
    });
    resources.push(async () => { await app.close(); db.close(); });
    for (let i = 0; i < 2; i++) expect((await app.inject({ method: "POST", url: "/api/generate", payload: { requestId: "a", prompt: "cat" } })).json().job.id).toBe("once");
    expect(calls).toBe(1);
    expect((await app.inject({ method: "POST", url: "/api/generate", payload: { requestId: "a", prompt: "dog" } })).statusCode).toBe(409);
    jobs.clear();
    expect((await app.inject({ method: "POST", url: "/api/generate", payload: { requestId: "a", prompt: "cat" } })).json().code).toBe("SUBMISSION_UNCERTAIN");
    expect(calls).toBe(1); expect(inputHash({ a: 1, b: 2 })).toBe(inputHash({ b: 2, a: 1 }));
  });
});
