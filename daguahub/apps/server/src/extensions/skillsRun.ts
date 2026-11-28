import type { FastifyInstance } from "fastify";
import type { DatabaseSync } from "node:sqlite";
import { runSkillText, SkillRunError } from "./skillRunner.js";

/**
 * 技能单次运行：把某阶段技能正文作为 system 提示，用户输入作为 user，调用已登记的文本模型。
 * 逻辑集中在 skillRunner，逐集流水线复用同一实现。自用无付费校验。
 */
export function registerSkillsRun(
  app: FastifyInstance,
  db: DatabaseSync,
  options: { repoRoot: string; dataDir: string },
): void {
  app.post("/api/skills/:id/run", async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = (request.body ?? {}) as { input?: unknown; providerId?: unknown; temperature?: unknown };
    try {
      return await runSkillText(
        { repoRoot: options.repoRoot, dataDir: options.dataDir, db },
        id,
        String(body.input ?? ""),
        {
          providerId: typeof body.providerId === "string" ? body.providerId : undefined,
          temperature: typeof body.temperature === "number" ? body.temperature : undefined,
        },
      );
    } catch (error) {
      if (error instanceof SkillRunError) return reply.code(error.status).send({ error: error.message, detail: error.detail });
      throw error;
    }
  });
}
