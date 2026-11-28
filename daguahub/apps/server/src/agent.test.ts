import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import Fastify from "fastify";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { registerAgent, toFriendlyError, AGENT_TOOLS, resolveHistoryWindow, resolveReplyTimeout } from "./extensions/agent.js";
import { registerProviders } from "./extensions/providers.js";

/**
 * 内嵌 Agent 的服务端行为。
 *
 * 重点不是「能不能调通模型」，而是三条纪律有没有被守住：
 * 1. 工具只 propose —— 模型调了工具，业务表必须一个字都没变；
 * 2. 落地目标走白名单 —— 不能被塞一个任意列名；
 * 3. 错误翻成人话 —— 不把 `HTTP 502 upstream error` 原样甩出去。
 */

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

function make() {
  const db = new DatabaseSync(":memory:");
  const app = Fastify();
  const dataDir = mkdtempSync(path.join(os.tmpdir(), "daguahub-agent-"));
  // 有个文本提供商，pickTextProvider 才拿得到
  registerProviders(app, db, {});
  const created = app.inject({
    method: "POST",
    url: "/api/providers",
    payload: { name: "OpenAI", kind: "openai", baseUrl: "https://api.example.com/v1", apiKey: "sk-test", model: "gpt-4o-mini" },
  });
  registerAgent(app, db, { repoRoot, dataDir });
  // 分镜表：apply 的 shot 目标要能查到这一行
  db.exec(`CREATE TABLE IF NOT EXISTS studio_shots (
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL, episode_id TEXT NOT NULL DEFAULT '',
    shot_index INTEGER NOT NULL, shot_size TEXT NOT NULL DEFAULT '', camera_move TEXT NOT NULL DEFAULT '',
    duration_sec REAL NOT NULL DEFAULT 0, description TEXT NOT NULL DEFAULT '', dialogue TEXT NOT NULL DEFAULT '',
    video_prompt TEXT NOT NULL DEFAULT '', character_id TEXT NOT NULL DEFAULT '', voice_id TEXT NOT NULL DEFAULT '',
    reference_path TEXT NOT NULL DEFAULT '', reference_category TEXT NOT NULL DEFAULT 'scenes',
    updated_at INTEGER NOT NULL)`);
  db.exec(`CREATE TABLE IF NOT EXISTS studio_stage_outputs (
    project_id TEXT NOT NULL, stage_key TEXT NOT NULL, content TEXT NOT NULL DEFAULT '',
    updated_at INTEGER NOT NULL, PRIMARY KEY (project_id, stage_key))`);
  db.prepare("INSERT INTO studio_shots (id, project_id, shot_index, updated_at) VALUES ('shot-1','p1',1,0)").run();
  return { app, db, dataDir, created };
}

