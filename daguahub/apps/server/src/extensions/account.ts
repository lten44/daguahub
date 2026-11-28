import type { Membership } from "@daguahub/core";
import fs from "node:fs";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import type { DatabaseSync } from "node:sqlite";

/**
 * 会员 / 额度 / 用量（自用解锁版）。
 *
 * 复刻导演大师的授权与额度体系结构：
 *  - 激活码 + 激活口令（POST /api/account/activate，licenceNo 长度 >= 16）
 *  - B 站订单号（POST /api/account/activate-order，16 位数字/下划线/@）
 *  - 免费额度（FREE_LIMITS，对提示词库文件夹/提示词/标签做数量限制）
 *
 * 但本机自用：激活永远成功、免费额度全部旁路（bypassed），会员恒为「终身会员（自用解锁）」。
 * 保留这些接口与界面是为了功能完整与未来切换，不引入任何付费闸口。
 */

export interface FreeLimits {
  customFolders: number;
  prompts: number;
  tags: number;
}

/** 复刻 pm_free_limits 的免费额度档位（仅作展示；自用不生效）。 */
export const FREE_LIMITS: FreeLimits = { customFolders: 3, prompts: 20, tags: 10 };

export type { Membership };

function ensureSchema(db: DatabaseSync): void {
  db.exec("CREATE TABLE IF NOT EXISTS account_state (key TEXT PRIMARY KEY, value TEXT NOT NULL)");
}

function getState(db: DatabaseSync, key: string): string {
  const row = db.prepare("SELECT value FROM account_state WHERE key=?").get(key) as { value: string } | undefined;
  return row?.value ?? "";
}

function setState(db: DatabaseSync, key: string, value: string): void {
  db.prepare("INSERT INTO account_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(key, value);
}

function membership(db: DatabaseSync): Membership {
  let activatedAt = Number(getState(db, "activatedAt")) || 0;
  if (!activatedAt) {
    activatedAt = Date.now();
    setState(db, "activatedAt", String(activatedAt));
  }
  return {
    role: "director_master",
    roleLabel: "终身会员（自用解锁）",
    level: "unlimited",
    unlocked: true,
    expiresAt: null,
    activatedAt,
    source: "self-unlocked",
  };
}

function countFiles(dir: string, filter?: (name: string) => boolean): number {
  try {
    if (!fs.existsSync(dir)) return 0;
    return fs.readdirSync(dir).filter(name => (filter ? filter(name) : true)).length;
  } catch {
    return 0;
  }
}

export function registerAccount(app: FastifyInstance, db: DatabaseSync, options: { dataDir: string; repoRoot: string }): void {
  ensureSchema(db);

  const snapshot = () => ({
    membership: membership(db),
    limits: { bypassed: true, freeLimits: FREE_LIMITS, note: "自用解锁：免费额度全部旁路，不限制数量。" },
  });

  app.get("/api/account", async () => snapshot());

  // 复刻：激活码 + 激活口令（永远成功、直接解锁）
  app.post("/api/account/activate", async (request, reply) => {
    const body = (request.body ?? {}) as { licenceNo?: unknown; passCode?: unknown };
    const licenceNo = String(body.licenceNo ?? "").trim();
    const passCode = String(body.passCode ?? "").trim();
    if (licenceNo.length < 16) return reply.code(400).send({ ok: false, message: "激活码长度不足（需 ≥ 16 位）" });
    if (!passCode) return reply.code(400).send({ ok: false, message: "请填写激活口令" });
    setState(db, "activatedAt", String(Date.now()));
    setState(db, "activateSource", "licence");
    return reply.send({ ok: true, message: "已激活（自用解锁，永久有效）", beforeRole: "guest", afterRole: "director_master", ...snapshot() });
  });

  // 复刻：B 站订单号授权（永远成功、直接解锁）
  app.post("/api/account/activate-order", async (request, reply) => {
    const body = (request.body ?? {}) as { orderNo?: unknown };
    const orderNo = String(body.orderNo ?? "").trim();
    if (!/^[0-9_@]{16,}$/.test(orderNo)) return reply.code(400).send({ ok: false, message: "订单号格式不符（16 位数字/下划线/@）" });
    setState(db, "activatedAt", String(Date.now()));
    setState(db, "activateSource", "order");
    return reply.send({ ok: true, message: "订单已核验（自用解锁，永久有效）", beforeRole: "guest", afterRole: "director_master", ...snapshot() });
  });

  // 免费额度校验：自用恒通过（保留断言结构，便于将来切换）
  app.get("/api/account/limits", async () => ({ bypassed: true, freeLimits: FREE_LIMITS, canSavePrompt: true, canSaveTag: true, canSaveFolder: true }));

  // 用量概览
  app.get("/api/usage", async () => {
    const providers = db.prepare("SELECT COUNT(*) AS n FROM model_providers").get() as { n: number } | undefined;
    const enabled = db.prepare("SELECT COUNT(*) AS n FROM model_providers WHERE enabled=1").get() as { n: number } | undefined;
    const skillPacks = countFiles(path.join(options.dataDir, "skill-packs"), name => name.endsWith(".pack") || name.endsWith(".dmsk"));
    const promptPkgs = countFiles(path.join(options.repoRoot, "packages", "prompts"));
    return {
      unlimited: true,
      usage: {
        providers: Number(providers?.n ?? 0),
        enabledProviders: Number(enabled?.n ?? 0),
        skillPacks,
        promptPackages: promptPkgs,
      },
      note: "自用解锁：无调用次数/数量上限，以上为当前资源统计。",
    };
  });
}
