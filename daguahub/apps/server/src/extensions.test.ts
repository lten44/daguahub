import { describe, it, expect, vi } from "vitest";
import Fastify from "fastify";
import type { FastifyInstance } from "fastify";
import { DatabaseSync } from "node:sqlite";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { registerExtensions } from "./extensions/index.js";
import { pickOutput, buildMixArgs } from "./extensions/studioCut.js";
import { registerStudioTasks } from "./extensions/studioTasks.js";
import { buildTaskKinds } from "./extensions/studioTaskKinds.js";
import { registerVramGuard } from "./extensions/vramGuard.js";

// 与生产 index.ts 一致：repoRoot 指向 packages/prompts 所在的一级（daguahub/）。
// 用 import.meta.url 推导而不是 process.cwd()，否则从仓库根跑 vitest 会多退一级。
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

function make(extra?: (app: FastifyInstance) => void) {
  const db = new DatabaseSync(":memory:");
  const app = Fastify();
  const dataDir = mkdtempSync(path.join(os.tmpdir(), "daguahub-ext-"));
  // 素材中心位置从 2026-11-24 起由调用方显式声明（生产走 resolveCatalogDir），夹具沿用 <dataDir>/catalog。
  const catalogDir = path.join(dataDir, "catalog");
  mkdirSync(catalogDir, { recursive: true });
  registerExtensions(app, db, { dataDir, repoRoot, catalogDir });
  extra?.(app);
  return { app, db, dataDir };
}