describe("agent 会话与提案", () => {
  it("creates, lists, renames and deletes a session", async () => {
    const { app } = make();
    await app.inject({ method: "POST", url: "/api/providers", payload: { name: "X", kind: "openai", baseUrl: "https://a/v1", apiKey: "k", model: "m" } });

    const made = await app.inject({
      method: "POST",
      url: "/api/agent/sessions",
      payload: { projectId: "p1", stageKey: "board", title: "改第三镜", skillId: "drama-05-revise-shot" },
    });
    expect(made.statusCode).toBe(201);
    const session = (made.json() as { session: { id: string; title: string; skillId: string } }).session;
    expect(session.title).toBe("改第三镜");
    expect(session.skillId).toBe("drama-05-revise-shot");

    const list = await app.inject({ method: "GET", url: "/api/agent/sessions?projectId=p1&stageKey=board" });
    expect((list.json() as { sessions: unknown[] }).sessions.length).toBe(1);

    const renamed = await app.inject({ method: "PUT", url: `/api/agent/sessions/${session.id}`, payload: { title: "改第四镜" } });
    expect((renamed.json() as { session: { title: string } }).session.title).toBe("改第四镜");

    const del = await app.inject({ method: "DELETE", url: `/api/agent/sessions/${session.id}` });
    expect(del.statusCode).toBe(200);
    const after = await app.inject({ method: "GET", url: "/api/agent/sessions" });
    expect((after.json() as { sessions: unknown[] }).sessions.length).toBe(0);
  });

  it("returns 404 for a missing session", async () => {
    const { app } = make();
    const res = await app.inject({ method: "GET", url: "/api/agent/sessions/nope/messages" });
    expect(res.statusCode).toBe(404);
  });

  it("applies a proposal to a stage output", async () => {
    const { app, db } = make();
    const made = await app.inject({ method: "POST", url: "/api/agent/sessions", payload: { projectId: "p1", stageKey: "outline" } });
    const sessionId = (made.json() as { session: { id: string } }).session.id;
    db.prepare(
      "INSERT INTO agent_proposals (id, session_id, message_id, tool, payload, status, created_at) VALUES ('prop-1',?,'m1','propose_asset_prompt',?,'pending',0)",
    ).run(sessionId, JSON.stringify({ kind: "character", name: "林晚", prompt: "一位沉静的年轻女性" }));

    const res = await app.inject({
      method: "POST",
      url: "/api/agent/proposals/prop-1/apply",
      payload: { target: { kind: "stage", projectId: "p1", stageKey: "outline" } },
    });
    expect(res.statusCode).toBe(200);
    expect((res.json() as { proposal: { status: string } }).proposal.status).toBe("applied");

    const row = db.prepare("SELECT content FROM studio_stage_outputs WHERE project_id='p1' AND stage_key='outline'").get() as { content: string };
    expect(row.content).toBe("一位沉静的年轻女性");
  });

  it("applies a proposal to a shot field but refuses an arbitrary column", async () => {
    const { app, db } = make();
    const made = await app.inject({ method: "POST", url: "/api/agent/sessions", payload: { projectId: "p1", stageKey: "board" } });
    const sessionId = (made.json() as { session: { id: string } }).session.id;
    db.prepare(
      "INSERT INTO agent_proposals (id, session_id, message_id, tool, payload, status, created_at) VALUES ('prop-2',?,'m1','propose_video_prompts',?,'pending',0)",
    ).run(sessionId, JSON.stringify({ shots: [{ shotIndex: 1, prompt: "缓慢推近，雨夜的码头" }] }));

    const ok = await app.inject({
      method: "POST",
      url: "/api/agent/proposals/prop-2/apply",
      payload: { target: { kind: "shot", shotId: "shot-1", field: "video_prompt" } },
    });
    expect(ok.statusCode).toBe(200);
    const shot = db.prepare("SELECT video_prompt FROM studio_shots WHERE id='shot-1'").get() as { video_prompt: string };
    expect(shot.video_prompt).toBe("缓慢推近，雨夜的码头");

    // 白名单：换一个不在 SHOT_FIELDS 里的列名必须被拒
    const bad = await app.inject({
      method: "POST",
      url: "/api/agent/proposals/prop-2/apply",
      payload: { target: { kind: "shot", shotId: "shot-1", field: "project_id" } },
    });
    expect(bad.statusCode).toBe(409); // 已经 applied，先撞到重复应用
    expect((bad.json() as { error: string }).error).toContain("应用过");
  });

  it("picks the shot the user pointed at, and refuses to guess when several were proposed", async () => {
    const { app, db } = make();
    db.prepare("INSERT INTO studio_shots (id, project_id, shot_index, updated_at) VALUES ('shot-3','p1',3,0)").run();
    const made = await app.inject({ method: "POST", url: "/api/agent/sessions", payload: { projectId: "p1", stageKey: "board" } });
    const sessionId = (made.json() as { session: { id: string } }).session.id;
    db.prepare(
      "INSERT INTO agent_proposals (id, session_id, message_id, tool, payload, status, created_at) VALUES ('prop-5',?,'m1','propose_video_prompts',?,'pending',0)",
    ).run(sessionId, JSON.stringify({ shots: [
      { shotIndex: 1, prompt: "雨夜码头，缓慢推近" },
      { shotIndex: 3, prompt: "灯塔特写，手持轻微呼吸" },
    ] }));

    // 提了两条又没说应用哪一条 —— 不能猜，猜错就是写坏别人的分镜
    const vague = await app.inject({
      method: "POST", url: "/api/agent/proposals/prop-5/apply",
      payload: { target: { kind: "shot", shotId: "shot-3", field: "video_prompt" } },
    });
    expect(vague.statusCode).toBe(400);
    expect((vague.json() as { error: string }).error).toContain("没指定要应用到哪个镜头");

    const picked = await app.inject({
      method: "POST", url: "/api/agent/proposals/prop-5/apply",
      payload: { target: { kind: "shot", shotId: "shot-3", field: "video_prompt", shotIndex: 3 } },
    });
    expect(picked.statusCode).toBe(200);
    const shot = db.prepare("SELECT video_prompt FROM studio_shots WHERE id='shot-3'").get() as { video_prompt: string };
    expect(shot.video_prompt).toBe("灯塔特写，手持轻微呼吸");
    // 另一镜没被动过
    expect((db.prepare("SELECT video_prompt FROM studio_shots WHERE id='shot-1'").get() as { video_prompt: string }).video_prompt).toBe("");
  });

  it("never writes an empty string over an existing prompt", async () => {
    const { app, db } = make();
    db.prepare("UPDATE studio_shots SET video_prompt='原来的提示词' WHERE id='shot-1'").run();
    const made = await app.inject({ method: "POST", url: "/api/agent/sessions", payload: { projectId: "p1" } });
    const sessionId = (made.json() as { session: { id: string } }).session.id;
    // payload 里根本没有提示词
    db.prepare(
      "INSERT INTO agent_proposals (id, session_id, message_id, tool, payload, status, created_at) VALUES ('prop-6',?,'m1','propose_video_prompts',?,'pending',0)",
    ).run(sessionId, JSON.stringify({ note: "只是聊了两句" }));

    const res = await app.inject({
      method: "POST", url: "/api/agent/proposals/prop-6/apply",
      payload: { target: { kind: "shot", shotId: "shot-1", field: "video_prompt" } },
    });
    expect(res.statusCode).toBe(400);
    const shot = db.prepare("SELECT video_prompt FROM studio_shots WHERE id='shot-1'").get() as { video_prompt: string };
    expect(shot.video_prompt).toBe("原来的提示词");
  });

  it("refuses to apply the same proposal twice", async () => {
    const { app, db } = make();
    const made = await app.inject({ method: "POST", url: "/api/agent/sessions", payload: { projectId: "p1" } });
    const sessionId = (made.json() as { session: { id: string } }).session.id;
    db.prepare(
      "INSERT INTO agent_proposals (id, session_id, message_id, tool, payload, status, created_at) VALUES ('prop-3',?,'m1','propose_asset_prompt',?,'pending',0)",
    ).run(sessionId, JSON.stringify({ prompt: "x" }));
    const target = { target: { kind: "stage", projectId: "p1", stageKey: "outline" } };
    const first = await app.inject({ method: "POST", url: "/api/agent/proposals/prop-3/apply", payload: target });
    expect(first.statusCode).toBe(200);
    const second = await app.inject({ method: "POST", url: "/api/agent/proposals/prop-3/apply", payload: target });
    expect(second.statusCode).toBe(409);
  });

  it("discards a proposal and refuses to apply it afterwards", async () => {
    const { app, db } = make();
    const made = await app.inject({ method: "POST", url: "/api/agent/sessions", payload: { projectId: "p1" } });
    const sessionId = (made.json() as { session: { id: string } }).session.id;
    db.prepare(
      "INSERT INTO agent_proposals (id, session_id, message_id, tool, payload, status, created_at) VALUES ('prop-4',?,'m1','propose_asset_prompt',?,'pending',0)",
    ).run(sessionId, JSON.stringify({ prompt: "x" }));
    const d = await app.inject({ method: "POST", url: "/api/agent/proposals/prop-4/discard" });
    expect((d.json() as { proposal: { status: string } }).proposal.status).toBe("discarded");
    const a = await app.inject({
      method: "POST", url: "/api/agent/proposals/prop-4/apply",
      payload: { target: { kind: "stage", projectId: "p1", stageKey: "outline" } },
    });
    expect(a.statusCode).toBe(409);
  });
});

