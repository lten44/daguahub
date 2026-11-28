import type { AgentSession, AgentMessage, AgentProposal } from "@daguahub/core";
import { apiFetch } from "./apiTransport";
import { describeHttpError } from "./api/http-error";

/**
 * 内嵌 Agent 的客户端。
 *
 * 服务端是 apps/server/src/extensions/agent.ts。三条纪律在这边的对应：
 * 工具只 propose（提案要显式 applyAgentProposal 才落地）、会话按项目+阶段分层、
 * 对话走 SSE 且思考与正文分开到达。
 */

export type { AgentSession };

export type { AgentProposal };

export type { AgentMessage };

async function json<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await apiFetch(url, init);
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(describeHttpError(res.status, text));
  }
  return (await res.json()) as T;
}

export async function fetchAgentSessions(projectId?: string, stageKey?: string): Promise<AgentSession[]> {
  const qs = new URLSearchParams();
  if (projectId) qs.set("projectId", projectId);
  if (stageKey) qs.set("stageKey", stageKey);
  const suffix = qs.toString() ? `?${qs.toString()}` : "";
  const data = await json<{ sessions: AgentSession[] }>(`/api/agent/sessions${suffix}`);
  return data.sessions;
}

export async function createAgentSession(body: {
  projectId: string;
  stageKey?: string;
  title?: string;
  skillId?: string;
}): Promise<AgentSession> {
  const data = await json<{ session: AgentSession }>("/api/agent/sessions", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return data.session;
}

export async function renameAgentSession(id: string, title: string): Promise<AgentSession> {
  const data = await json<{ session: AgentSession }>(`/api/agent/sessions/${id}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ title }),
  });
  return data.session;
}

export async function deleteAgentSession(id: string): Promise<void> {
  await json(`/api/agent/sessions/${id}`, { method: "DELETE" });
}

export async function fetchAgentMessages(
  id: string,
): Promise<{ messages: AgentMessage[]; proposals: AgentProposal[] }> {
  return json(`/api/agent/sessions/${id}/messages`);
}

/**
 * 落地目标由前端指定，服务端只做白名单校验 —— 所以这里必须说清楚写到哪。
 * 分镜目标带 shotIndex 是为了让服务端在多条提案里挑对那一条。
 */
export type AgentApplyTarget =
  | { kind: "stage"; projectId: string; stageKey: string; value?: string }
  /** field 只写一列（视频提示词）；fields 一次写多列（镜头细节），列名由服务端白名单校验。 */
  | {
      kind: "shot";
      shotId: string;
      field?: string;
      fields?: Record<string, string | number>;
      value?: string;
      shotIndex?: number;
    };

export async function applyAgentProposal(id: string, target: AgentApplyTarget): Promise<AgentProposal> {
  const data = await json<{ proposal: AgentProposal }>(`/api/agent/proposals/${id}/apply`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ target }),
  });
  return data.proposal;
}

export async function discardAgentProposal(id: string): Promise<AgentProposal> {
  const data = await json<{ proposal: AgentProposal }>(`/api/agent/proposals/${id}/discard`, { method: "POST" });
  return data.proposal;
}

export interface AgentStreamStatus {
  phase: string;
  text: string;
}

export interface AgentStreamStep {
  id: string;
  label: string;
  state: "running" | "done" | "failed";
  kind?: string;
}

export interface AgentChatHandlers {
  onThinking?: (delta: string) => void;
  onToken?: (delta: string) => void;
  onProposal?: (proposal: AgentProposal) => void;
  onDone?: (info: { messageId: string; usage?: unknown }) => void;
  onError?: (error: { message: string; hint: string; detail?: string }) => void;
  /** 服务端权威阶段（连接/思考/写正文/整理提案/完成） */
  onStatus?: (status: AgentStreamStatus) => void;
  /** 服务端执行步骤：模型推理、逐个工具调用的准备与完成 */
  onStep?: (step: AgentStreamStep) => void;
}

const EVENT_SEPARATOR = /\r?\n\r?\n/;

/**
 * 发一条消息并消费 SSE。
 *
 * 不用 EventSource：它只支持 GET，而这里要 POST 一段 body。所以自己读
 * ReadableStream，按空行切事件、按行切 `event:` / `data:`。
 * 返回的 abort 用来中断 —— 中断时服务端会把已收到的部分存库，不丢内容。
 */
export function streamAgentChat(
  body: {
    sessionId: string;
    message: string;
    context?: string;
    skillId?: string;
    /** 带多少条历史（服务端夹在 4–120）；不传用服务端默认 */
    historyWindow?: number;
    /** 等上游首个响应最多多少毫秒（服务端夹在 5s–180s）；不传用 60s */
    timeoutMs?: number;
  },
  handlers: AgentChatHandlers,
): { done: Promise<void>; abort: () => void } {
  const controller = new AbortController();

  const done = (async () => {
    const res = await apiFetch("/api/agent/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: controller.signal,
    }).catch((error: unknown) => {
      if ((error as Error)?.name === "AbortError") return null;
      throw error;
    });
    if (!res) return;
    if (!res.ok || !res.body) {
      const text = await res.text().catch(() => "");
      handlers.onError?.({
        message: `请求失败（HTTP ${res.status}）`,
        hint: "检查服务是否在运行。",
        detail: text.slice(0, 500),
      });
      return;
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let eventName = "";

    const dispatch = (data: string) => {
      if (!data) return;
      let parsed: Record<string, unknown>;
      try {
        parsed = JSON.parse(data) as Record<string, unknown>;
      } catch {
        return;
      }
      // 服务端 send("thinking"/"token", { text }) 发的是 { text }；早期前端读的是
      // parsed.delta，取到 undefined → 正文与思考永远是空串，助手气泡根本不渲染
      // （整个流式输出静默失效）。这里两种键都认，兼容旧版服务端。
      const chunkText = String(parsed.text ?? parsed.delta ?? "");
      if (eventName === "thinking") handlers.onThinking?.(chunkText);
      else if (eventName === "token") handlers.onToken?.(chunkText);
      // 服务端 send("proposal", toProposal(row)) 发的是提案对象本身，没有外面那层
      // { proposal }。以前这里读 parsed.proposal 拿到 undefined，被 append 进
      // proposals 后 `pending` 那个 filter 直接抛错，整块界面对 React 来说就是崩了。
      else if (eventName === "proposal") handlers.onProposal?.(parsed as unknown as AgentProposal);
      else if (eventName === "status") {
        handlers.onStatus?.({ phase: String(parsed.phase ?? ""), text: String(parsed.text ?? "") });
      } else if (eventName === "step") {
        handlers.onStep?.({
          id: String(parsed.id ?? ""),
          label: String(parsed.label ?? ""),
          state: (parsed.state === "done" || parsed.state === "failed" ? parsed.state : "running"),
          kind: typeof parsed.kind === "string" ? parsed.kind : undefined,
        });
      } else if (eventName === "done") {
        handlers.onDone?.({ messageId: String(parsed.messageId ?? ""), usage: parsed.usage });
      } else if (eventName === "error") {
        handlers.onError?.({
          message: String(parsed.message ?? "模型调用失败"),
          hint: String(parsed.hint ?? ""),
          detail: typeof parsed.detail === "string" ? parsed.detail : undefined,
        });
      }
    };

    for (;;) {
      const { value, done: finished } = await reader.read();
      if (finished) break;
      buffer += decoder.decode(value, { stream: true });

      let match = EVENT_SEPARATOR.exec(buffer);
      while (match) {
        const raw = buffer.slice(0, match.index);
        buffer = buffer.slice(match.index + match[0].length);
        eventName = "";
        const dataLines: string[] = [];
        for (const line of raw.split(/\r?\n/)) {
          if (line.startsWith("event:")) eventName = line.slice(6).trim();
          else if (line.startsWith("data:")) dataLines.push(line.slice(5).trim());
        }
        dispatch(dataLines.join("\n"));
        match = EVENT_SEPARATOR.exec(buffer);
      }
    }
  })().catch((error: unknown) => {
    if ((error as Error)?.name === "AbortError") return;
    handlers.onError?.({
      message: "连接中断",
      hint: "检查网络后重试；已经收到的内容不会丢。",
      detail: String(error),
    });
  });

  return { done, abort: () => controller.abort() };
}
