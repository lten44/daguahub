import type { FastifyInstance } from "fastify";
import type { DatabaseSync } from "node:sqlite";
import { STAGES } from "./skills.js";
import { runSkillText, SkillRunError } from "./skillRunner.js";

/**
 * 逐集流水线：把某一集正文按选定的阶段链条串起来跑技能（前一步产出作为下一步输入），
 * 结果持久化到 studio_episode_outputs。自用无付费校验。
 */

const DEFAULT_CHAIN = ["outline", "scriptWrite", "boardSplit"];

interface EpisodeRow {
  id: string;
  project_id: string;
  ep_index: number;
  title: string;
  content: string;
}

export function registerStudioPipeline(
  app: FastifyInstance,
  db: DatabaseSync,
  options: { repoRoot: string; dataDir: string },
): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS studio_episode_outputs (
      project_id TEXT NOT NULL,
      episode_id TEXT NOT NULL,
      stage_key TEXT NOT NULL,
      content TEXT NOT NULL DEFAULT '',
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (project_id, episode_id, stage_key)
    );
  `);

  const getEpisode = (projectId: string, episodeId: string) =>
    db.prepare("SELECT * FROM studio_episodes WHERE project_id = ? AND id = ?").get(projectId, episodeId) as unknown as EpisodeRow | undefined;

  const listOutputs = (projectId: string, episodeId: string) => {
    const rows = db
      .prepare("SELECT stage_key, content FROM studio_episode_outputs WHERE project_id = ? AND episode_id = ?")
      .all(projectId, episodeId) as unknown as { stage_key: string; content: string }[];
    const outputs: Record<string, string> = {};
    for (const row of rows) outputs[row.stage_key] = row.content;
    return outputs;
  };

  app.get<{ Params: { id: string; episodeId: string } }>(
    "/api/studio/projects/:id/episodes/:episodeId/outputs",
    async (request, reply) => {
      if (!getEpisode(request.params.id, request.params.episodeId)) return reply.code(404).send({ error: "分集不存在" });
      return { outputs: listOutputs(request.params.id, request.params.episodeId) };
    },
  );

  app.post<{ Params: { id: string; episodeId: string }; Body: { stages?: unknown; providerId?: unknown; temperature?: unknown } }>(
    "/api/studio/projects/:id/episodes/:episodeId/pipeline",
    async (request, reply) => {
      const episode = getEpisode(request.params.id, request.params.episodeId);
      if (!episode) return reply.code(404).send({ error: "分集不存在" });
      const seed = String(episode.content ?? "").trim();
      if (!seed) return reply.code(400).send({ error: "该集还没有正文，无法跑流水线" });

      const stageKeys = Array.isArray(request.body?.stages)
        ? (request.body.stages as unknown[]).map(item => String(item))
        : DEFAULT_CHAIN;
      if (stageKeys.length === 0) return reply.code(400).send({ error: "请至少选择一个阶段" });
      const unknown = stageKeys.find(key => !STAGES.some(stage => stage.key === key));
      if (unknown) return reply.code(400).send({ error: `未知阶段：${unknown}` });

      const providerId = typeof request.body?.providerId === "string" ? request.body.providerId : undefined;
      const temperature = typeof request.body?.temperature === "number" ? request.body.temperature : undefined;

      const outputs = listOutputs(episode.project_id, episode.id);
      const ranStages: { stage: string; label: string; skillId: string }[] = [];
      let input = seed;

      for (const key of stageKeys) {
        const stage = STAGES.find(item => item.key === key);
        if (!stage) continue;
        try {
          const result = await runSkillText({ repoRoot: options.repoRoot, dataDir: options.dataDir, db }, stage.defaultSkill, input, {
            providerId,
            temperature,
          });
          input = result.output;
          outputs[key] = result.output;
          db.prepare(
            "INSERT INTO studio_episode_outputs (project_id, episode_id, stage_key, content, updated_at) VALUES (?, ?, ?, ?, ?) " +
              "ON CONFLICT(project_id, episode_id, stage_key) DO UPDATE SET content = excluded.content, updated_at = excluded.updated_at",
          ).run(episode.project_id, episode.id, key, result.output, Date.now());
          ranStages.push({ stage: key, label: stage.label, skillId: result.skill.id });
        } catch (error) {
          const status = error instanceof SkillRunError ? error.status : 500;
          const message = error instanceof Error ? error.message : String(error);
          return reply.code(status).send({
            ok: false,
            failedStage: stage.key,
            failedLabel: stage.label,
            error: message,
            detail: error instanceof SkillRunError ? error.detail : undefined,
            outputs,
            ranStages,
          });
        }
      }

      db.prepare("UPDATE studio_projects SET updated_at = ? WHERE id = ?").run(Date.now(), episode.project_id);
      return { ok: true, outputs, ranStages };
    },
  );
}