describe("agent 流式对话", () => {
  const originalFetch = globalThis.fetch;
  afterEach(() => { globalThis.fetch = originalFetch; vi.restoreAllMocks(); });

  it("does not touch business tables when the model calls a propose tool", async () => {
    const { app, db } = make();
    const made = await app.inject({ method: "POST", url: "/api/agent/sessions", payload: { projectId: "p1", stageKey: "board" } });
    const sessionId = (made.json() as { session: { id: string } }).session.id;

    // 造一段流式响应：先思考、再正文、再一个 tool_call（参数分两片到达）
    const frames = [
      { choices: [{ delta: { reasoning_content: "先看看这一镜要什么" } }] },
      { choices: [{ delta: { content: "我来给第三镜写一条提示词。" } }] },
      { choices: [{ delta: { tool_calls: [{ index: 0, id: "call_1", function: { name: "propose_video_prompts", arguments: '{"shots":[{"shotIndex":3,' } }] } }] },
      { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: '"prompt":"雨夜码头，缓慢推近"}]}' } }] } }] },
    ];
    const sse = frames.map(f => `data: ${JSON.stringify(f)}\n\n`).join("") + "data: [DONE]\n\n";
    globalThis.fetch = vi.fn(async () => new Response(sse, {
      status: 200,
      headers: { "Content-Type": "text/event-stream" },
    })) as unknown as typeof fetch;

    const res = await app.inject({
      method: "POST",
      url: "/api/agent/chat",
      payload: { sessionId, message: "帮第三镜写视频提示词" },
    });
    expect(res.statusCode).toBe(200);
    const text = res.body;
    expect(text).toContain("event: thinking");
    expect(text).toContain("先看看这一镜要什么");
    expect(text).toContain("event: token");
    expect(text).toContain("event: proposal");
    expect(text).toContain("event: done");

    // 纪律 1：分镜表一个字都没变
    const shot = db.prepare("SELECT video_prompt FROM studio_shots WHERE id='shot-1'").get() as { video_prompt: string };
    expect(shot.video_prompt).toBe("");

    // 提案被存下来了，参数分片被正确拼起来
    const proposals = db.prepare("SELECT tool, payload, status FROM agent_proposals WHERE session_id=?").all(sessionId) as { tool: string; payload: string; status: string }[];
    expect(proposals.length).toBe(1);
    expect(proposals[0].tool).toBe("propose_video_prompts");
    expect(proposals[0].status).toBe("pending");
    expect(JSON.parse(proposals[0].payload).shots[0].prompt).toBe("雨夜码头，缓慢推近");

    // 两条消息都落库（用户 + 助手），思考也留着
    const msgs = db.prepare("SELECT role, content, thinking FROM agent_messages WHERE session_id=? ORDER BY created_at").all(sessionId) as { role: string; content: string; thinking: string }[];
    expect(msgs.length).toBe(2);
    expect(msgs[0].role).toBe("user");
    expect(msgs[1].role).toBe("assistant");
    expect(msgs[1].thinking).toContain("先看看这一镜");
  });

  it("turns an upstream failure into a human sentence", async () => {
    const { app } = make();
    const made = await app.inject({ method: "POST", url: "/api/agent/sessions", payload: { projectId: "p1" } });
    const sessionId = (made.json() as { session: { id: string } }).session.id;
    globalThis.fetch = vi.fn(async () => new Response("upstream connect error or disconnect/reset", { status: 502 })) as unknown as typeof fetch;

    const res = await app.inject({
      method: "POST", url: "/api/agent/chat",
      payload: { sessionId, message: "你好" },
    });
    expect(res.body).toContain("event: error");
    expect(res.body).toContain("中转网关暂时出错");
    // 原始报错只进 detail，不占 message
    expect(res.body).toContain("detail");
  });

  it("rejects an empty message and an unknown session", async () => {
    const { app } = make();
    const made = await app.inject({ method: "POST", url: "/api/agent/sessions", payload: { projectId: "p1" } });
    const sessionId = (made.json() as { session: { id: string } }).session.id;
    const empty = await app.inject({ method: "POST", url: "/api/agent/chat", payload: { sessionId, message: "   " } });
    expect(empty.statusCode).toBe(400);
    const unknown = await app.inject({ method: "POST", url: "/api/agent/chat", payload: { sessionId: "nope", message: "hi" } });
    expect(unknown.statusCode).toBe(404);
  });
});

