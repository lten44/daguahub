import type { DatabaseSync } from "node:sqlite";
import { resolveSkill } from "./skills.js";
import { findProviderRow, type ProviderRow } from "./providers.js";

/**
 * 技能文本运行器（可被单技能接口与逐集流水线复用）。
 * 自用无付费校验；ComfyUI 是图像/视频后端，不作为文本模型。
 */

const LLM_KINDS = new Set(["openai", "minimax", "custom"]);

export interface SkillRunDeps {
  repoRoot: string;
  dataDir: string;
  db: DatabaseSync;
}

export interface SkillRunResult {
  output: string;
  provider: { id: string; name: string; kind: string; model: string };
  skill: { id: string; label: string; stage?: string };
}

export class SkillRunError extends Error {
  status: number;
  detail?: string;
  constructor(status: number, message: string, detail?: string) {
    super(message);
    this.status = status;
    this.detail = detail;
  }
}

export function pickTextProvider(db: DatabaseSync, providerId?: string): ProviderRow {
  let row: ProviderRow | undefined = providerId ? findProviderRow(db, providerId) : undefined;
  if (!row) {
    const all = db.prepare("SELECT * FROM model_providers WHERE enabled=1 ORDER BY created_at ASC").all() as unknown as ProviderRow[];
    row = all.find(item => LLM_KINDS.has(item.kind) && item.api_key) ?? all.find(item => LLM_KINDS.has(item.kind));
  }
  if (!row) throw new SkillRunError(400, "未配置可用的文本模型提供商（OpenAI 兼容 / MiniMax / 自定义）");
  if (!LLM_KINDS.has(row.kind)) throw new SkillRunError(400, `${row.name} 不是文本模型；技能运行需要 LLM 提供商`);
  if (!row.base_url.replace(/\/$/, "")) throw new SkillRunError(400, "提供商缺少 baseUrl");
  return row;
}

export async function runSkillText(
  deps: SkillRunDeps,
  id: string,
  input: string,
  options: { providerId?: string; temperature?: number } = {},
): Promise<SkillRunResult> {
  const trimmed = input.trim();
  if (!trimmed) throw new SkillRunError(400, "请先填写输入内容");
  const skill = resolveSkill(deps.repoRoot, deps.dataDir, id);
  if (!skill || !skill.prompt) throw new SkillRunError(404, "技能不存在或缺少提示词正文");

  const row = pickTextProvider(deps.db, options.providerId);
  const baseUrl = row.base_url.replace(/\/$/, "");
  const model = row.model || "gpt-4o-mini";

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 120000);
  try {
    const res = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(row.api_key ? { Authorization: `Bearer ${row.api_key}` } : {}),
      },
      body: JSON.stringify({
        model,
        temperature: typeof options.temperature === "number" ? options.temperature : 0.7,
        messages: [
          { role: "system", content: skill.prompt },
          { role: "user", content: trimmed },
        ],
      }),
      signal: controller.signal,
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      throw new SkillRunError(502, `模型返回 HTTP ${res.status}`, detail.slice(0, 500));
    }
    const data = (await res.json()) as { choices?: { message?: { content?: string } }[] };
    const output = data.choices?.[0]?.message?.content ?? "";
    if (!output) throw new SkillRunError(502, "模型没有返回内容");
    return {
      output,
      provider: { id: row.id, name: row.name, kind: row.kind, model },
      skill: { id: skill.id, label: skill.label, stage: skill.stage },
    };
  } catch (error) {
    if (error instanceof SkillRunError) throw error;
    const reason = error instanceof Error ? error.message : String(error);
    throw new SkillRunError(502, /abort/i.test(reason) ? "模型调用超时" : `模型调用失败：${reason}`);
  } finally {
    clearTimeout(timer);
  }
}
