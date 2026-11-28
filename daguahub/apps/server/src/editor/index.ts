import type { FastifyInstance } from "fastify";
import type { DatabaseSync } from "node:sqlite";
import { registerEditorProjects } from "./projects.js";
import { registerEditorMedia } from "./media.js";
import { registerEditorRender } from "./render.js";
import { registerEditorBridge } from "./bridge.js";

/**
 * 剪辑台域（/api/editor/*）。共 11 条路由：
 *   工程：GET/POST /projects、GET/PUT/DELETE /projects/:id、POST /projects/:id/duplicate
 *   媒体：GET /capabilities、GET /beats、GET /waveform
 *   渲染：POST /render、GET /render/:jobId
 * 不碰任何既有 URL，也不新增数据根（工程落 data 下 sqlite，产物落 library/generated）。
 */
export interface EditorOptions {
  dataDir: string;
  generatedDir: string;
  assetsDir: string;
  catalogDir: string;
}

export function registerEditor(app: FastifyInstance, db: DatabaseSync, options: EditorOptions): void {
  const media = { generatedDir: options.generatedDir, assetsDir: options.assetsDir, catalogDir: options.catalogDir };
  registerEditorProjects(app, db);
  registerEditorMedia(app, media);
  registerEditorRender(app, db, media);
  registerEditorBridge(app, db);
}