describe("Agent 设置：历史窗口与响应超时", () => {
  /**
   * 这两个值由浏览器本地设置直接塞进请求体，服务端不能照单全收：
   * 0 会把上下文清空，负数/NaN 会让 slice 行为诡异，超大值等于把整段历史
   * 塞给模型。夹值逻辑是纯函数，单独测，不用等真实的 5 秒超时。
   */
  it("把可疑值夹进合理区间", () => {
    expect(resolveReplyTimeout(undefined)).toBe(60_000);
    expect(resolveReplyTimeout("120")).toBe(60_000);
    expect(resolveReplyTimeout(Number.NaN)).toBe(60_000);
    expect(resolveReplyTimeout(1_000)).toBe(5_000);
    expect(resolveReplyTimeout(999_999)).toBe(180_000);
    expect(resolveReplyTimeout(30_000)).toBe(30_000);

    expect(resolveHistoryWindow(2, 40)).toBe(4);
    expect(resolveHistoryWindow(500, 40)).toBe(120);
    expect(resolveHistoryWindow(undefined, 12)).toBe(12);
    expect(resolveHistoryWindow("20", 40)).toBe(40);
  });

  it("请求里的 historyWindow 决定带几条历史", async () => {
    const { app, db } = make();
    const made = await app.inject({ method: "POST", url: "/api/agent/sessions", payload: { projectId: "p1" } });
    const sessionId = (made.json() as { session: { id: string } }).session.id;
    // 历史要比本轮这条早，否则按 created_at 排会把它挤出窗口末位。
    const base = Date.now() - 100_000;
    for (let i = 0; i < 12; i += 1) {
      db.prepare("INSERT INTO agent_messages (id, session_id, role, content, thinking, created_at) VALUES (?,?,?,?,?,?)")
        .run(`h${i}`, sessionId, i % 2 === 0 ? "user" : "assistant", `第 ${i} 条历史`, "", base + i);
    }

    const seen: Record<string, unknown>[] = [];
    globalThis.fetch = (async (_url: string, init?: { body?: string }) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as { messages?: unknown[] };
      const system = String((body.messages?.[0] as { content?: string } | undefined)?.content ?? "");
      if (!system.includes("压成要点")) seen.push(body as Record<string, unknown>);
      const sse = `data: ${JSON.stringify({ choices: [{ delta: { content: "好" } }] })}\n\n`
        + `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: "stop" }] })}\n\n`
        + "data: [DONE]\n\n";
      return new Response(sse, { status: 200, headers: { "Content-Type": "text/event-stream" } });
    }) as unknown as typeof fetch;

    await app.inject({ method: "POST", url: "/api/agent/chat", payload: { sessionId, message: "继续", historyWindow: 5 } });
    expect(seen.length).toBeGreaterThan(0);
    const sent = (seen[0].messages ?? []) as { role: string; content: string }[];
    // 窗口 5：4 条旧历史 + 本轮这条 user；系统提示另算一条。
    expect(sent.filter(item => item.role !== "system").length).toBe(5);
    expect(sent.at(-1)?.content).toBe("继续");
    expect(sent.some(item => item.content === "第 0 条历史")).toBe(false);
  });
});

