import type { DatabaseSync } from "node:sqlite";
import type { JobOutput } from "@daguahub/core";

/**
 * 任务日志（jobs-state.json）按保留策略只留最近 200 条已完成记录。生成文件的归属不能依赖它：
 * 否则早先项目的产物在这些记录被裁掉后，就成了“删项目也删不掉”的孤儿素材。
 * 这张表在每次保存制作版本时固化 job → 产物的归属，直到项目被删除。
 */
export function ensureJobAttribution(db: DatabaseSync): void {
  db.exec("CREATE TABLE IF NOT EXISTS job_attribution (job_id TEXT PRIMARY KEY, project_id TEXT NOT NULL, outputs_json TEXT NOT NULL, updated_at INTEGER NOT NULL)");
  db.exec("CREATE INDEX IF NOT EXISTS job_attribution_project ON job_attribution(project_id)");
}
export function attributeRun(db: DatabaseSync, projectId: string, steps: { jobId?: string; output?: JobOutput }[], at = Date.now()): void {
  const upsert = db.prepare("INSERT INTO job_attribution (job_id, project_id, outputs_json, updated_at) VALUES (?, ?, ?, ?)" +
    " ON CONFLICT(job_id) DO UPDATE SET project_id=excluded.project_id, outputs_json=excluded.outputs_json, updated_at=excluded.updated_at");
  const jobs = new Map<string, JobOutput[]>();
  for (const step of steps) {
    if (!step.jobId || !step.output) continue;
    const list = jobs.get(step.jobId) ?? []; list.push(step.output); jobs.set(step.jobId, list);
  }
  for (const [jobId, outputs] of jobs) upsert.run(jobId, projectId, JSON.stringify(outputs), at);
}
