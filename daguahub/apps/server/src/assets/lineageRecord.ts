import type { DatabaseSync } from "node:sqlite";
import fsp from "node:fs/promises";
import path from "node:path";
import type { GenerateImageRequest, JobOutput, LineageNodeKind } from "@daguahub/core";

/**
 * 溯源记录器（规划 3.9 的数据层写入端）。
 *
 * 之前只有读写接口，生成链路一条记录都没写，抽屉点开是空的。
 * 这里把「生成完 → 记一条 job 节点 + 每个产物一条节点」收成一个纯函数，
 * 由任务完成、资产槽位登记、剪辑出片三处共用，避免三套写法。
 */

export interface LineageInput {
  key: string;
  kind: LineageNodeKind;
  label?: string;
  params?: Record<string, unknown>;
  parents?: string[];
  projectId?: string;
}

const MAX_PARENTS = 32;
const MAX_LABEL = 200;

export function ensureLineageTable(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS asset_lineage (
      asset_key TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      label TEXT NOT NULL DEFAULT '',
      params_json TEXT NOT NULL DEFAULT '{}',
      parent_keys_json TEXT NOT NULL DEFAULT '[]',
      project_id TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_asset_lineage_project ON asset_lineage(project_id, created_at DESC);
  `);
}

/** 幂等写入：同一个 key 再写就覆盖，不堆重复行。 */
export function recordLineage(db: DatabaseSync, input: LineageInput): void {
  ensureLineageTable(db);
  const parents = (input.parents ?? []).filter(Boolean).slice(0, MAX_PARENTS);
  db.prepare(
    `INSERT INTO asset_lineage (asset_key, kind, label, params_json, parent_keys_json, project_id, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(asset_key) DO UPDATE SET kind = excluded.kind, label = excluded.label,
       params_json = excluded.params_json, parent_keys_json = excluded.parent_keys_json,
       project_id = excluded.project_id`,
  ).run(
    input.key,
    input.kind,
    (input.label ?? "").slice(0, MAX_LABEL),
    JSON.stringify(input.params ?? {}),
    JSON.stringify(parents),
    (input.projectId ?? "").slice(0, 120),
    Date.now(),
  );
}

export function jobLineageKey(jobId: string): string {
  return `job:${jobId}`;
}

export function urlLineageKey(url: string): string {
  return `url:${url}`;
}

export function slotLineageKey(cardId: string, slotKey: string): string {
  return `asset:${cardId}:${slotKey}`;
}

/** 从 `/api/library/file?source=generate&path=...` 里取出文件相对路径。 */
export function relativePathFromUrl(url: string): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url, "http://localhost");
    if (parsed.pathname !== "/api/library/file") return null;
    const relative = parsed.searchParams.get("path");
    return relative ? relative.replace(/^\/+/, "") : null;
  } catch {
    return null;
  }
}

export interface JobLineageJob {
  id: string;
  request: GenerateImageRequest;
  outputs: JobOutput[];
  projectId?: string;
}

function requestSummary(request: GenerateImageRequest): Record<string, unknown> {
  const source = request as unknown as Record<string, unknown>;
  const fields = ["mode", "modelId", "seed", "width", "height", "duration", "fps", "steps", "aspect", "resolution"];
  const summary: Record<string, unknown> = {};
  for (const field of fields) {
    const value = source[field];
    if (value !== undefined && value !== null) summary[field] = value;
  }
  summary.prompt = request.prompt;
  const refs = [
    ...((source.referenceImageUrls as string[] | undefined) ?? []),
    ...((source.referenceVideos as string[] | undefined) ?? []),
    ...((source.referenceAudios as string[] | undefined) ?? []),
  ].filter(Boolean);
  if (refs.length > 0) summary.references = refs.slice(0, MAX_PARENTS);
  return summary;
}

/**
 * 任务完成后记一条 `job:<id>`，并给每个产物记 `url:<url>`（父指向 job）。
 * 返回写入的 key 列表，供调用方写文件边车。
 */
export function recordJobLineage(db: DatabaseSync, job: JobLineageJob): string[] {
  const params = requestSummary(job.request);
  const refs = (params.references as string[] | undefined) ?? [];
  const prompt = (job.request.prompt ?? "").replace(/\s+/g, " ").trim();
  const mode = String((job.request as unknown as { mode?: string }).mode ?? "job");
  const jobKey = jobLineageKey(job.id);
  recordLineage(db, {
    key: jobKey,
    kind: "job",
    label: `${mode} · ${prompt.slice(0, 60) || "无提示词"}`,
    params,
    parents: refs.map(urlLineageKey),
    projectId: job.projectId,
  });

  const written: string[] = [];
  for (const output of job.outputs) {
    if (!output.url) continue;
    const key = urlLineageKey(output.url);
    recordLineage(db, {
      key,
      kind: output.kind === "video" ? "export" : "clip",
      label: output.filename || key,
      params: {
        kind: output.kind ?? "unknown",
        width: output.width,
        height: output.height,
        duration: output.duration,
        fps: output.fps,
        frameCount: output.frameCount,
      },
      parents: [jobKey],
      projectId: job.projectId,
    });
    written.push(key);
  }
  return written;
}

export interface SidecarPayload {
  jobId?: string;
  prompt?: string;
  modelId?: string;
  mode?: string;
  seed?: number;
  refs?: string[];
  at?: number;
  status?: string;
  note?: string;
}

/**
 * 产物边车：与文件同目录的 `<文件名>.meta.json`。
 * 文件被拖回工作台或被别的工具读走时，仍能读出「它是怎么来的」。
 */
export async function writeSidecar(filePath: string, payload: SidecarPayload): Promise<void> {
  const sidecar = `${filePath}.meta.json`;
  const body = { schema: "daguahub.lineage/1", file: path.basename(filePath), ...payload };
  await fsp.writeFile(sidecar, `${JSON.stringify(body, null, 2)}\n`, "utf8");
}

export async function readSidecar(filePath: string): Promise<SidecarPayload | null> {
  try {
    const raw = await fsp.readFile(`${filePath}.meta.json`, "utf8");
    const parsed = JSON.parse(raw) as SidecarPayload;
    return parsed;
  } catch {
    return null;
  }
}