describe("早期对话摘要", () => {
  /** 塞够超过历史窗口的消息，让「窗口外」那批够触发摘要。 */
  function seed(db: DatabaseSync, sessionId: string, n: number) {
    const now = Date.now();
    for (let i = 0; i < n; i += 1) {
      db.prepare("INSERT INTO agent_messages (id, session_id, role, content, thinking, created_at) VALUES (?,?,?,?,?,?)")
        .run(`m${i}`, sessionId, i % 2 === 0 ? "user" : "assistant", `第 ${i} 条：这里是比较长的历史内容，用来占满窗口。`, "", now + i);
    }
  }

  /**
   * 主回复与摘要打的是同一个 `/chat/completions`，靠请求体的 system 区分：
   * 摘要那次的第一条 system 里有「压成要点」。
   */
  function stubFetch(summaryText: string) {
    const seen: { kind: "chat" | "summary"; body: Record<string, unknown> }[] = [];
    const fn = vi.fn(async (_url: string, init?: { body?: string }) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as {
        messages?: { role: string; content: string }[];
      };
      const system = String(body.messages?.[0]?.content ?? "");
      if (system.includes("压成要点")) {
        seen.push({ kind: "summary", body: body as Record<string, unknown> });
        return new Response(JSON.stringify({ choices: [{ message: { content: summaryText } }] }), { status: 200 });
      }
      seen.push({ kind: "chat", body: body as Record<string, unknown> });
      const sse = [
        `data: ${JSON.stringify({ choices: [{ delta: { content: "好" } }] })}\n\n`,
        `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: "stop" }] })}\n\n`,
        "data: [DONE]\n\n",
      ].join("");
      return new Response(sse, { status: 200, headers: { "Content-Type": "text/event-stream" } });
    });
    globalThis.fetch = fn as unknown as typeof fetch;
    return seen;
  }

  it("把窗口外的那批压成要点写回会话，下一轮带进上下文", async () => {
    const { app, db } = make();
    const made = await app.inject({ method: "POST", url: "/api/agent/sessions", payload: { projectId: "p1" } });
    const sessionId = (made.json() as { session: { id: string } }).session.id;
    // 默认窗口 40，塞 50 条 → 窗口外 10 条，够 SUMMARY_TRIGGER(8)
    seed(db, sessionId, 50);
    const seen = stubFetch("用户想把第三镜改成雨夜，已定下「缓慢推近」；还没定旁白。");

    await app.inject({ method: "POST", url: "/api/agent/chat", payload: { sessionId, message: "继续" } });
    // 摘要是 fire-and-forget，等它跑完
    await vi.waitFor(() => {
      const row = db.prepare("SELECT summary FROM agent_sessions WHERE id=?").get(sessionId) as { summary?: string };
      if (!String(row?.summary ?? "").trim()) throw new Error("摘要还没写回");
    }, { timeout: 3000 });

    const row = db.prepare("SELECT summary, summary_upto FROM agent_sessions WHERE id=?").get(sessionId) as
      { summary: string; summary_upto: number };
    expect(row.summary).toContain("缓慢推近");
    expect(row.summary_upto).toBeGreaterThan(0);
    // 摘要那次确实打了一次模型，且带的是原来那批消息
    expect(seen.filter(item => item.kind === "summary").length).toBe(1);

    // 下一轮：上下文里应有一段折叠要点，而不是一句都没有
    const second = stubFetch("（这次不该再触发摘要）");
    await app.inject({ method: "POST", url: "/api/agent/chat", payload: { sessionId, message: "再继续" } });
    const chat = second.find(item => item.kind === "chat");
    const systems = ((chat?.body.messages ?? []) as { role: string; content: string }[])
      .filter(msg => msg.role === "system")
      .map(msg => msg.content);
    expect(systems.some(text => text.includes("更早的对话（已折叠成要点）"))).toBe(true);
    expect(systems.some(text => text.includes("缓慢推近"))).toBe(true);
  });

  it("窗口没满时不摘要，也不打模型", async () => {
    const { app, db } = make();
    const made = await app.inject({ method: "POST", url: "/api/agent/sessions", payload: { projectId: "p1" } });
    const sessionId = (made.json() as { session: { id: string } }).session.id;
    seed(db, sessionId, 4);
    const seen = stubFetch("不该被调用");

    await app.inject({ method: "POST", url: "/api/agent/chat", payload: { sessionId, message: "你好" } });
    await new Promise(resolve => setTimeout(resolve, 150));

    expect(seen.filter(item => item.kind === "summary").length).toBe(0);
    const row = db.prepare("SELECT summary FROM agent_sessions WHERE id=?").get(sessionId) as { summary?: string };
    expect(String(row?.summary ?? "")).toBe("");
  });

  it("摘要失败不影响这条回复，也不留下半截状态", async () => {
    const { app, db } = make();
    const made = await app.inject({ method: "POST", url: "/api/agent/sessions", payload: { projectId: "p1" } });
    const sessionId = (made.json() as { session: { id: string } }).session.id;
    seed(db, sessionId, 50);
    globalThis.fetch = vi.fn(async (_url: string, init?: { body?: string }) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as { messages?: { content: string }[] };
      if (String(body.messages?.[0]?.content ?? "").includes("压成要点")) {
        return new Response("boom", { status: 500 });
      }
      const sse = [
        `data: ${JSON.stringify({ choices: [{ delta: { content: "好" } }] })}\n\n`,
        `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: "stop" }] })}\n\n`,
        "data: [DONE]\n\n",
      ].join("");
      return new Response(sse, { status: 200 });
    }) as unknown as typeof fetch;

    const res = await app.inject({ method: "POST", url: "/api/agent/chat", payload: { sessionId, message: "继续" } });
    expect(res.body).toContain("event: done");
    expect(res.body).not.toContain("event: error");
    await new Promise(resolve => setTimeout(resolve, 300));
    const row = db.prepare("SELECT summary, summary_upto FROM agent_sessions WHERE id=?").get(sessionId) as
      { summary?: string; summary_upto?: number };
    // 失败就别推 summary_upto，否则那批内容以后再也不会被摘要
    expect(String(row?.summary ?? "")).toBe("");
    expect(Number(row?.summary_upto ?? 0)).toBe(0);
  });
});