describe("extensions", () => {
  it("seeds a default comfyui provider and supports CRUD", async () => {
    const { app } = make();
    const list = await app.inject({ method: "GET", url: "/api/providers" });
    expect(list.statusCode).toBe(200);
    const body = list.json() as { providers: { kind: string }[] };
    expect(body.providers.length).toBe(1);
    expect(body.providers[0].kind).toBe("comfyui");

    const created = await app.inject({
      method: "POST",
      url: "/api/providers",
      payload: { name: "OpenAI", kind: "openai", baseUrl: "https://api.openai.com/v1", apiKey: "sk-1234567890", model: "gpt-4o-mini" },
    });
    expect(created.statusCode).toBe(200);
    const createdBody = created.json() as { provider: { id: string; hasKey: boolean } };
    expect(createdBody.provider.hasKey).toBe(true);

    const after = await app.inject({ method: "GET", url: "/api/providers" });
    expect((after.json() as { providers: unknown[] }).providers.length).toBe(2);

    const del = await app.inject({ method: "DELETE", url: `/api/providers/${createdBody.provider.id}` });
    expect(del.statusCode).toBe(200);
  });

  it("exposes skill stages and returns a builtin skill body", async () => {
    const { app } = make();
    const res = await app.inject({ method: "GET", url: "/api/skills" });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { stages: unknown[]; total: number };
    expect(body.stages.length).toBe(27);
    expect(body.total).toBeGreaterThan(40);

    const skill = await app.inject({ method: "GET", url: "/api/skills/drama-04-script" });
    expect(skill.statusCode).toBe(200);
    expect((skill.json() as { prompt: string }).prompt.length).toBeGreaterThan(0);
  });

  it("lists gpu presets and gates rent on a cloud token", async () => {
    const { app } = make();
    const gpus = await app.inject({ method: "GET", url: "/api/cloud/gpus" });
    expect((gpus.json() as { presets: unknown[] }).presets.length).toBe(5);

    const denied = await app.inject({ method: "POST", url: "/api/cloud/rent", payload: { presetId: "rtx4090", hours: 2 } });
    expect(denied.statusCode).toBe(400);

    await app.inject({ method: "POST", url: "/api/cloud/config", payload: { token: "abcdef123456" } });
    const ok = await app.inject({ method: "POST", url: "/api/cloud/rent", payload: { presetId: "rtx4090", hours: 2 } });
    expect(ok.statusCode).toBe(200);
    expect((ok.json() as { ok: boolean }).ok).toBe(true);
  });

  it("runs a text skill through an OpenAI-compatible provider", async () => {
    const { app } = make();
    const created = await app.inject({
      method: "POST",
      url: "/api/providers",
      payload: { name: "MockLLM", kind: "openai", baseUrl: "https://mock.local/v1", apiKey: "sk-test-key", model: "mock-1" },
    });
    const pid = (created.json() as { provider: { id: string } }).provider.id;
    const fetchMock = vi.fn(
      async () =>
        new Response(JSON.stringify({ choices: [{ message: { content: "生成的剧本正文" } }] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const res = await app.inject({
      method: "POST",
      url: "/api/skills/drama-04-script/run",
      payload: { input: "扫黑除恶题材短剧", providerId: pid },
    });
    expect(res.statusCode).toBe(200);
    expect((res.json() as { output: string }).output).toBe("生成的剧本正文");
    vi.unstubAllGlobals();
  });

  it("always reports an unlocked self-use membership with bypassed limits", async () => {
    const { app } = make();
    const acc = await app.inject({ method: "GET", url: "/api/account" });
    expect(acc.statusCode).toBe(200);
    const body = acc.json() as { membership: { unlocked: boolean; level: string }; limits: { bypassed: boolean } };
    expect(body.membership.unlocked).toBe(true);
    expect(body.membership.level).toBe("unlimited");
    expect(body.limits.bypassed).toBe(true);

    const limits = await app.inject({ method: "GET", url: "/api/account/limits" });
    const lb = limits.json() as { bypassed: boolean; canSavePrompt: boolean };
    expect(lb.bypassed).toBe(true);
    expect(lb.canSavePrompt).toBe(true);

    const usage = await app.inject({ method: "GET", url: "/api/usage" });
    expect(usage.statusCode).toBe(200);
    expect((usage.json() as { unlimited: boolean }).unlimited).toBe(true);
  });

  it("replicates licence/order activation but never blocks", async () => {
    const { app } = make();
    const shortLicence = await app.inject({ method: "POST", url: "/api/account/activate", payload: { licenceNo: "123", passCode: "x" } });
    expect(shortLicence.statusCode).toBe(400);

    const okLicence = await app.inject({ method: "POST", url: "/api/account/activate", payload: { licenceNo: "0123456789ABCDEF", passCode: "pass" } });
    expect(okLicence.statusCode).toBe(200);
    expect((okLicence.json() as { ok: boolean }).ok).toBe(true);

    const badOrder = await app.inject({ method: "POST", url: "/api/account/activate-order", payload: { orderNo: "abc" } });
    expect(badOrder.statusCode).toBe(400);

    const okOrder = await app.inject({ method: "POST", url: "/api/account/activate-order", payload: { orderNo: "1234567890123456" } });
    expect(okOrder.statusCode).toBe(200);
    expect((okOrder.json() as { afterRole: string }).afterRole).toBe("director_master");
  });

  it("exposes the active comfyui generation backend and can switch it", async () => {
    const { app } = make();
    const be = await app.inject({ method: "GET", url: "/api/generation/backend" });
    expect(be.statusCode).toBe(200);
    const body = be.json() as { connectedToProvider: boolean; providerId: string | null; kind: string };
    expect(body.kind).toBe("comfyui");
    expect(body.connectedToProvider).toBe(true);
    expect(body.providerId).toBeTruthy();

    const act = await app.inject({ method: "POST", url: `/api/providers/${body.providerId}/activate` });
    expect(act.statusCode).toBe(200);
    expect((act.json() as { ok: boolean }).ok).toBe(true);

    const openai = await app.inject({
      method: "POST",
      url: "/api/providers",
      payload: { name: "OAI", kind: "openai", baseUrl: "https://api.openai.com/v1", apiKey: "sk-x", model: "m" },
    });
    const oid = (openai.json() as { provider: { id: string } }).provider.id;
    const bad = await app.inject({ method: "POST", url: `/api/providers/${oid}/activate` });
    expect(bad.statusCode).toBe(400);
  });

  it("persists studio projects and their stage outputs", async () => {
    const { app } = make();
    const created = await app.inject({ method: "POST", url: "/api/studio/projects", payload: { title: "测试短剧" } });
    expect(created.statusCode).toBe(200);
    const pid = (created.json() as { project: { id: string; title: string } }).project.id;
    expect((created.json() as { project: { title: string } }).project.title).toBe("测试短剧");

    const save = await app.inject({ method: "PUT", url: `/api/studio/projects/${pid}/outputs/topic`, payload: { content: "扫黑除恶题材" } });
    expect(save.statusCode).toBe(200);

    const outputs = await app.inject({ method: "GET", url: `/api/studio/projects/${pid}/outputs` });
    expect((outputs.json() as { outputs: Record<string, string> }).outputs.topic).toBe("扫黑除恶题材");

    const list = await app.inject({ method: "GET", url: "/api/studio/projects" });
    const projects = (list.json() as { projects: { id: string; stageCount: number }[] }).projects;
    expect(projects.find(p => p.id === pid)?.stageCount).toBe(1);

    const del = await app.inject({ method: "DELETE", url: `/api/studio/projects/${pid}` });
    expect(del.statusCode).toBe(200);
    const after = await app.inject({ method: "GET", url: `/api/studio/projects/${pid}/outputs` });
    expect(after.statusCode).toBe(404);
  });

  it("stores storyboard shots for a studio project", async () => {
    const { app } = make();
    const created = await app.inject({ method: "POST", url: "/api/studio/projects", payload: { title: "分镜测试" } });
    const pid = (created.json() as { project: { id: string } }).project.id;

    const save = await app.inject({
      method: "PUT",
      url: `/api/studio/projects/${pid}/shots`,
      payload: {
        shots: [
          { shotSize: "全景", cameraMove: "推", durationSec: 3, description: "暴雨城中村", dialogue: "", videoPrompt: "rainy alley, cinematic" },
          { shotSize: "特写", cameraMove: "固定", durationSec: 2, description: "攥紧拳头", dialogue: "我不走", videoPrompt: "" },
        ],
      },
    });
    expect(save.statusCode).toBe(200);
    expect((save.json() as { shots: unknown[] }).shots).toHaveLength(2);

    const listed = await app.inject({ method: "GET", url: `/api/studio/projects/${pid}/shots` });
    const shots = (listed.json() as { shots: { index: number; shotSize: string; durationSec: number }[] }).shots;
    expect(shots[0].shotSize).toBe("全景");
    expect(shots[1].index).toBe(1);
    expect(shots[1].durationSec).toBe(2);

    const invalid = await app.inject({ method: "PUT", url: `/api/studio/projects/${pid}/shots`, payload: { shots: "x" } });
    expect(invalid.statusCode).toBe(400);

    const missing = await app.inject({ method: "GET", url: `/api/studio/projects/nope/shots` });
    expect(missing.statusCode).toBe(404);
  });

  it("isolates storyboard shots per episode", async () => {
    const { app } = make();
    const created = await app.inject({ method: "POST", url: "/api/studio/projects", payload: { title: "分集分镜" } });
    const pid = (created.json() as { project: { id: string } }).project.id;

    const epA = await app.inject({
      method: "PUT",
      url: `/api/studio/projects/${pid}/shots?episodeId=epA`,
      payload: { shots: [{ shotSize: "全景", description: "第一集镜头", videoPrompt: "a" }] },
    });
    expect(epA.statusCode).toBe(200);
    const epB = await app.inject({
      method: "PUT",
      url: `/api/studio/projects/${pid}/shots?episodeId=epB`,
      payload: { shots: [{ shotSize: "特写", description: "第二集镜头1", videoPrompt: "b" }, { shotSize: "近景", description: "第二集镜头2", videoPrompt: "c" }] },
    });
    expect(epB.statusCode).toBe(200);

    const listA = await app.inject({ method: "GET", url: `/api/studio/projects/${pid}/shots?episodeId=epA` });
    const shotsA = (listA.json() as { shots: { description: string; episodeId: string }[] }).shots;
    expect(shotsA).toHaveLength(1);
    expect(shotsA[0].episodeId).toBe("epA");

    const listB = await app.inject({ method: "GET", url: `/api/studio/projects/${pid}/shots?episodeId=epB` });
    expect((listB.json() as { shots: unknown[] }).shots).toHaveLength(2);

    // 覆盖 epA 不会影响 epB
    await app.inject({ method: "PUT", url: `/api/studio/projects/${pid}/shots?episodeId=epA`, payload: { shots: [] } });
    const listB2 = await app.inject({ method: "GET", url: `/api/studio/projects/${pid}/shots?episodeId=epB` });
    expect((listB2.json() as { shots: unknown[] }).shots).toHaveLength(2);

    const delB = await app.inject({ method: "DELETE", url: `/api/studio/projects/${pid}/shots?episodeId=epB` });
    expect(delB.statusCode).toBe(200);
    const listB3 = await app.inject({ method: "GET", url: `/api/studio/projects/${pid}/shots?episodeId=epB` });
    expect((listB3.json() as { shots: unknown[] }).shots).toHaveLength(0);
  });

  it("submits a shot to the generation channel and reflects its status", async () => {
    const { app } = make(inner => {
      inner.post("/api/generate", async request => {
        const body = request.body as { prompt?: string; mode?: string };
        expect(body.prompt).toBe("rainy alley, cinematic");
        return { job: { id: "job-1", status: "queued", outputs: [] } };
      });
      inner.get("/api/jobs/:id", async () => ({
        job: { id: "job-1", status: "succeeded", outputs: [{ url: "http://127.0.0.1:8188/view?filename=a.png" }] },
      }));
    });
    const created = await app.inject({ method: "POST", url: "/api/studio/projects", payload: { title: "渲染测试" } });
    const pid = (created.json() as { project: { id: string } }).project.id;
    const saved = await app.inject({
      method: "PUT",
      url: `/api/studio/projects/${pid}/shots`,
      payload: { shots: [{ shotSize: "全景", durationSec: 3, description: "巷子", videoPrompt: "rainy alley, cinematic" }] },
    });
    const shotId = (saved.json() as { shots: { id: string }[] }).shots[0].id;

    const render = await app.inject({ method: "POST", url: `/api/studio/projects/${pid}/shots/${shotId}/render`, payload: { mode: "t2i" } });
    expect(render.statusCode).toBe(200);
    expect((render.json() as { job: { id: string } }).job.id).toBe("job-1");

    const status = await app.inject({ method: "GET", url: `/api/studio/projects/${pid}/shots/${shotId}/render` });
    expect(status.statusCode).toBe(200);
    const payload = status.json() as { status: string; outputs: { url?: string }[] };
    expect(payload.status).toBe("succeeded");
    expect(payload.outputs[0].url).toContain("a.png");

    const listed = await app.inject({ method: "GET", url: `/api/studio/projects/${pid}/shots` });
    const shot = (listed.json() as { shots: { renderStatus: string; renderJobId: string }[] }).shots[0];
    expect(shot.renderJobId).toBe("job-1");
    expect(shot.renderStatus).toBe("succeeded");

    const missingShot = await app.inject({ method: "POST", url: `/api/studio/projects/${pid}/shots/nope/render` });
    expect(missingShot.statusCode).toBe(404);
  });

  it("splits scripts into episodes and persists them", async () => {
    const { app } = make();
    const created = await app.inject({ method: "POST", url: "/api/studio/projects", payload: { title: "分集测试" } });
    const pid = (created.json() as { project: { id: string } }).project.id;

    const split = await app.inject({
      method: "POST",
      url: `/api/studio/projects/${pid}/episodes/split`,
      payload: { text: "第1集 雨夜\n他在巷口点烟。\n第2集 追踪\n镜头跟着他穿过街道。" },
    });
    expect(split.statusCode).toBe(200);
    const parsed = split.json() as { episodes: { title: string; content: string }[] };
    expect(parsed.episodes).toHaveLength(2);
    expect(parsed.episodes[0].title).toContain("第1集");
    expect(parsed.episodes[1].content).toContain("穿过街道");

    const save = await app.inject({
      method: "PUT",
      url: `/api/studio/projects/${pid}/episodes`,
      payload: { episodes: [{ title: "第1集", synopsis: "开场", content: "雨夜" }, { title: "第2集", content: "追踪" }] },
    });
    expect(save.statusCode).toBe(200);
    expect((save.json() as { episodes: unknown[] }).episodes).toHaveLength(2);

    const list = await app.inject({ method: "GET", url: `/api/studio/projects/${pid}/episodes` });
    const episodes = (list.json() as { episodes: { index: number; title: string }[] }).episodes;
    expect(episodes[1].index).toBe(1);
    expect(episodes[1].title).toBe("第2集");

    const emptySplit = await app.inject({ method: "POST", url: `/api/studio/projects/${pid}/episodes/split`, payload: { text: "  " } });
    expect(emptySplit.statusCode).toBe(400);
    const badSave = await app.inject({ method: "PUT", url: `/api/studio/projects/${pid}/episodes`, payload: { episodes: "x" } });
    expect(badSave.statusCode).toBe(400);
  });

  it("runs an episode pipeline, chaining stage outputs", async () => {
    const { app } = make();
    await app.inject({
      method: "POST",
      url: "/api/providers",
      payload: { name: "MockLLM", kind: "openai", baseUrl: "https://mock.local/v1", apiKey: "sk-test", model: "mock-1" },
    });
    const created = await app.inject({ method: "POST", url: "/api/studio/projects", payload: { title: "流水线测试" } });
    const pid = (created.json() as { project: { id: string } }).project.id;
    const saved = await app.inject({
      method: "PUT",
      url: `/api/studio/projects/${pid}/episodes`,
      payload: { episodes: [{ title: "第1集", content: "雨夜巷口，主角点烟。" }] },
    });
    const episodeId = (saved.json() as { episodes: { id: string }[] }).episodes[0].id;

    const seen: string[] = [];
    let n = 0;
    const fetchMock = vi.fn(async (_url: string, init?: { body?: string }) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as { messages: { role: string; content: string }[] };
      seen.push(body.messages.find(m => m.role === "user")?.content ?? "");
      n += 1;
      return new Response(JSON.stringify({ choices: [{ message: { content: `OUT${n}` } }] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    const res = await app.inject({
      method: "POST",
      url: `/api/studio/projects/${pid}/episodes/${episodeId}/pipeline`,
      payload: { stages: ["outline", "scriptWrite"] },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { ok: boolean; outputs: Record<string, string>; ranStages: { stage: string }[] };
    expect(body.ok).toBe(true);
    expect(body.outputs.outline).toBe("OUT1");
    expect(body.outputs.scriptWrite).toBe("OUT2");
    expect(body.ranStages.map(s => s.stage)).toEqual(["outline", "scriptWrite"]);
    // 第二步的输入应是第一步的产出
    expect(seen[0]).toBe("雨夜巷口，主角点烟。");
    expect(seen[1]).toBe("OUT1");

    const listed = await app.inject({ method: "GET", url: `/api/studio/projects/${pid}/episodes/${episodeId}/outputs` });
    expect((listed.json() as { outputs: Record<string, string> }).outputs.scriptWrite).toBe("OUT2");

    const bad = await app.inject({
      method: "POST",
      url: `/api/studio/projects/${pid}/episodes/${episodeId}/pipeline`,
      payload: { stages: ["nope"] },
    });
    expect(bad.statusCode).toBe(400);
    vi.unstubAllGlobals();
  });
  it("exports, imports, lists and deletes an encrypted skill pack", async () => {
    process.env.DAGUA_SKILL_KEY = "11".repeat(32);
    const { app } = make();
    const exp = await app.inject({
      method: "POST",
      url: "/api/skills/packs/export",
      payload: { name: "demo", skills: [{ id: "extra-1", stage: "outline", label: "附加技能", prompt: "PROMPT-1" }] },
    });
    expect(exp.statusCode).toBe(200);
    const b64 = (exp.json() as { dataBase64: string }).dataBase64;
    expect(b64.length).toBeGreaterThan(10);

    const bad = await app.inject({ method: "POST", url: "/api/skills/packs/import", payload: { name: "bad", dataBase64: "AAAA" } });
    expect(bad.statusCode).toBe(400);

    const imp = await app.inject({ method: "POST", url: "/api/skills/packs/import", payload: { name: "copy", dataBase64: b64 } });
    expect(imp.statusCode).toBe(200);
    expect((imp.json() as { count: number }).count).toBe(1);

    const list = await app.inject({ method: "GET", url: "/api/skills/packs" });
    expect((list.json() as unknown[]).length).toBeGreaterThanOrEqual(2);

    const del = await app.inject({ method: "DELETE", url: "/api/skills/packs/copy" });
    expect(del.statusCode).toBe(200);
    delete process.env.DAGUA_SKILL_KEY;
  });
  it("stores per-project settings with clamped temperature", async () => {
    const { app } = make();
    const created = await app.inject({ method: "POST", url: "/api/studio/projects", payload: { title: "设置页" } });
    const sid = (created.json() as { project: { id: string } }).project.id;

    const initial = await app.inject({ method: "GET", url: `/api/studio/projects/${sid}/settings` });
    expect((initial.json() as { settings: { temperature: number; imageMode: string } }).settings).toMatchObject({
      temperature: 0.8,
      imageMode: "t2i",
    });

    const saved = await app.inject({
      method: "PUT",
      url: `/api/studio/projects/${sid}/settings`,
      payload: { temperature: 9, imageMode: "t2v", width: 768 },
    });
    expect(saved.statusCode).toBe(200);
    const stored = (saved.json() as { settings: { temperature: number; imageMode: string; width: number } }).settings;
    expect(stored.temperature).toBe(2);
    expect(stored.imageMode).toBe("t2v");
    expect(stored.width).toBe(768);

    const badMode = await app.inject({ method: "PUT", url: `/api/studio/projects/${sid}/settings`, payload: { imageMode: "xxx" } });
    expect((badMode.json() as { settings: { imageMode: string } }).settings.imageMode).toBe("t2v");
  });
  it("binds uploaded voices to characters and stores the audio service workflow", async () => {
    const { app } = make();
    const created = await app.inject({ method: "POST", url: "/api/characters", payload: { name: "阿和", note: "八岁男童" } });
    expect(created.statusCode).toBe(200);
    const characterId = (created.json() as { character: { id: string } }).character.id;

    const wav = Buffer.from("RIFF0000WAVEfmt 00000000data0000", "ascii").toString("base64");
    const up = await app.inject({
      method: "POST",
      url: "/api/voices/upload",
      payload: { characterId, name: "童声", dataBase64: wav, mime: "audio/wav", designText: "音量偏小" },
    });
    expect(up.statusCode).toBe(200);
    const voiceId = (up.json() as { voice: { id: string } }).voice.id;

    const list = await app.inject({ method: "GET", url: "/api/characters" });
    expect((list.json() as { characters: { voiceCount: number }[] }).characters[0].voiceCount).toBe(1);

    const audio = await app.inject({ method: "GET", url: `/api/voices/${voiceId}/audio` });
    expect(audio.statusCode).toBe(200);
    expect(audio.headers["content-type"]).toContain("audio/wav");

    const workflow = JSON.stringify({ "3": { class_type: "VoiceDesign", inputs: { text: "hi", seed: 1 } } });
    const parsed = await app.inject({ method: "POST", url: "/api/audio-service/parse", payload: { workflowApi: workflow } });
    expect(parsed.statusCode).toBe(200);
    expect((parsed.json() as { nodes: { fields: string[] }[] }).nodes[0].fields).toContain("seed");

    const saved = await app.inject({
      method: "PUT",
      url: "/api/audio-service",
      payload: { workflowApi: workflow, exposed: [{ nodeId: "3", field: "text", alias: "设计说明", positive: true }] },
    });
    expect(saved.statusCode).toBe(200);
    expect((saved.json() as { configured: boolean; exposed: unknown[] }).exposed.length).toBe(1);

    const bad = await app.inject({
      method: "PUT",
      url: "/api/audio-service",
      payload: { workflowApi: workflow, exposed: [{ nodeId: "9", field: "nope" }] },
    });
    expect(bad.statusCode).toBe(400);

    const still = await app.inject({ method: "GET", url: "/api/audio-service" });
    expect((still.json() as { exposed: unknown[] }).exposed.length).toBe(1);

    const del = await app.inject({ method: "DELETE", url: `/api/voices/${voiceId}` });
    expect(del.statusCode).toBe(200);
    const afterDel = await app.inject({ method: "GET", url: "/api/characters" });
    expect((afterDel.json() as { characters: { voiceCount: number }[] }).characters[0].voiceCount).toBe(0);
  });
  it("binds a shot character's voice into the generation prompt", async () => {
    let seenPrompt = "";
    const { app } = make(inner => {
      inner.post("/api/generate", async request => {
        seenPrompt = String((request.body as { prompt?: string }).prompt ?? "");
        return { job: { id: "job-voice", status: "queued", outputs: [] } };
      });
    });
    const character = await app.inject({ method: "POST", url: "/api/characters", payload: { name: "阿和" } });
    const cid = (character.json() as { character: { id: string } }).character.id;
    const wav = Buffer.from("RIFF0000WAVEfmt ", "ascii").toString("base64");
    await app.inject({
      method: "POST",
      url: "/api/voices/upload",
      payload: { characterId: cid, name: "童声", dataBase64: wav, mime: "audio/wav", designText: "八岁男童，语速慢" },
    });

    const created = await app.inject({ method: "POST", url: "/api/studio/projects", payload: { title: "配音测试" } });
    const pid = (created.json() as { project: { id: string } }).project.id;
    const saved = await app.inject({
      method: "PUT",
      url: `/api/studio/projects/${pid}/shots`,
      payload: { shots: [{ shotSize: "近景", durationSec: 3, description: "孩子抬头", videoPrompt: "child looks up", characterId: cid }] },
    });
    const shotId = (saved.json() as { shots: { id: string; characterId: string }[] }).shots[0];
    expect(shotId.characterId).toBe(cid);

    const render = await app.inject({ method: "POST", url: `/api/studio/projects/${pid}/shots/${shotId.id}/render`, payload: { mode: "t2i" } });
    expect(render.statusCode).toBe(200);
    expect(seenPrompt).toContain("child looks up");
    expect(seenPrompt).toContain("角色音色：阿和");
    expect(seenPrompt).toContain("八岁男童，语速慢");
  });
  it("uses the shot's pinned voice instead of the newest one", async () => {
    let seenPrompt = "";
    const { app } = make(inner => {
      inner.post("/api/generate", async request => {
        seenPrompt = String((request.body as { prompt?: string }).prompt ?? "");
        return { job: { id: "job-pin", status: "queued", outputs: [] } };
      });
    });
    const character = await app.inject({ method: "POST", url: "/api/characters", payload: { name: "阿禾" } });
    const cid = (character.json() as { character: { id: string } }).character.id;
    const wav = Buffer.from("RIFF0000WAVEfmt ", "ascii").toString("base64");
    const first = await app.inject({
      method: "POST",
      url: "/api/voices/upload",
      payload: { characterId: cid, name: "老声", dataBase64: wav, mime: "audio/wav", designText: "低沉老年男声" },
    });
    const pinned = (first.json() as { voice: { id: string } }).voice.id;
    await app.inject({
      method: "POST",
      url: "/api/voices/upload",
      payload: { characterId: cid, name: "新声", dataBase64: wav, mime: "audio/wav", designText: "清亮少年音" },
    });

    const created = await app.inject({ method: "POST", url: "/api/studio/projects", payload: { title: "音色钉选" } });
    const pid = (created.json() as { project: { id: string } }).project.id;
    const saved = await app.inject({
      method: "PUT",
      url: `/api/studio/projects/${pid}/shots`,
      payload: {
        shots: [{ shotSize: "中景", durationSec: 3, description: "父亲开口", videoPrompt: "father speaks", characterId: cid, voiceId: pinned }],
      },
    });
    const shot = (saved.json() as { shots: { id: string; voiceId: string }[] }).shots[0];
    expect(shot.voiceId).toBe(pinned);

    const render = await app.inject({ method: "POST", url: `/api/studio/projects/${pid}/shots/${shot.id}/render`, payload: { mode: "t2i" } });
    expect(render.statusCode).toBe(200);
    expect(seenPrompt).toContain("音色「老声」");
    expect(seenPrompt).toContain("低沉老年男声");
    expect(seenPrompt).not.toContain("清亮少年音");
  });
  it("generates a voice through the configured audio service workflow", async () => {
    const { app } = make();
    const character = await app.inject({ method: "POST", url: "/api/characters", payload: { name: "小满" } });
    const cid = (character.json() as { character: { id: string } }).character.id;
    const workflow = JSON.stringify({ "3": { class_type: "TTS", inputs: { text: "", seed: 0 } } });
    const saved = await app.inject({
      method: "PUT",
      url: "/api/audio-service",
      payload: { workflowApi: workflow, exposed: [{ nodeId: "3", field: "text", alias: "台词", positive: true }, { nodeId: "3", field: "seed" }] },
    });
    expect(saved.statusCode).toBe(200);

    type Wf = Record<string, { inputs: Record<string, unknown> }>;
    let submitted: { prompt?: Wf } = {};
    const calls: string[] = [];
    vi.stubGlobal("fetch", async (input: string | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push(url);
      if (url.endsWith("/prompt")) {
        submitted = JSON.parse(String(init?.body ?? "{}")) as { prompt?: Wf };
        return new Response(JSON.stringify({ prompt_id: "p-1" }), { status: 200 });
      }
      if (url.includes("/history/p-1")) {
        return new Response(JSON.stringify({ "p-1": { outputs: { "5": { audio: [{ filename: "v.wav", subfolder: "", type: "output" }] } } } }), { status: 200 });
      }
      if (url.includes("/view?")) return new Response("RIFFwav", { status: 200 });
      return new Response("{}", { status: 404 });
    });

    try {
      const gen = await app.inject({ method: "POST", url: "/api/voices/generate", payload: { characterId: cid, text: "你好呀", seed: 7 } });
      expect(gen.statusCode).toBe(200);
      const body = gen.json() as { voice: { kind: string; mime: string }; promptId: string; bytes: number };
      expect(body.promptId).toBe("p-1");
      expect(body.voice.kind).toBe("generated");
      expect(body.voice.mime).toBe("audio/wav");
      expect(body.bytes).toBe(7);
      expect(submitted.prompt?.["3"].inputs.text).toBe("你好呀");
      expect(submitted.prompt?.["3"].inputs.seed).toBe(7);
      expect(calls.some(url => url.endsWith("/prompt"))).toBe(true);

      const listed = await app.inject({ method: "GET", url: `/api/characters/${cid}/voices` });
      expect((listed.json() as { voices: { kind: string }[] }).voices[0].kind).toBe("generated");
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it("generates a voice through the local Breeze service", async () => {
    const { app } = make();
    const character = await app.inject({ method: "POST", url: "/api/characters", payload: { name: "阿禾" } });
    const cid = (character.json() as { character: { id: string } }).character.id;
    const saved = await app.inject({
      method: "PUT",
      url: "/api/audio-service",
      payload: { provider: "breeze", baseUrl: "http://127.0.0.1:7861/" },
    });
    const config = saved.json() as { configured: boolean; provider: string; baseUrl: string };
    expect(config.provider).toBe("breeze");
    expect(config.configured).toBe(true);
    expect(config.baseUrl).toBe("http://127.0.0.1:7861");

    let sent: { text?: string; instruction?: string; seed?: number; cfg_scale?: number } = {};
    vi.stubGlobal("fetch", async (input: string | URL, init?: RequestInit) => {
      expect(String(input)).toBe("http://127.0.0.1:7861/tts");
      sent = JSON.parse(String(init?.body ?? "{}"));
      return new Response("RIFFbreezewav", { status: 200, headers: { "content-type": "audio/wav" } });
    });
    try {
      const gen = await app.inject({
        method: "POST",
        url: "/api/voices/generate",
        payload: { characterId: cid, text: "你好", designText: "八岁男童，语速慢", seed: 3 },
      });
      expect(gen.statusCode).toBe(200);
      const out = gen.json() as { voice: { mime: string; kind: string }; bytes: number; promptId: string };
      expect(out.voice.mime).toBe("audio/wav");
      expect(out.voice.kind).toBe("generated");
      expect(out.bytes).toBe(13);
      expect(out.promptId.startsWith("breeze-")).toBe(true);
      expect(sent.text).toBe("你好");
      expect(sent.instruction).toBe("八岁男童，语速慢");
      expect(sent.seed).toBe(3);
      expect(sent.cfg_scale).toBe(4);
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it("previews a line with a bound voice and clones from a reference", async () => {
    const { app } = make();
    await app.inject({ method: "PUT", url: "/api/audio-service", payload: { provider: "breeze", baseUrl: "http://127.0.0.1:7861" } });
    const character = await app.inject({ method: "POST", url: "/api/characters", payload: { name: "阿禾" } });
    const cid = (character.json() as { character: { id: string } }).character.id;
    const wav = Buffer.from("RIFF0000WAVEfmt ", "ascii").toString("base64");
    const uploaded = await app.inject({
      method: "POST",
      url: "/api/voices/upload",
      payload: { characterId: cid, name: "参考", dataBase64: wav, mime: "audio/wav", refText: "这句是参考音频里的原话" },
    });
    const voice = (uploaded.json() as { voice: { id: string; refText: string } }).voice;
    expect(voice.refText).toBe("这句是参考音频里的原话");

    const sent: { text?: string; ref_audio?: string; ref_text?: string }[] = [];
    vi.stubGlobal("fetch", async (_input: string | URL, init?: RequestInit) => {
      sent.push(JSON.parse(String(init?.body ?? "{}")) as { text?: string; ref_audio?: string; ref_text?: string });
      return new Response("RIFFlines", { status: 200, headers: { "content-type": "audio/wav" } });
    });
    try {
      const preview = await app.inject({
        method: "POST",
        url: "/api/voices/preview-line",
        payload: { voiceId: voice.id, text: "爸爸，你看那边。" },
      });
      expect(preview.statusCode).toBe(200);
      expect(preview.headers["content-type"]).toContain("audio/wav");
      expect(preview.rawPayload.length).toBe(9);
      expect(sent[0].text).toBe("爸爸，你看那边。");
      expect(sent[0].ref_audio).toMatch(/voices[\\/]vo_.*\.wav$/);
      expect(sent[0].ref_text).toBe("这句是参考音频里的原话");

      const clone = await app.inject({
        method: "POST",
        url: "/api/voices/generate",
        payload: { characterId: cid, text: "妈妈喊我回家。", refVoiceId: voice.id },
      });
      expect(clone.statusCode).toBe(200);
      const cloned = clone.json() as { voice: { refText: string }; applied: string[] };
      expect(cloned.voice.refText).toBe("妈妈喊我回家。");
      expect(cloned.applied.some(item => item.includes("参考音色"))).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }

    const noRefText = await app.inject({
      method: "POST",
      url: "/api/voices/generate",
      payload: { characterId: cid, text: "没有参考台词", refVoiceId: "vo_missing" },
    });
    expect(noRefText.statusCode).toBe(404);
  });
  it("keeps render state when rewriting a board and patches a single shot", async () => {
    const { app, db } = make();
    const created = await app.inject({ method: "POST", url: "/api/studio/projects", payload: { title: "分镜写回" } });
    const pid = (created.json() as { project: { id: string } }).project.id;
    const saved = await app.inject({
      method: "PUT",
      url: `/api/studio/projects/${pid}/shots`,
      payload: { shots: [{ shotSize: "近景", description: "第一镜" }, { shotSize: "中景", description: "第二镜" }] },
    });
    const first = (saved.json() as { shots: { id: string }[] }).shots[0];
    // 模拟这一镜已经出图成功（真实流程由 render 路由写入）
    db.prepare("UPDATE studio_shots SET render_status = 'succeeded', render_outputs = ? WHERE id = ?")
      .run(JSON.stringify([{ filename: "a.png", url: "/a.png" }]), first.id);

    // 整集 PUT 改一句描述：出图状态必须跟着镜号保留
    const rewritten = await app.inject({
      method: "PUT",
      url: `/api/studio/projects/${pid}/shots`,
      payload: { shots: [{ shotSize: "近景", description: "第一镜（改）" }, { shotSize: "中景", description: "第二镜" }] },
    });
    const kept = (rewritten.json() as { shots: { id: string; renderStatus: string; renderOutputs: unknown[] }[] }).shots[0];
    expect(kept.renderStatus).toBe("succeeded");
    expect((kept.renderOutputs as { filename: string }[])[0].filename).toBe("a.png");

    // 单镜 PATCH 只改 voiceId，不动其它字段与出图状态
    const patched = await app.inject({
      method: "PATCH",
      url: `/api/studio/projects/${pid}/shots/${kept.id}`,
      payload: { voiceId: "vo_test" },
    });
    expect(patched.statusCode).toBe(200);
    const shot = (patched.json() as { shot: { voiceId: string; description: string; renderStatus: string; renderOutputs: unknown[] } }).shot;
    expect(shot.voiceId).toBe("vo_test");
    expect(shot.description).toBe("第一镜（改）");
    expect(shot.renderStatus).toBe("succeeded");
    expect((shot.renderOutputs as { filename: string }[])[0].filename).toBe("a.png");

    const missing = await app.inject({ method: "PATCH", url: `/api/studio/projects/${pid}/shots/nope`, payload: { voiceId: "x" } });
    expect(missing.statusCode).toBe(404);
  });
  it("batches voice generation per character and writes voiceId back", async () => {
    const { app, db } = make();
    await app.inject({ method: "PUT", url: "/api/audio-service", payload: { provider: "breeze", baseUrl: "http://127.0.0.1:7861" } });
    const project = await app.inject({ method: "POST", url: "/api/studio/projects", payload: { title: "配音批次" } });
    const pid = (project.json() as { project: { id: string } }).project.id;
    const a = await app.inject({ method: "POST", url: "/api/characters", payload: { name: "阿禾", note: "少年音" } });
    const b = await app.inject({ method: "POST", url: "/api/characters", payload: { name: "母亲", note: "温柔女声" } });
    const aId = (a.json() as { character: { id: string } }).character.id;
    const bId = (b.json() as { character: { id: string } }).character.id;
    const saved = await app.inject({
      method: "PUT",
      url: `/api/studio/projects/${pid}/shots`,
      payload: {
        shots: [
          { shotSize: "近景", description: "阿禾开口", dialogue: "妈，我回来了。", characterId: aId },
          { shotSize: "中景", description: "空镜" },
          { shotSize: "中景", description: "母亲回头", dialogue: "回来啦。", characterId: bId },
        ],
      },
    });
    expect((saved.json() as { shots: unknown[] }).shots).toHaveLength(3);

    const sent: string[] = [];
    vi.stubGlobal("fetch", async (_input: string | URL, init?: RequestInit) => {
      sent.push(String(JSON.parse(String(init?.body ?? "{}")).text ?? ""));
      return new Response("RIFFbatch", { status: 200, headers: { "content-type": "audio/wav" } });
    });
    try {
      const run = buildTaskKinds(app)["voice.batch"].run;
      const task = {
        id: "t-voice",
        projectId: pid,
        episodeId: "",
        kind: "voice.batch",
        role: "voice" as const,
        title: "",
        status: "running" as const,
        priority: 0,
        attempts: 1,
        maxAttempts: 2,
        dependsOn: [],
        payload: { onlyMissing: true },
        result: null,
        summary: "",
        error: "",
        createdAt: 0,
        startedAt: 0,
        finishedAt: 0,
        updatedAt: 0,
      };
      const outcome = await run({ task, db, app });
      expect(sent).toHaveLength(2);
      expect(sent[0]).toContain("妈，我回来了。");
      expect(sent[1]).toContain("回来啦。");
      expect(String(outcome.summary)).toContain("2 个角色");

      const after = await app.inject({ method: "GET", url: `/api/studio/projects/${pid}/shots` });
      const rows = (after.json() as { shots: { voiceId: string }[] }).shots;
      expect(rows[0].voiceId).toBeTruthy();
      expect(rows[1].voiceId).toBe("");
      expect(rows[2].voiceId).toBeTruthy();

      // 再跑一次：已经绑定音色的镜头不再重复生成
      const again = await run({ task: { ...task, id: "t-voice-2" }, db, app });
      expect(String(again.summary)).toContain("没有待配音");
      expect(sent).toHaveLength(2);
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it("plans a cut from finished shots and refuses an empty one", async () => {
    const { app } = make();
    const created = await app.inject({ method: "POST", url: "/api/studio/projects", payload: { title: "成片测试" } });
    const pid = (created.json() as { project: { id: string } }).project.id;
    await app.inject({
      method: "PUT",
      url: `/api/studio/projects/${pid}/shots`,
      payload: { shots: [{ shotSize: "近景", durationSec: 4, description: "第一镜" }, { shotSize: "中景", durationSec: 5, description: "第二镜" }] },
    });

    const plan = await app.inject({ method: "GET", url: `/api/studio/projects/${pid}/cut` });
    expect(plan.statusCode).toBe(200);
    const body = plan.json() as { total: number; ready: number; missing: number; clips: unknown[]; existing: string };
    expect(body.total).toBe(2);
    expect(body.ready).toBe(0);
    expect(body.missing).toBe(2);
    expect(body.clips).toHaveLength(0);
    expect(body.existing).toBe("");

    const empty = await app.inject({ method: "POST", url: `/api/studio/projects/${pid}/cut`, payload: {} });
    expect(empty.statusCode).toBe(400);
    expect(String((empty.json() as { error: string }).error)).toContain("还没有生成");
  });
  it("stores BGM and SFX tracks with gain and fades", async () => {
    const { app } = make();
    const created = await app.inject({ method: "POST", url: "/api/studio/projects", payload: { title: "音轨测试" } });
    const pid = (created.json() as { project: { id: string } }).project.id;

    const uploaded = await app.inject({
      method: "POST",
      url: `/api/studio/projects/${pid}/audio`,
      payload: { kind: "bgm", name: "主题曲.wav", dataBase64: Buffer.from("RIFFtest").toString("base64"), mime: "audio/wav" },
    });
    expect(uploaded.statusCode).toBe(200);
    const track = (uploaded.json() as { track: { id: string; kind: string; gainDb: number; loop: boolean; url: string }; bytes: number }).track;
    expect(track.kind).toBe("bgm");
    expect(track.gainDb).toBe(-12);
    expect(track.loop).toBe(true);

    const patched = await app.inject({
      method: "PATCH",
      url: `/api/studio/projects/${pid}/audio/${track.id}`,
      payload: { gainDb: -3, startSec: 1.5, fadeIn: 0.5, fadeOut: 1, loop: false },
    });
    expect(patched.statusCode).toBe(200);
    const after = (patched.json() as { track: { gainDb: number; startSec: number; fadeIn: number; fadeOut: number; loop: boolean } }).track;
    expect(after).toMatchObject({ gainDb: -3, startSec: 1.5, fadeIn: 0.5, fadeOut: 1, loop: false });

    const list = await app.inject({ method: "GET", url: `/api/studio/projects/${pid}/audio` });
    expect((list.json() as { tracks: unknown[] }).tracks).toHaveLength(1);

    const file = await app.inject({ method: "GET", url: track.url });
    expect(file.statusCode).toBe(200);
    expect(file.headers["content-type"]).toContain("audio/wav");
    expect(file.rawPayload.length).toBe(8);

    const removed = await app.inject({ method: "DELETE", url: `/api/studio/projects/${pid}/audio/${track.id}` });
    expect(removed.statusCode).toBe(200);
    const empty = await app.inject({ method: "GET", url: `/api/studio/projects/${pid}/audio` });
    expect((empty.json() as { tracks: unknown[] }).tracks).toHaveLength(0);

    const missing = await app.inject({ method: "POST", url: `/api/studio/projects/${pid}/audio`, payload: { kind: "bgm" } });
    expect(missing.statusCode).toBe(400);
  });

  it("builds a mix graph with the voice bed, bgm fades and sfx delay", () => {
    const withVoice = buildMixArgs({
      source: "cut.mp4",
      target: "mixed.mp4",
      totalSeconds: 9,
      hasVoice: true,
      tracks: [
        { kind: "bgm", file: "bgm.mp3", gainDb: -18, startSec: 0, loop: true, fadeIn: 1, fadeOut: 2 },
        { kind: "sfx", file: "boom.wav", gainDb: -4, startSec: 3, loop: false, fadeIn: 0, fadeOut: 0 },
      ],
    });
    const graph = withVoice[withVoice.indexOf("-filter_complex") + 1];
    expect(graph).toContain("[0:a]aresample=48000");
    expect(graph).toContain("volume=-18dB");
    expect(graph).toContain("afade=t=in:d=1");
    expect(graph).toContain("afade=t=out:st=7:d=2");
    expect(graph).toContain("adelay=3000:all=1");
    expect(graph).toContain("amix=inputs=3:normalize=0");
    expect(withVoice).toContain("-c:v");
    expect(withVoice[withVoice.indexOf("-c:v") + 1]).toBe("copy");
    expect(withVoice.join(" ")).toContain("-stream_loop -1 -i bgm.mp3");

    // 没有台词时补静音底，混音链路不变
    const silent = buildMixArgs({
      source: "cut.mp4",
      target: "mixed.mp4",
      totalSeconds: 5,
      hasVoice: false,
      tracks: [{ kind: "bgm", file: "bgm.mp3", gainDb: -12, startSec: 0, loop: true, fadeIn: 0, fadeOut: 0 }],
    });
    expect(silent.join(" ")).toContain("anullsrc=channel_layout=stereo:sample_rate=48000");
    expect(silent[silent.indexOf("-filter_complex") + 1]).toContain("[2:a]aresample=48000");
  });

  it("injects the project's director style into each shot prompt", async () => {
    const seen: string[] = [];
    const { app } = make(inner => {
      inner.post("/api/generate", async request => {
        seen.push(String((request.body as { prompt?: string }).prompt ?? ""));
        return { job: { id: `job-d${seen.length}`, status: "queued", outputs: [] } };
      });
    });
    const created = await app.inject({ method: "POST", url: "/api/studio/projects", payload: { title: "导演手法" } });
    const pid = (created.json() as { project: { id: string } }).project.id;

    const saved = await app.inject({
      method: "PUT",
      url: `/api/studio/projects/${pid}/settings`,
      payload: {
        style: "电影实拍质感，35mm 胶片颗粒",
        lighting: "雨夜霓虹侧逆光",
        lens: "85mm 长焦压缩背景",
        composition: "三分法，人物靠左",
        rhythm: "慢切，每镜 4–6 秒",
        negative: "不要文字水印",
      },
    });
    expect(saved.statusCode).toBe(200);
    const settings = (saved.json() as { settings: Record<string, unknown> }).settings;
    expect(settings.style).toBe("电影实拍质感，35mm 胶片颗粒");
    expect(settings.negative).toBe("不要文字水印");
    // 温度这类原有字段不该被清掉
    expect(settings.temperature).toBe(0.8);

    const read = await app.inject({ method: "GET", url: `/api/studio/projects/${pid}/settings` });
    expect((read.json() as { settings: { lens: string } }).settings.lens).toBe("85mm 长焦压缩背景");

    const shots = await app.inject({
      method: "PUT",
      url: `/api/studio/projects/${pid}/shots`,
      payload: { shots: [{ shotSize: "近景", durationSec: 4, description: "男孩抬头", videoPrompt: "" }] },
    });
    const shotId = (shots.json() as { shots: { id: string }[] }).shots[0].id;

    const render = await app.inject({ method: "POST", url: `/api/studio/projects/${pid}/shots/${shotId}/render`, payload: { mode: "t2i" } });
    expect(render.statusCode).toBe(200);
    expect(seen[0]).toContain("近景，男孩抬头");
    expect(seen[0]).toContain("导演手法（全片统一）：");
    expect(seen[0]).toContain("画风锚：电影实拍质感，35mm 胶片颗粒");
    expect(seen[0]).toContain("镜头语言：85mm 长焦压缩背景");
    expect(seen[0]).toContain("避免：不要文字水印");

    // 清空后提示词回到干净状态
    await app.inject({
      method: "PUT",
      url: `/api/studio/projects/${pid}/settings`,
      payload: { style: "", lighting: "", lens: "", composition: "", rhythm: "", negative: "" },
    });
    await app.inject({ method: "POST", url: `/api/studio/projects/${pid}/shots/${shotId}/render`, payload: { mode: "t2i" } });
    expect(seen[1]).toBe("近景，男孩抬头");
  });

  it("picks the first usable image or video output", () => {    expect(pickOutput(null)).toBeNull();
    expect(pickOutput("not json")).toBeNull();
    expect(pickOutput(JSON.stringify([{ filename: "a.txt" }]))).toBeNull();
    expect(pickOutput(JSON.stringify([{ filename: "a.txt" }, { filename: "shot.png", subfolder: "daguahub", kind: "image" }]))).toEqual({
      kind: "image",
      filename: "shot.png",
      subfolder: "daguahub",
    });
    expect(pickOutput(JSON.stringify([{ filename: "clip.MP4" }]))).toEqual({ kind: "video", filename: "clip.MP4", subfolder: "" });
  });

  it("serves a cut with Range support so the video element can seek", async () => {
    const { app, dataDir } = make();
    const dir = path.join(dataDir, "cuts");
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, "demo.mp4"), Buffer.from("0123456789"));

    const full = await app.inject({ method: "GET", url: "/api/cuts/demo.mp4" });
    expect(full.statusCode).toBe(200);
    expect(full.headers["accept-ranges"]).toBe("bytes");
    expect(full.headers["content-length"]).toBe("10");

    const part = await app.inject({ method: "GET", url: "/api/cuts/demo.mp4", headers: { range: "bytes=2-5" } });
    expect(part.statusCode).toBe(206);
    expect(part.headers["content-range"]).toBe("bytes 2-5/10");
    expect(part.rawPayload.toString()).toBe("2345");

    const tail = await app.inject({ method: "GET", url: "/api/cuts/demo.mp4", headers: { range: "bytes=-3" } });
    expect(tail.statusCode).toBe(206);
    expect(tail.rawPayload.toString()).toBe("789");

    const bad = await app.inject({ method: "GET", url: "/api/cuts/demo.mp4", headers: { range: "bytes=99-" } });
    expect(bad.statusCode).toBe(416);
  });

  it("reuses catalog assets for a character reference and a shot reference", async () => {
    const { app, dataDir } = make();
    // 资源中心目录布局：<dataDir>/catalog/<category>/<relativePath>
    const scenes = path.join(dataDir, "catalog", "场景库");
    const characters = path.join(dataDir, "catalog", "角色库");
    const voices = path.join(dataDir, "catalog", "声音库");
    for (const dir of [scenes, characters, voices]) mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(scenes, "巷子.png"), Buffer.from("PNG-scene"));
    writeFileSync(path.join(characters, "阿和.png"), Buffer.from("PNG-char"));
    writeFileSync(path.join(voices, "旁白.wav"), Buffer.from("RIFF-catalog"));

    const created = await app.inject({ method: "POST", url: "/api/characters", payload: { name: "阿和" } });
    const characterId = (created.json() as { character: { id: string } }).character.id;

    // 角色定妆参考：选不存在 / 越界要拒，选真实存在的图要能存下并回读
    const missing = await app.inject({
      method: "PUT",
      url: `/api/characters/${characterId}`,
      payload: { refPath: "没有这张.png" },
    });
    expect(missing.statusCode).toBe(400);
    const escape = await app.inject({
      method: "PUT",
      url: `/api/characters/${characterId}`,
      payload: { refPath: "../../secret.png" },
    });
    expect(escape.statusCode).toBe(400);

    const saved = await app.inject({
      method: "PUT",
      url: `/api/characters/${characterId}`,
      payload: { refPath: "阿和.png", refCategory: "characters" },
    });
    expect(saved.statusCode).toBe(200);
    const savedBody = saved.json() as { character: { refUrl: string; refPath: string } };
    expect(savedBody.character.refPath).toBe("阿和.png");
    expect(savedBody.character.refUrl).toContain("/api/catalog/file?category=characters");

    const list = await app.inject({ method: "GET", url: "/api/characters" });
    const listed = (list.json() as { characters: { id: string; refUrl: string }[] }).characters;
    expect(listed.find(row => row.id === characterId)?.refUrl).toContain(encodeURIComponent("阿和.png"));

    // 声音库音频直接挂成音色（复制进 voices 目录，克隆时拿到服务端可读路径）
    const attached = await app.inject({
      method: "POST",
      url: "/api/voices/from-catalog",
      payload: { characterId, relativePath: "旁白.wav", category: "voices", refText: "这是旁白原话" },
    });
    expect(attached.statusCode).toBe(200);
    const attachedBody = attached.json() as { voice: { id: string; kind: string; source: string; refText: string }; bytes: number };
    expect(attachedBody.bytes).toBe(12);
    expect(attachedBody.voice.kind).toBe("catalog");
    expect(attachedBody.voice.source).toBe("catalog");
    expect(attachedBody.voice.refText).toBe("这是旁白原话");
    const audio = await app.inject({ method: "GET", url: `/api/voices/${attachedBody.voice.id}/audio` });
    expect(audio.statusCode).toBe(200);
    expect(audio.rawPayload.toString()).toBe("RIFF-catalog");

    const badCategory = await app.inject({
      method: "POST",
      url: "/api/voices/from-catalog",
      payload: { characterId, relativePath: "../escape.wav" },
    });
    expect(badCategory.statusCode).toBe(400);

    // 镜头参考图存进分镜表
    const project = await app.inject({ method: "POST", url: "/api/studio/projects", payload: { title: "参考图项目" } });
    const projectId = (project.json() as { project: { id: string } }).project.id;
    const shots = await app.inject({
      method: "PUT",
      url: `/api/studio/projects/${projectId}/shots`,
      payload: {
        shots: [
          { shotSize: "近景", description: "巷口回头", characterId, referencePath: "巷子.png", referenceCategory: "scenes" },
        ],
      },
    });
    expect(shots.statusCode).toBe(200);
    const read = await app.inject({ method: "GET", url: `/api/studio/projects/${projectId}/shots` });
    const first = (read.json() as { shots: { referencePath: string; referenceCategory: string; characterId: string }[] }).shots[0];
    expect(first.referencePath).toBe("巷子.png");
    expect(first.referenceCategory).toBe("scenes");
    expect(first.characterId).toBe(characterId);
  });
});

describe("studio tasks", () => {
  const until = async (check: () => boolean, timeout = 4000) => {
    const started = Date.now();
    while (Date.now() - started < timeout) {
      if (check()) return;
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    throw new Error("等待任务状态超时");
  };

  const statusOf = (db: DatabaseSync, id: string) =>
    String((db.prepare("SELECT status FROM studio_tasks WHERE id = ?").get(id) as { status?: string } | undefined)?.status ?? "");

  const registry = (calls: string[]) => ({
    "fake.write": { role: "writer" as const, label: "写剧本", run: async () => { calls.push("write"); return { summary: "大纲已写好" }; } },
    "fake.art": { role: "art" as const, label: "出图", run: async () => { calls.push("art"); return { summary: "两张图" }; } },
    "fake.boom": {
      role: "editor" as const,
      label: "剪辑",
      run: async () => {
        calls.push("boom");
        throw new Error("ffmpeg 挂了");
      },
    },
  });

  it("hands a finished task to the next role and cancels downstream work after a failure", async () => {
    const db = new DatabaseSync(":memory:");
    const app = Fastify();
    const calls: string[] = [];
    const tasks = registerStudioTasks(app, db, { kinds: registry(calls), autoStart: false });

    const write = tasks.enqueue({ projectId: "p1", kind: "fake.write" });
    const draw = tasks.enqueue({ projectId: "p1", kind: "fake.art", dependsOn: [write.id] });

    // 第一次只跑编剧：美术在等上游，不能被提前拉起来。
    expect(await tasks.runOnce()).toBe(1);
    await until(() => statusOf(db, write.id) === "succeeded");
    expect(statusOf(db, draw.id)).toBe("queued");
    expect(calls).toEqual(["write"]);

    expect(await tasks.runOnce()).toBe(1);
    await until(() => statusOf(db, draw.id) === "succeeded");
    expect(calls).toEqual(["write", "art"]);
    const done = await app.inject({ method: "GET", url: `/api/studio/projects/p1/tasks/${draw.id}` });
    expect((done.json() as { task: { summary: string; attempts: number } }).task.summary).toBe("两张图");
    expect((done.json() as { task: { attempts: number } }).task.attempts).toBe(1);

    // 上游失败 → 下游连坐取消，不空转也不无限重试。
    const boom = tasks.enqueue({ projectId: "p1", kind: "fake.boom", maxAttempts: 1 });
    const after = tasks.enqueue({ projectId: "p1", kind: "fake.art", dependsOn: [boom.id] });
    await tasks.runOnce();
    await until(() => statusOf(db, boom.id) === "failed");
    await tasks.runOnce();
    await until(() => statusOf(db, after.id) === "canceled");
    const canceled = await app.inject({ method: "GET", url: `/api/studio/projects/p1/tasks/${after.id}` });
    expect((canceled.json() as { task: { error: string } }).task.error).toContain("上游任务失败");
    await app.close();
  });

  it("retries a failing task until it runs out of attempts", async () => {
    const db = new DatabaseSync(":memory:");
    const app = Fastify();
    const tasks = registerStudioTasks(app, db, { kinds: registry([]), autoStart: false });
    const boom = tasks.enqueue({ projectId: "p1", kind: "fake.boom", maxAttempts: 2 });

    await tasks.runOnce();
    await until(() => {
      const row = db.prepare("SELECT status, attempts, error FROM studio_tasks WHERE id = ?").get(boom.id) as { status: string; attempts: number; error: string };
      return row.status === "queued" && row.attempts === 1 && row.error.includes("ffmpeg");
    });
    // 退避一会儿再重试，第二次失败才算真失败。
    await until(() => {
      const row = db.prepare("SELECT not_before FROM studio_tasks WHERE id = ?").get(boom.id) as { not_before: number };
      return Number(row.not_before) <= Date.now();
    });
    await tasks.runOnce();
    await until(() => statusOf(db, boom.id) === "failed");
    const row = db.prepare("SELECT attempts FROM studio_tasks WHERE id = ?").get(boom.id) as { attempts: number };
    expect(Number(row.attempts)).toBe(2);
    await app.close();
  });

  it("keeps the board, batch dependencies and manual retry in SQLite", async () => {
    const db = new DatabaseSync(":memory:");
    const app = Fastify();
    registerStudioTasks(app, db, { kinds: registry([]), autoStart: false });

    const bad = await app.inject({ method: "POST", url: "/api/studio/projects/p1/tasks", payload: { kind: "nope" } });
    expect(bad.statusCode).toBe(400);

    const batch = await app.inject({
      method: "POST",
      url: "/api/studio/projects/p1/tasks/batch",
      payload: {
        tasks: [
          { kind: "fake.art", title: "镜1 出图" },
          { kind: "fake.art", title: "镜2 出图" },
          { kind: "fake.boom", title: "成片合成", dependsOn: [0, 1] },
        ],
      },
    });
    expect(batch.statusCode).toBe(201);
    const created = (batch.json() as { tasks: { id: string; dependsOn: string[] }[] }).tasks;
    expect(created).toHaveLength(3);
    expect(created[2].dependsOn).toEqual([created[0].id, created[1].id]);

    const list = await app.inject({ method: "GET", url: "/api/studio/projects/p1/tasks" });
    const board = list.json() as { tasks: unknown[]; counts: Record<string, Record<string, number>>; roles: Record<string, string> };
    expect(board.tasks).toHaveLength(3);
    expect(board.counts.art.queued).toBe(2);
    expect(board.counts.editor.queued).toBe(1);
    expect(board.roles.editor).toBe("剪辑");

    const canceled = await app.inject({ method: "PATCH", url: `/api/studio/tasks/${created[0].id}`, payload: { status: "canceled" } });
    expect(canceled.statusCode).toBe(200);
    const retried = await app.inject({ method: "POST", url: `/api/studio/tasks/${created[0].id}/retry`, payload: {} });
    expect((retried.json() as { task: { status: string } }).task.status).toBe("queued");
    const removed = await app.inject({ method: "DELETE", url: `/api/studio/tasks/${created[0].id}` });
    expect(removed.statusCode).toBe(200);
    const left = await app.inject({ method: "GET", url: "/api/studio/projects/p1/tasks" });
    expect((left.json() as { tasks: unknown[] }).tasks).toHaveLength(2);
    await app.close();
  });

  it("reclaims tasks whose executor lease expired after a crash", async () => {
    const db = new DatabaseSync(":memory:");
    const app = Fastify();
    const tasks = registerStudioTasks(app, db, { kinds: registry([]), autoStart: false, leaseMs: 5000 });
    const task = tasks.enqueue({ projectId: "p1", kind: "fake.art" });
    // 伪造「执行器拿到任务后崩了」：running + 过期租约。
    db.prepare("UPDATE studio_tasks SET status = 'running', attempts = 1, lease_until = ? WHERE id = ?").run(Date.now() - 1000, task.id);
    expect(tasks.reclaim()).toBe(1);
    expect(statusOf(db, task.id)).toBe("queued");
    await app.close();
  });

  it("releases ComfyUI vram on demand and on idle", async () => {
    const db = new DatabaseSync(":memory:");
    const app = Fastify();
    // 三个端点：显存、队列、释放。释放后把 free 改成 10GB，验证「省下来多少」。
    let freed = false;
    const stats = () =>
      freed
        ? { devices: [{ name: "NVIDIA RTX 5070", vram_total: 12 * 1024 ** 3, vram_free: 10 * 1024 ** 3 }] }
        : { devices: [{ name: "NVIDIA RTX 5070", vram_total: 12 * 1024 ** 3, vram_free: 2 * 1024 ** 3 }] };
    const calls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL, init?: { method?: string }) => {
        const url = String(input);
        calls.push(`${init?.method ?? "GET"} ${url}`);
        if (url.endsWith("/system_stats")) return new Response(JSON.stringify(stats()));
        if (url.endsWith("/queue")) return new Response(JSON.stringify({ queue_running: [], queue_pending: [] }));
        if (url.endsWith("/free")) {
          freed = true;
          return new Response("{}");
        }
        return new Response("{}", { status: 404 });
      }),
    );
    try {
      const guard = registerVramGuard(app, { comfyUrl: "http://comfy.test", enabled: false, busy: () => false });

      const before = await app.inject({ method: "GET", url: "/api/comfy/vram" });
      expect(before.statusCode).toBe(200);
      expect(before.json()).toMatchObject({ reachable: true, vramUsedMb: 10240, vramTotalMb: 12288, enabled: false });

      const manual = await app.inject({ method: "POST", url: "/api/comfy/free", payload: {} });
      expect(manual.statusCode).toBe(200);
      expect(manual.json()).toMatchObject({ ok: true, usedBeforeMb: 10240, usedAfterMb: 2048, freedMb: 8192 });
      expect(calls).toContain("POST http://comfy.test/free");

      // 关掉自动释放时，空闲再久也不自己动手
      guard.stop();
      await guard.tick();
      expect(calls.filter(call => call.startsWith("POST"))).toHaveLength(1);

      // 打开自动释放 + 空闲阈值 0，时间往前推 2 分钟，tick 一次就该放
      const patched = await app.inject({ method: "PATCH", url: "/api/comfy/vram", payload: { enabled: true, idleMinutes: 0 } });
      expect((patched.json() as { enabled: boolean; idleMs: number }).enabled).toBe(true);
      expect((patched.json() as { idleMs: number }).idleMs).toBe(30_000);
      freed = false;
      vi.useFakeTimers({ shouldAdvanceTime: true });
      vi.advanceTimersByTime(120_000);
      await guard.tick();
      vi.useRealTimers();
      expect(calls.filter(call => call === "POST http://comfy.test/free").length).toBe(2);
    } finally {
      vi.unstubAllGlobals();
      await app.close();
    }
  });
});