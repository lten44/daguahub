import type { AgentSession, AgentMessage, AgentProposal } from "@daguahub/core";
import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import type { DatabaseSync } from "node:sqlite";
import { pickTextProvider, SkillRunError } from "./skillRunner.js";
import { resolveSkill } from "./skills.js";

/**
 * 内嵌 Agent（对话式）。
 *
 * 复刻导演大师 `StageAgentPanel` 的三条设计纪律，不引入 LangChain ——它的核心不是框架：
 *
 * 1. **工具只 propose，不 write**。模型能调 `propose_*` 三个工具，但服务端只把参数存成
 *    提案记录，一个字都不写业务表。用户在前端点「应用」才走 `POST /api/agent/proposals/:id/apply`。
 *    这是「确认卡」的根，也是它敢让模型直接改分镜的原因。
 * 2. **按「项目 - 阶段 - 会话」分层**。每个会话绑定一个 projectId + stageKey，上下文里只装
 *    该阶段该看的东西（由调用方拼好传进来），不让模型一次看到整个项目。
 * 3. **流式双通道 + 错误人话化**。正文与思考分开发（`token` / `thinking` 两个 SSE 事件），
 *    模型报错一律翻成用户能懂的一句话，不把 `HTTP 502 upstream connect error` 甩到界面上。
 *
 * 自用无付费校验。
 */