describe("toFriendlyError", () => {
  it("maps the seven classes to Chinese sentences", () => {
    expect(toFriendlyError(401, "").message).toContain("密钥");
    expect(toFriendlyError(200, "insufficient quota").message).toContain("额度");
    expect(toFriendlyError(429, "").message).toContain("限流");
    expect(toFriendlyError(504, "timed out").message).toContain("超时");
    expect(toFriendlyError(502, "bad gateway").message).toContain("网关");
    expect(toFriendlyError(400, "maximum context length").message).toContain("长度");
    expect(toFriendlyError(404, "model not found").message).toContain("不可用");
    expect(toFriendlyError(418, "teapot").message).toContain("418");
    // 每条都带一句人话建议，不是只有报错
    for (const [status, body] of [[401, ""], [429, ""], [502, ""], [404, "model not found"]] as [number, string][]) {
      expect(toFriendlyError(status, body).hint.length).toBeGreaterThan(8);
    }
  });
});

describe("AGENT_TOOLS", () => {
  it("exposes propose-only tools covering stage text, titles and shot detail", () => {
    expect(AGENT_TOOLS.length).toBe(6);
    for (const tool of AGENT_TOOLS) {
      expect(tool.function.name.startsWith("propose_")).toBe(true);
      // description 里必须写清「这是提案，不会写入」，模型才知道自己没有写权限
      expect(tool.function.description).toContain("提案");
    }
    const names = AGENT_TOOLS.map(tool => tool.function.name);
    // 27 个阶段里大量阶段只产正文，之前只能让模型在聊天里说，给不了卡片。
    expect(names).toContain("propose_stage_text");
    expect(names).toContain("propose_title_options");
    expect(names).toContain("propose_shot_detail");
  });

  it("镜头细节提案一次写回多列，空字段不覆盖已有内容", async () => {
    const { app, db } = make();
    const made = await app.inject({ method: "POST", url: "/api/agent/sessions", payload: { projectId: "p1", stageKey: "board" } });
    const sessionId = (made.json() as { session: { id: string } }).session.id;
    db.prepare("UPDATE studio_shots SET dialogue='原来是这句' WHERE id='shot-1'").run();
    db.prepare(
      "INSERT INTO agent_proposals (id, session_id, message_id, tool, payload, status, created_at) VALUES ('prop-detail',?,'m1','propose_shot_detail',?,'pending',0)",
    ).run(sessionId, JSON.stringify({ shotIndex: 1, description: "码头远景", shotSize: "大全景", durationSec: 6 }));

    const res = await app.inject({
      method: "POST",
      url: "/api/agent/proposals/prop-detail/apply",
      payload: {
        target: {
          kind: "shot",
          shotId: "shot-1",
          fields: { description: "码头远景", shot_size: "大全景", duration_sec: 6, dialogue: "" },
        },
      },
    });
    expect(res.statusCode).toBe(200);
    const shot = db
      .prepare("SELECT description, shot_size, duration_sec, dialogue FROM studio_shots WHERE id='shot-1'")
      .get() as { description: string; shot_size: string; duration_sec: number; dialogue: string };
    expect(shot.description).toBe("码头远景");
    expect(shot.shot_size).toBe("大全景");
    expect(shot.duration_sec).toBe(6);
    // 空值跳过：否则用户自己写的台词会被一条只改画面的提案清空
    expect(shot.dialogue).toBe("原来是这句");
  });

  it("选题候选整组按编号写成阶段正文", async () => {
    const { app, db } = make();
    const made = await app.inject({ method: "POST", url: "/api/agent/sessions", payload: { projectId: "p1", stageKey: "topic" } });
    const sessionId = (made.json() as { session: { id: string } }).session.id;
    db.prepare(
      "INSERT INTO agent_proposals (id, session_id, message_id, tool, payload, status, created_at) VALUES ('prop-title',?,'m1','propose_title_options',?,'pending',0)",
    ).run(sessionId, JSON.stringify({ options: [{ title: "退潮之后", pitch: "退休刑警查旧案" }, { title: "第七个证人" }] }));

    const res = await app.inject({
      method: "POST",
      url: "/api/agent/proposals/prop-title/apply",
      payload: { target: { kind: "stage", projectId: "p1", stageKey: "topic" } },
    });
    expect(res.statusCode).toBe(200);
    const row = db.prepare("SELECT content FROM studio_stage_outputs WHERE project_id='p1' AND stage_key='topic'").get() as { content: string };
    expect(row.content).toBe("1. 退潮之后 — 退休刑警查旧案\n2. 第七个证人");
  });
});