// ── 表 ──────────────────────────────────────────────────────────────────────

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS agent_sessions (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL DEFAULT '',
    stage_key TEXT NOT NULL DEFAULT '',
    title TEXT NOT NULL DEFAULT '',
    skill_id TEXT NOT NULL DEFAULT '',
    summary TEXT NOT NULL DEFAULT '',
    summary_upto INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_agent_sessions_project ON agent_sessions(project_id, stage_key, updated_at DESC);
  CREATE TABLE IF NOT EXISTS agent_messages (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL,
    role TEXT NOT NULL,
    content TEXT NOT NULL DEFAULT '',
    thinking TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_agent_messages_session ON agent_messages(session_id, created_at ASC);
  CREATE TABLE IF NOT EXISTS agent_proposals (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL,
    message_id TEXT NOT NULL DEFAULT '',
    tool TEXT NOT NULL,
    payload TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    created_at INTEGER NOT NULL,
    applied_at INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS idx_agent_proposals_session ON agent_proposals(session_id, created_at ASC);
`;

export type { AgentSession };

export type { AgentMessage };

export type { AgentProposal };

// ── 工具定义（OpenAI function calling 格式）─────────────────────────────────
//
// 三个工具全部是 propose 语义：description 里明确写「只提交提案，不写库」，
// 让模型自己也知道它没有直接改数据的能力。

/** 工具 → 中文名。步骤文案要给人看，所以放在服务端，免得前端再维护一份。 */
export const TOOL_LABELS: Record<string, string> = {
  propose_asset_prompt: "资产提示词",
  propose_frame_prompt: "分镜图提示词",
  propose_video_prompts: "视频提示词",
  propose_stage_text: "阶段正文",
  propose_title_options: "选题候选",
  propose_shot_detail: "镜头细节",
};

export const AGENT_TOOLS = [
  {
    type: "function" as const,
    function: {
      name: "propose_asset_prompt",
      description:
        "为角色、场景、道具或站位提交一条图片提示词提案。这是提案，不会写入项目；用户在界面上确认后才会落地。",
      parameters: {
        type: "object",
        properties: {
          kind: {
            type: "string",
            enum: ["character", "scene", "prop", "standing"],
            description: "资产类型：character 角色 / scene 场景 / prop 道具 / standing 站位",
          },
          name: { type: "string", description: "资产名称，例如「林晚」「废弃码头」" },
          prompt: { type: "string", description: "完整的出图提示词正文，直接可用，不要加解释" },
          negative: { type: "string", description: "负面提示词，可空" },
          note: { type: "string", description: "给用户看的一句话说明：为什么这样写" },
        },
        required: ["kind", "name", "prompt"],
      },
    },
  },
  {
    type: "function" as const,
    function: {
      name: "propose_frame_prompt",
      description:
        "为一个分镜镜号提交「分镜图」提示词提案。这是提案，不会写入分镜表；用户确认后才落地。",
      parameters: {
        type: "object",
        properties: {
          shotIndex: { type: "integer", description: "镜号，从 1 开始" },
          prompt: { type: "string", description: "分镜图提示词正文，直接可用" },
          note: { type: "string", description: "一句话说明构图意图" },
        },
        required: ["shotIndex", "prompt"],
      },
    },
  },
  {
    type: "function" as const,
    function: {
      name: "propose_video_prompts",
      description:
        "批量提交若干镜头的「视频生成」提示词提案。这是提案，不会写入分镜表；用户确认后才落地。",
      parameters: {
        type: "object",
        properties: {
          shots: {
            type: "array",
            description: "每项一个镜头",
            items: {
              type: "object",
              properties: {
                shotIndex: { type: "integer", description: "镜号，从 1 开始" },
                prompt: { type: "string", description: "视频提示词正文，含运镜与时长意图" },
                durationSec: { type: "number", description: "建议时长（秒），可空" },
                cameraMove: { type: "string", description: "运镜，例如「缓慢推近」，可空" },
              },
              required: ["shotIndex", "prompt"],
            },
          },
          note: { type: "string", description: "整批的一句话说明" },
        },
        required: ["shots"],
      },
    },
  },
  {
    type: "function" as const,
    function: {
      name: "propose_stage_text",
      description:
        "为当前阶段提交一段正文提案（选题、大纲、剧本、检查报告、旁白等都能用）。这是提案，不会写入项目；用户在界面上确认后才落地。",
      parameters: {
        type: "object",
        properties: {
          text: { type: "string", description: "完整正文，直接可用于这个阶段，不要加解释或寒暄" },
          note: { type: "string", description: "一句话说明这一版的重点，可空" },
        },
        required: ["text"],
      },
    },
  },
  {
    type: "function" as const,
    function: {
      name: "propose_title_options",
      description: "提交一组选题/标题候选，每项带一句卖点。这是提案，用户确认后整组写进当前阶段。",
      parameters: {
        type: "object",
        properties: {
          options: {
            type: "array",
            description: "候选列表，通常 3–6 条",
            items: {
              type: "object",
              properties: {
                title: { type: "string", description: "标题" },
                pitch: { type: "string", description: "一句话说明钩子/冲突在哪，可空" },
              },
              required: ["title"],
            },
          },
          note: { type: "string", description: "整组的一句话说明" },
        },
        required: ["options"],
      },
    },
  },
  {
    type: "function" as const,
    function: {
      name: "propose_shot_detail",
      description:
        "为某一镜补齐或改写画面描述、景别、运镜、时长、台词、视频提示词。这是提案，不写入分镜表；用户确认后才落地。",
      parameters: {
        type: "object",
        properties: {
          shotIndex: { type: "integer", description: "镜号，从 1 开始" },
          description: { type: "string", description: "画面描述，可空" },
          shotSize: { type: "string", description: "景别，例如「中近景」，可空" },
          cameraMove: { type: "string", description: "运镜，例如「缓慢推近」，可空" },
          durationSec: { type: "number", description: "建议时长（秒），可空" },
          dialogue: { type: "string", description: "台词或旁白，可空" },
          videoPrompt: { type: "string", description: "视频生成提示词，可空" },
          note: { type: "string", description: "一句话说明改了什么" },
        },
        required: ["shotIndex"],
      },
    },
  },
];

// ── 错误人话化（七类，与导演大师 toFriendlyLlmError 对齐）────────────────────

export interface FriendlyError {
  message: string;
  hint: string;
}

export function toFriendlyError(status: number, body: string): FriendlyError {
  const t = body.toLowerCase();
  if (status === 401 || status === 403 || /invalid.*(api.?key|token)|unauthorized|authentication/.test(t)) {
    return { message: "模型的密钥没通过验证", hint: "去「设置 → 文本模型」检查这条提供商的 API Key 是否复制完整。" };
  }
  if (/insufficient|quota|balance|欠费|额度|余额|billing/.test(t)) {
    return { message: "模型账户的额度不够了", hint: "去提供商后台看看余额或限流档位，换一条提供商也可以。" };
  }
  if (status === 429 || /rate.?limit|too many requests/.test(t)) {
    return { message: "请求太密集，被模型方限流了", hint: "等十几秒再发；持续这样说明该档位的每分钟请求数不够。" };
  }
  if (status === 504 || /timeout|timed out|etimedout/.test(t)) {
    return { message: "模型响应超时", hint: "思考型模型本身会慢，可以换一个更快的模型；也可能是网络不稳。" };
  }
  if (status === 502 || status === 503 || /bad gateway|upstream|unavailable/.test(t)) {
    return { message: "中转网关暂时出错", hint: "多半是提供商侧抖动，重试一次；一直不行就换提供商。" };
  }
  if (/maximum context|context length|token.*(limit|exceed)|too long/.test(t)) {
    return { message: "这次的内容超过了模型能接受的长度", hint: "把输入缩短，或清空这个会话重新开始（历史会一起带进去）。" };
  }
  if (status === 404 || /model.*not.*found|no such model|unknown model/.test(t)) {
    return { message: "模型不可用", hint: "去「设置 → 文本模型」重新探测一下可用模型，或在提供商后台确认该模型已开通。" };
  }
  return { message: `模型调用失败（HTTP ${status}）`, hint: "展开详情能看到原始返回；换一条提供商通常能绕过去。" };
}

// ── 行映射 ──────────────────────────────────────────────────────────────────

type SessionRow = {
  id: string; project_id: string; stage_key: string; title: string; skill_id: string;
  summary: string; summary_upto: number;
  created_at: number; updated_at: number;
};
type MessageRow = {
  id: string; session_id: string; role: string; content: string; thinking: string; created_at: number;
  /** SELECT 时用 `rowid AS rid` 带出来 —— created_at 可能同毫秒，判先后要靠它。 */
  rid?: number;
};
type ProposalRow = {
  id: string; session_id: string; message_id: string; tool: string; payload: string;
  status: string; created_at: number; applied_at: number;
};

function toSession(row: SessionRow, messageCount: number): AgentSession {
  return {
    id: row.id,
    projectId: row.project_id,
    stageKey: row.stage_key,
    title: row.title,
    skillId: row.skill_id,
    summary: row.summary ?? "",
    summaryUpto: Number(row.summary_upto ?? 0),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    messageCount,
  };
}

function toMessage(row: MessageRow): AgentMessage {
  return {
    id: row.id,
    sessionId: row.session_id,
    role: row.role === "assistant" ? "assistant" : "user",
    content: row.content,
    thinking: row.thinking,
    createdAt: row.created_at,
  };
}

function toProposal(row: ProposalRow): AgentProposal {
  let payload: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(row.payload) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) payload = parsed as Record<string, unknown>;
  } catch {
    payload = {};
  }
  return {
    id: row.id,
    sessionId: row.session_id,
    messageId: row.message_id,
    tool: row.tool,
    payload,
    status: row.status === "applied" || row.status === "discarded" ? row.status : "pending",
    createdAt: row.created_at,
    appliedAt: row.applied_at,
  };
}

// ── SSE 小工具 ──────────────────────────────────────────────────────────────

function sseEvent(event: string, data: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

// ── 早期对话摘要 ────────────────────────────────────────────────────────────
//
// 历史窗口只带最近 N 条。超过之后有两种做法：直接丢（用户会感觉「它忘了前面
// 说过什么」），或者把丢掉的那批压成一段要点放在上下文最前面。导演大师用的是
// 后者（summarizeChatWithLangChain + chatSummary），这里复刻同一件事。
//
// 三个刻意的取舍：
//   1. 摘要在回复结束后才做，不阻塞流式输出 —— 用户不该为整理历史等一秒。
//   2. 摘要失败不报错、不影响主流程，下次再试。它是增强，不是必要路径。
//   3. 只摘要「窗口外」的那批，且记下覆盖到哪条（summary_upto），不重复摘。

const SUMMARY_MAX_CHARS = 900;
/** 攒够这么多条窗口外消息才值得摘要一次；太少不值得多打一次模型。 */
const SUMMARY_TRIGGER = 8;
// 「模型一直不回话」和「用户关掉页面」是两件事，得分开处理：前者要告诉用户
// 等了多少秒、怎么放宽，后者直接放弃即可。默认 60 秒——思考型模型慢，但
// 超过一分钟还没吐第一个字节，多半是网络或 provider 挂了。
const DEFAULT_REPLY_TIMEOUT_MS = 60_000;
const MIN_REPLY_TIMEOUT_MS = 5_000;
const MAX_REPLY_TIMEOUT_MS = 180_000;

/**
 * 请求里带的历史窗口 / 超时都来自浏览器本地设置，是「用户可改的值」，
 * 不能直接信：一是别让 0 或负数把上下文清空，二是别让一个手改的 PUT
 * 把某条请求挂成十分钟。夹值逻辑单独抽出来，测试就不用等真实超时。
 */
export function resolveHistoryWindow(value: unknown, fallback: number): number {
  const base = typeof value === "number" && Number.isFinite(value) ? value : fallback;
  return Math.max(4, Math.min(120, Math.round(base)));
}

export function resolveReplyTimeout(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return DEFAULT_REPLY_TIMEOUT_MS;
  return Math.max(MIN_REPLY_TIMEOUT_MS, Math.min(MAX_REPLY_TIMEOUT_MS, Math.round(value)));
}

const SUMMARY_SYSTEM = `你把一段导演与助手的对话压成要点，供后续对话当背景使用。

要求：
- 300 字以内，中文，直接写要点，不要开场白。
- 只保留三件事：用户想要什么、已经定下来什么、还有什么没定。
- 「已经定下来什么」要包含用户明确认可过的具体内容（镜号、提示词原文、风格选择）。
- 不要复述寒暄、不要评价、不要写「用户询问了…」这类转述句式。
- 拿不准是否重要的，宁可不写。`;

function ensureSessionColumns(db: DatabaseSync): void {
  // 老库的 agent_sessions 没有这两列。CREATE TABLE IF NOT EXISTS 不会补列，
  // 所以单独查一次 PRAGMA 再决定要不要 ALTER。
  const cols = db.prepare("PRAGMA table_info(agent_sessions)").all() as unknown as { name: string }[];
  const have = new Set(cols.map(col => col.name));
  if (!have.has("summary")) db.exec("ALTER TABLE agent_sessions ADD COLUMN summary TEXT NOT NULL DEFAULT ''");
  if (!have.has("summary_upto")) db.exec("ALTER TABLE agent_sessions ADD COLUMN summary_upto INTEGER NOT NULL DEFAULT 0");
}

/** 把一批消息拼成给摘要模型看的原文。assistant 的 thinking 不进 —— 那是过程，不是结论。 */
function transcriptForSummary(rows: MessageRow[]): string {
  const lines: string[] = [];
  for (const row of rows) {
    const who = row.role === "assistant" ? "助手" : "用户";
    const body = String(row.content ?? "").trim();
    if (!body) continue;
    lines.push(`${who}：${body}`);
  }
  return lines.join("\n\n");
}

/**
 * 把「已经落到窗口外、但还没被摘要覆盖」的那批消息压成要点写回会话。
 *
 * 只在两个条件都满足时才打模型：① 未覆盖的消息够多（SUMMARY_TRIGGER）；
 * ② 确实有窗口外的内容（否则摘要没有意义，还会把 summary_upto 推到最新）。
 * 失败静默 —— 下次对话会再试，摘要本身是增强不是必要路径。
 */
async function summarizeHistory(args: {
  db: DatabaseSync;
  sessionId: string;
  provider: { base_url: string; api_key: string; model: string };
  baseUrl: string;
  model: string;
  historyWindow: number;
}): Promise<void> {
  const { db, sessionId, provider, baseUrl, model, historyWindow } = args;
  try {
    const rows = db
      .prepare("SELECT rowid AS rid, * FROM agent_messages WHERE session_id=? ORDER BY created_at ASC, rowid ASC")
      .all(sessionId) as unknown as MessageRow[];
    if (rows.length <= historyWindow) return;

    const sessionRow = db
      .prepare("SELECT summary, summary_upto FROM agent_sessions WHERE id=?")
      .get(sessionId) as { summary?: string; summary_upto?: number } | undefined;
    const summaryUpto = Number(sessionRow?.summary_upto ?? 0);
    const priorSummary = String(sessionRow?.summary ?? "").trim();

    // 窗口外 = 除最后 historyWindow 条之外的全部；再减去已被摘要覆盖的。
    const outside = rows.slice(0, Math.max(0, rows.length - historyWindow));
    const pending = outside.filter(row => Number(row.rid ?? 0) > summaryUpto);
    if (pending.length < SUMMARY_TRIGGER) return;

    const transcript = transcriptForSummary(pending);
    if (!transcript.trim()) return;

    const prompt = priorSummary
      ? `已经有一份旧要点：\n\n${priorSummary}\n\n下面是之后继续发生的对话，把它并进要点里，输出完整的新要点：\n\n${transcript}`
      : transcript;

    const res = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(provider.api_key ? { Authorization: `Bearer ${provider.api_key}` } : {}),
      },
      body: JSON.stringify({
        model,
        temperature: 0.2,
        messages: [
          { role: "system", content: SUMMARY_SYSTEM },
          { role: "user", content: prompt },
        ],
      }),
      signal: AbortSignal.timeout(120_000),
    });
    if (!res.ok) return;
    const payload = (await res.json()) as { choices?: { message?: { content?: string } }[] };
    const text = String(payload.choices?.[0]?.message?.content ?? "").trim();
    if (!text) return;

    const lastRid = Number(pending[pending.length - 1]?.rid ?? 0);
    db.prepare("UPDATE agent_sessions SET summary=?, summary_upto=? WHERE id=?")
      .run(text.slice(0, SUMMARY_MAX_CHARS), lastRid, sessionId);
  } catch {
    // 摘要失败不影响对话本身。下次再试。
  }
}

// ── 路由 ────────────────────────────────────────────────────────────────────

export interface AgentOptions {
  repoRoot: string;
  dataDir: string;
  /** 历史窗口：带进模型上下文的最近消息条数（与导演大师 dm_agent_history_window 默认 40 一致） */
  historyWindow?: number;
}

const HISTORY_DEFAULT = 40;

/** apply 时允许写回的分镜字段（白名单，防止模型塞进来一个任意列名） */
const SHOT_FIELDS = new Set(["video_prompt", "description", "shot_size", "camera_move", "dialogue"]);


/**
 * 提案里要落地的正文。
 *
 * 三个工具的 payload 形状不一样：`propose_asset_prompt` 顶层就有 `prompt`，
 * 而 `propose_video_prompts` 把提示词放在 `shots[]` 里 —— 一条消息可能同时
 * 提了十几个镜头，得按 `shotIndex` 挑出用户真正要应用的那一条。
 * 前端在确认卡上能改文字，所以 target.value 优先级最高。
 */
function resolveProposalText(payload: Record<string, unknown>, target: Record<string, unknown>): string {
  if (typeof target.value === "string" && target.value.trim()) return target.value;
  const shots = Array.isArray(payload.shots) ? payload.shots : [];
  if (shots.length) {
    const want = Number(target.shotIndex);
    const picked = Number.isFinite(want)
      ? shots.find(shot => Number((shot as Record<string, unknown>)?.shotIndex) === want)
      // 没指定镜头且只提了一条，就直接用那一条；多条则要求指定，避免写错镜头。
      : shots.length === 1 ? shots[0] : undefined;
    const text = String((picked as Record<string, unknown> | undefined)?.prompt ?? "");
    if (text.trim()) return text;
    return "";
  }
  // 阶段正文 / 选题候选 / 镜头细节用各自的字段名，这里统一摊成一段可落库的文本。
  if (typeof payload.text === "string" && payload.text.trim()) return payload.text;
  const options = Array.isArray(payload.options) ? payload.options : [];
  if (options.length) {
    return options
      .map((item, index) => {
        const option = (item ?? {}) as Record<string, unknown>;
        const title = String(option.title ?? "").trim();
        const pitch = String(option.pitch ?? "").trim();
        return title ? `${index + 1}. ${title}${pitch ? ` — ${pitch}` : ""}` : "";
      })
      .filter(line => line.length > 0)
      .join("\n");
  }
  if (typeof payload.videoPrompt === "string" && payload.videoPrompt.trim()) return payload.videoPrompt;
  return String(payload.prompt ?? payload.content ?? "");
}

export function registerAgent(app: FastifyInstance, db: DatabaseSync, options: AgentOptions): void {
  db.exec(SCHEMA);
  ensureSessionColumns(db);
  const historyWindow = Math.max(6, Math.min(200, options.historyWindow ?? HISTORY_DEFAULT));

  // ── 会话 ──
  app.get("/api/agent/sessions", async request => {
    const q = request.query as { projectId?: string; stageKey?: string };
    const where: string[] = [];
    const args: string[] = [];
    if (q.projectId) { where.push("project_id=?"); args.push(q.projectId); }
    if (q.stageKey) { where.push("stage_key=?"); args.push(q.stageKey); }
    const sql = `SELECT * FROM agent_sessions ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY updated_at DESC LIMIT 100`;
    const rows = db.prepare(sql).all(...args) as unknown as SessionRow[];
    const counts = new Map<string, number>();
    for (const row of rows) {
      const n = db.prepare("SELECT COUNT(*) AS n FROM agent_messages WHERE session_id=?").get(row.id) as { n: number } | undefined;
      counts.set(row.id, Number(n?.n ?? 0));
    }
    return { sessions: rows.map(row => toSession(row, counts.get(row.id) ?? 0)) };
  });

  app.post("/api/agent/sessions", async (request, reply) => {
    const body = (request.body ?? {}) as {
      projectId?: unknown; stageKey?: unknown; title?: unknown; skillId?: unknown;
    };
    const id = randomUUID();
    const now = Date.now();
    const title = String(body.title ?? "").trim() || "新对话";
    db.prepare(
      "INSERT INTO agent_sessions (id, project_id, stage_key, title, skill_id, created_at, updated_at) VALUES (?,?,?,?,?,?,?)",
    ).run(
      id,
      String(body.projectId ?? ""),
      String(body.stageKey ?? ""),
      title,
      String(body.skillId ?? ""),
      now,
      now,
    );
    const row = db.prepare("SELECT * FROM agent_sessions WHERE id=?").get(id) as unknown as SessionRow;
    return reply.code(201).send({ session: toSession(row, 0) });
  });

  app.delete("/api/agent/sessions/:id", async (request, reply) => {
    const { id } = request.params as { id: string };
    const exists = db.prepare("SELECT id FROM agent_sessions WHERE id=?").get(id);
    if (!exists) return reply.code(404).send({ error: "会话不存在" });
    db.prepare("DELETE FROM agent_proposals WHERE session_id=?").run(id);
    db.prepare("DELETE FROM agent_messages WHERE session_id=?").run(id);
    db.prepare("DELETE FROM agent_sessions WHERE id=?").run(id);
    return { ok: true };
  });

  app.put("/api/agent/sessions/:id", async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as { title?: unknown; skillId?: unknown };
    const row = db.prepare("SELECT * FROM agent_sessions WHERE id=?").get(id) as unknown as SessionRow | undefined;
    if (!row) return reply.code(404).send({ error: "会话不存在" });
    const title = typeof body.title === "string" ? body.title.trim() || row.title : row.title;
    const skillId = typeof body.skillId === "string" ? body.skillId : row.skill_id;
    db.prepare("UPDATE agent_sessions SET title=?, skill_id=?, updated_at=? WHERE id=?").run(title, skillId, Date.now(), id);
    const next = db.prepare("SELECT * FROM agent_sessions WHERE id=?").get(id) as unknown as SessionRow;
    return { session: toSession(next, 0) };
  });

  // ── 历史 ──
  app.get("/api/agent/sessions/:id/messages", async (request, reply) => {
    const { id } = request.params as { id: string };
    const row = db.prepare("SELECT id FROM agent_sessions WHERE id=?").get(id);
    if (!row) return reply.code(404).send({ error: "会话不存在" });
    const messages = (db
      .prepare("SELECT * FROM agent_messages WHERE session_id=? ORDER BY created_at ASC, rowid ASC")
      .all(id) as unknown as MessageRow[]).map(toMessage);
    const proposals = (db
      .prepare("SELECT * FROM agent_proposals WHERE session_id=? ORDER BY created_at ASC, rowid ASC")
      .all(id) as unknown as ProposalRow[]).map(toProposal);
    return { messages, proposals };
  });

  // ── 对话（SSE 流式）──
  //
  // 双通道：`thinking` 与 `token` 分开，前端可以只渲染正文、把思考折叠起来。
  // 工具调用不在这里执行 —— 只落成提案记录，再回一条 tool 消息让模型把话说完。
  app.post("/api/agent/chat", async (request, reply) => {
    const body = (request.body ?? {}) as {
      sessionId?: unknown; message?: unknown; providerId?: unknown; skillId?: unknown;
      temperature?: unknown; context?: unknown; historyWindow?: unknown; timeoutMs?: unknown;
    };
    const sessionId = String(body.sessionId ?? "");
    const text = String(body.message ?? "").trim();
    if (!sessionId) return reply.code(400).send({ error: "缺少 sessionId" });
    if (!text) return reply.code(400).send({ error: "请先输入内容" });

    const session = db.prepare("SELECT * FROM agent_sessions WHERE id=?").get(sessionId) as unknown as SessionRow | undefined;
    if (!session) return reply.code(404).send({ error: "会话不存在" });

    let provider;
    try {
      provider = pickTextProvider(db, typeof body.providerId === "string" ? body.providerId : undefined);
    } catch (error) {
      if (error instanceof SkillRunError) return reply.code(error.status).send({ error: error.message });
      throw error;
    }

    // 技能正文：会话绑定的技能优先，其次请求里指定的，最后不要 system 提示。
    const skillId = String(body.skillId ?? session.skill_id ?? "");
    let systemPrompt = "";
    if (skillId) {
      const skill = resolveSkill(options.repoRoot, options.dataDir, skillId);
      if (skill?.prompt) systemPrompt = skill.prompt;
    }
    // 阶段上下文：由调用方拼好传进来（画布节点摘要、当前分镜表、导演手法等），
    // 服务端不自己查库 —— 每个阶段该看什么属于业务知识，不属于这一层。
    const stageContext = typeof body.context === "string" ? body.context.trim() : "";
    if (stageContext) {
      systemPrompt += `${systemPrompt ? "\n\n" : ""}## 当前阶段的数据\n\n${stageContext}`;
    }
    if (AGENT_TOOLS.length) {
      systemPrompt += `${systemPrompt ? "\n\n" : ""}## 关于写数据\n\n你不能直接修改项目。需要落地时调用 propose_* 工具提交提案，`
        + `由用户在界面上确认。不要在正文里假装已经写入。`;
    }

    const now = Date.now();
    const userMessageId = randomUUID();
    db.prepare("INSERT INTO agent_messages (id, session_id, role, content, thinking, created_at) VALUES (?,?,?,?,?,?)")
      .run(userMessageId, sessionId, "user", text, "", now);

    // 历史窗口：带最近 N 条，再加上一条覆盖更早内容的摘要（有的话）。
    // rowid 带出来用于判先后 —— created_at 可能同毫秒，光看时间判不出顺序。
    const history = db
      .prepare("SELECT rowid AS rid, * FROM agent_messages WHERE session_id=? ORDER BY created_at ASC, rowid ASC")
      .all(sessionId) as unknown as MessageRow[];
    const sessionRow = db
      .prepare("SELECT summary, summary_upto FROM agent_sessions WHERE id=?")
      .get(sessionId) as { summary?: string; summary_upto?: number } | undefined;
    const priorSummary = String(sessionRow?.summary ?? "").trim();
    const summaryUpto = Number(sessionRow?.summary_upto ?? 0);
    // 摘要覆盖过的那些不再逐条带 —— 它们的内容已经在摘要里，重复带等于白占窗口。
    const rest = summaryUpto > 0 ? history.filter(row => Number(row.rid ?? 0) > summaryUpto) : history;
    // 历史窗口与超时都允许按请求覆盖（Agent 设置面板存的偏好）：同一台机器上
    // 不同项目对「带多少条历史」「最多等多久」的忍耐度不一样，没必要为此重启服务。
    const requestWindow = resolveHistoryWindow(body.historyWindow, historyWindow);
    const timeoutMs = resolveReplyTimeout(body.timeoutMs);
    const trimmed = rest.slice(-requestWindow);

    const messages: { role: string; content: string; tool_calls?: unknown; tool_call_id?: string }[] = [];
    if (systemPrompt) messages.push({ role: "system", content: systemPrompt });
    if (priorSummary) {
      messages.push({ role: "system", content: `## 更早的对话（已折叠成要点）\n\n${priorSummary}` });
    }
    for (const row of trimmed) {
      messages.push({ role: row.role === "assistant" ? "assistant" : "user", content: row.content });
    }

    const baseUrl = provider.base_url.replace(/\/$/, "");
    const model = provider.model || "gpt-4o-mini";

    reply.raw.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });

    const clientGone = new AbortController();
    request.raw.on("close", () => clientGone.abort());
    // 上游用自己的 controller：客户端断开要静默放弃，超时要给用户一句解释。
    const upstream = new AbortController();
    let timedOut = false;
    const timeoutTimer = setTimeout(() => {
      timedOut = true;
      upstream.abort();
    }, timeoutMs);
    clientGone.signal.addEventListener("abort", () => upstream.abort());

    let content = "";
    let thinking = "";
    const createdProposals: AgentProposal[] = [];
    let assistantMessageId = "";

    const send = (event: string, data: unknown) => {
      if (reply.raw.writableEnded) return;
      reply.raw.write(sseEvent(event, data));
    };

    // 阶段文案（status）与执行步骤（step）由服务端发，客户端不再靠猜：
    // 只有服务端知道「连上了没有」「是不是在等首个 token」「是不是在整理工具调用」。
    let phase = "";
    const setPhase = (next: string, text: string) => {
      if (phase === next) return;
      phase = next;
      send("status", { phase: next, text });
    };
    const step = (id: string, label: string, state: "running" | "done" | "failed", kind: string) =>
      send("step", { id, label, state, kind });

    try {
      setPhase("connecting", "正在连接模型…");
      step("model", "模型推理", "running", "model");
      const res = await fetch(`${baseUrl}/chat/completions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(provider.api_key ? { Authorization: `Bearer ${provider.api_key}` } : {}),
        },
        body: JSON.stringify({
          model,
          temperature: typeof body.temperature === "number" ? body.temperature : 0.7,
          stream: true,
          messages,
          tools: AGENT_TOOLS,
          tool_choice: "auto",
        }),
        signal: upstream.signal,
      });

      if (!res.ok || !res.body) {
        const raw = await res.text().catch(() => "");
        const friendly = toFriendlyError(res.status, raw);
        send("error", { ...friendly, detail: raw.slice(0, 500) });
        reply.raw.end();
        return;
      }

      // 流式解析：只处理需要的事件，其余（含 usage、心跳）忽略。
      // tool_calls 会分片到达，按 index 累积参数再解析。
      const toolAcc = new Map<number, { id: string; name: string; args: string }>();
      const decoder = new TextDecoder();
      let buffer = "";

      const handleLine = async (line: string) => {
        if (!line.startsWith("data:")) return;
        const payload = line.slice(5).trim();
        if (!payload || payload === "[DONE]") return;
        let json: {
          choices?: {
            delta?: {
              content?: string | null;
              reasoning_content?: string | null;
              reasoning?: string | null;
              tool_calls?: { index: number; id?: string; function?: { name?: string; arguments?: string } }[];
            };
          }[];
        };
        try { json = JSON.parse(payload) as typeof json; } catch { return; }
        const delta = json.choices?.[0]?.delta;
        if (!delta) return;

        const think = delta.reasoning_content ?? delta.reasoning ?? "";
        if (think) {
          thinking += think;
          setPhase("thinking", "正在思考…");
          send("thinking", { text: think });
        }
        if (delta.content) {
          content += delta.content;
          setPhase("answering", "正在写正文…");
          send("token", { text: delta.content });
        }
        for (const call of delta.tool_calls ?? []) {
          const idx = call.index ?? 0;
          const cur = toolAcc.get(idx) ?? { id: call.id ?? "", name: "", args: "" };
          if (call.id) cur.id = call.id;
          if (call.function?.name && !cur.name) {
            cur.name = call.function.name;
            // 名字一到就先把步骤挂出来 —— 参数还在流，用户至少知道它在准备什么。
            const label = TOOL_LABELS[cur.name] ?? cur.name;
            step(`tool-${idx}`, `准备提案：${label}`, "running", "tool");
          } else if (call.function?.name) {
            cur.name = call.function.name;
          }
          if (call.function?.arguments) cur.args += call.function.arguments;
          toolAcc.set(idx, cur);
        }
      };

      for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
        buffer += decoder.decode(chunk, { stream: true });
        let nl = buffer.indexOf("\n");
        while (nl >= 0) {
          const line = buffer.slice(0, nl).replace(/\r$/, "");
          buffer = buffer.slice(nl + 1);
          await handleLine(line);
          nl = buffer.indexOf("\n");
        }
      }
      if (buffer.trim()) await handleLine(buffer.trim());
      step("model", "模型推理", "done", "model");

      // 落库助手消息
      assistantMessageId = randomUUID();
      const finishedAt = Date.now();
      db.prepare("INSERT INTO agent_messages (id, session_id, role, content, thinking, created_at) VALUES (?,?,?,?,?,?)")
        .run(assistantMessageId, sessionId, "assistant", content, thinking, finishedAt);

      // 工具调用 → 提案（这里不写业务表，只记录）
      if (toolAcc.size > 0) setPhase("proposals", "整理提案…");
      for (const [idx, call] of [...toolAcc.entries()]) {
        if (!call.name) continue;
        let args: unknown = {};
        try { args = JSON.parse(call.args || "{}"); } catch { args = {}; }
        if (!args || typeof args !== "object" || Array.isArray(args)) args = {};
        const proposalId = randomUUID();
        db.prepare(
          "INSERT INTO agent_proposals (id, session_id, message_id, tool, payload, status, created_at) VALUES (?,?,?,?,?, 'pending', ?)",
        ).run(proposalId, sessionId, assistantMessageId, call.name, JSON.stringify(args), finishedAt);
        const row = db.prepare("SELECT * FROM agent_proposals WHERE id=?").get(proposalId) as unknown as ProposalRow;
        createdProposals.push(toProposal(row));
        step(`tool-${idx}`, `准备提案：${TOOL_LABELS[call.name] ?? call.name}`, "done", "tool");
        send("proposal", toProposal(row));
      }

      db.prepare("UPDATE agent_sessions SET updated_at=? WHERE id=?").run(finishedAt, sessionId);
      setPhase("done", "");
      send("done", { messageId: assistantMessageId, proposals: createdProposals.length });

      // 摘要放在 done 之后做：用户已经看到回复，不需要为整理历史多等一秒。
      // 不 await —— 它失败既不影响这条回复，也不该让 SSE 挂着。
      void summarizeHistory({ db, sessionId, provider, baseUrl, model, historyWindow: requestWindow });
    } catch (error) {
      if (timedOut) {
        // 超时不是「模型调用失败」——把等了多久和能怎么改说清楚，比抛原始
        // AbortError 有用；这条消息也不会被当成用户主动断开去存半截回复。
        const seconds = Math.round(timeoutMs / 1000);
        step("model", "模型推理", "failed", "model");
        send("error", {
          message: `等了 ${seconds} 秒模型还没回话，已经断开。`,
          hint: "可以在 Agent 设置里放宽超时，或换一个更快的模型（思考型模型通常更慢）。",
          detail: "",
        });
      } else if (clientGone.signal.aborted) {
        // 用户主动断开：把已经收到的部分存下来，别丢。
        if (content || thinking) {
          const mid = randomUUID();
          db.prepare("INSERT INTO agent_messages (id, session_id, role, content, thinking, created_at) VALUES (?,?,?,?,?,?)")
            .run(mid, sessionId, "assistant", content, thinking, Date.now());
          db.prepare("UPDATE agent_sessions SET updated_at=? WHERE id=?").run(Date.now(), sessionId);
        }
      } else {
        const reason = error instanceof Error ? error.message : String(error);
        const friendly = /abort/i.test(reason)
          ? { message: "模型响应超时", hint: "思考型模型会特别慢，可以换一个更快的模型。" }
          : { message: `模型调用失败：${reason}`, hint: "检查网络与提供商配置，或换一条提供商。" };
        step("model", "模型推理", "failed", "model");
        send("error", { ...friendly, detail: reason.slice(0, 500) });
      }
    } finally {
      clearTimeout(timeoutTimer);
      if (!reply.raw.writableEnded) reply.raw.end();
    }
  });

  // ── 提案落地 ──
  //
  // 用户在前端点「应用」才走到这里。target 由前端指定，服务端只做白名单校验 + 写。
  // 这样 Agent 模块不需要懂「哪个阶段的输出该存哪」这类业务知识。
  app.post("/api/agent/proposals/:id/apply", async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as { target?: unknown };
    const row = db.prepare("SELECT * FROM agent_proposals WHERE id=?").get(id) as unknown as ProposalRow | undefined;
    if (!row) return reply.code(404).send({ error: "提案不存在" });
    if (row.status === "applied") return reply.code(409).send({ error: "这条提案已经应用过了" });
    if (row.status === "discarded") return reply.code(409).send({ error: "这条提案已经丢弃" });
    const proposal = toProposal(row);

    const target = (body.target ?? {}) as Record<string, unknown>;
    const kind = String(target.kind ?? "");
    const now = Date.now();

    if (kind === "stage") {
      const projectId = String(target.projectId ?? "");
      const stageKey = String(target.stageKey ?? "");
      if (!projectId || !stageKey) return reply.code(400).send({ error: "缺少 projectId 或 stageKey" });
      const content = resolveProposalText(proposal.payload, target);
      if (!content.trim()) {
        return reply.code(400).send({ error: "提案里没有可写入的正文" });
      }
      // 阶段锁优先于提案：锁住之后连 Agent 也不能覆盖，避免「确认了却想不起来锁过」。
      // 老库（没有 locked 列）或测试库（还没建这张表）读不到锁，按未锁处理，不要因此 500。
      let stageLocked = false;
      try {
        const stageLock = db
          .prepare("SELECT locked FROM studio_stage_outputs WHERE project_id=? AND stage_key=?")
          .get(projectId, stageKey) as { locked: number } | undefined;
        stageLocked = Boolean(stageLock?.locked);
      } catch {
        stageLocked = false;
      }
      if (stageLocked) {
        return reply.code(409).send({ error: "这个阶段已锁定，先在创作台解锁再应用", locked: true });
      }
      db.prepare(
        `INSERT INTO studio_stage_outputs (project_id, stage_key, content, updated_at) VALUES (?,?,?,?)
         ON CONFLICT(project_id, stage_key) DO UPDATE SET content=excluded.content, updated_at=excluded.updated_at`,
      ).run(projectId, stageKey, content, now);
    } else if (kind === "shot") {
      const shotId = String(target.shotId ?? "");
      if (!shotId) return reply.code(400).send({ error: "缺少 shotId" });
      const exists = db.prepare("SELECT id FROM studio_shots WHERE id=?").get(shotId);
      if (!exists) return reply.code(404).send({ error: "分镜不存在" });
      // 一次可以写多列（「镜头细节」提案），也可以只写一列（视频提示词提案）。
      // 列名只接受白名单，值一律走参数绑定。
      const fields = target.fields && typeof target.fields === "object"
        ? { ...(target.fields as Record<string, unknown>) }
        : {};
      if (Object.keys(fields).length === 0) {
        fields[String(target.field ?? "video_prompt")] = resolveProposalText(proposal.payload, target);
      }
      const allowed = new Set([...SHOT_FIELDS, "duration_sec"]);
      const assignments: string[] = [];
      const values: (string | number)[] = [];
      for (const [column, rawValue] of Object.entries(fields)) {
        if (!allowed.has(column)) return reply.code(400).send({ error: `不支持写回分镜字段 ${column}` });
        if (column === "duration_sec") {
          const seconds = Number(rawValue);
          if (!Number.isFinite(seconds) || seconds <= 0) continue;
          assignments.push(`${column}=?`);
          values.push(seconds);
          continue;
        }
        const text = String(rawValue ?? "");
        // 空字段跳过：写空等于把用户已经调好的那一栏清掉。
        if (!text.trim()) continue;
        assignments.push(`${column}=?`);
        values.push(text);
      }
      if (assignments.length === 0) {
        return reply.code(400).send({ error: "提案里没有可写入的正文，或没指定要应用到哪个镜头" });
      }
      db.prepare(`UPDATE studio_shots SET ${assignments.join(", ")}, updated_at=? WHERE id=?`).run(...values, now, shotId);
    } else {
      return reply.code(400).send({ error: `不支持的落地目标 ${kind || "(空)"}` });
    }

    db.prepare("UPDATE agent_proposals SET status='applied', applied_at=? WHERE id=?").run(now, id);
    const next = db.prepare("SELECT * FROM agent_proposals WHERE id=?").get(id) as unknown as ProposalRow;
    return { proposal: toProposal(next) };
  });

  app.post("/api/agent/proposals/:id/discard", async (request, reply) => {
    const { id } = request.params as { id: string };
    const row = db.prepare("SELECT * FROM agent_proposals WHERE id=?").get(id) as unknown as ProposalRow | undefined;
    if (!row) return reply.code(404).send({ error: "提案不存在" });
    if (row.status === "applied") return reply.code(409).send({ error: "已经应用过的提案不能丢弃" });
    db.prepare("UPDATE agent_proposals SET status='discarded' WHERE id=?").run(id);
    const next = db.prepare("SELECT * FROM agent_proposals WHERE id=?").get(id) as unknown as ProposalRow;
    return { proposal: toProposal(next) };
  });
}
