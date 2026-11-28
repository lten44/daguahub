import { describe, it, expect } from "vitest";
import Fastify from "fastify";
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { registerEditor } from "./index.js";

function make() {
  const db = new DatabaseSync(":memory:");
  const app = Fastify();
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dgua-editor-"));
  const dirs = {
    dataDir: root,
    generatedDir: path.join(root, "generated"),
    assetsDir: path.join(root, "assets"),
    catalogDir: path.join(root, "catalog"),
  };
  for (const dir of [dirs.generatedDir, dirs.assetsDir, dirs.catalogDir]) fs.mkdirSync(dir, { recursive: true });
  registerEditor(app, db, dirs);
  return { app, db, dirs };
}

async function createProject(app: ReturnType<typeof make>["app"], name = "测试工程") {
  const res = await app.inject({ method: "POST", url: "/api/editor/projects", payload: { name } });
  return (res.json() as { project: any }).project;
}

describe("剪辑台 editor projects", () => {
  it("新建工程默认两条轨、fps=24、revision=1", async () => {
    const { app } = make();
    const project = await createProject(app, "第一集");
    expect(project.doc.fps).toBe(24);
    expect(project.doc.tracks.map((t: any) => t.kind)).toEqual(["video", "audio"]);
    expect(project.revision).toBe(1);
  });

  it("保存文档后 revision+1，时长按帧计算", async () => {
    const { app } = make();
    const project = await createProject(app);
    const doc = {
      ...project.doc,
      tracks: [
        { id: "v1", kind: "video", clips: [{ id: "c1", source: { kind: "import", url: "/api/assets/a.mp4" }, in: 0, frames: 48, start: 0 }] },
        { id: "a1", kind: "audio", clips: [] },
      ],
    };
    const res = await app.inject({ method: "PUT", url: `/api/editor/projects/${project.id}`, payload: { doc, revision: 1 } });
    expect(res.statusCode).toBe(200);
    const saved = (res.json() as { project: any }).project;
    expect(saved.revision).toBe(2);
    const list = await app.inject({ method: "GET", url: "/api/editor/projects" });
    const summary = (list.json() as { projects: any[] }).projects[0];
    expect(summary.durationFrames).toBe(48);
    expect(summary.clipCount).toBe(1);
  });

  it("revision 不匹配返回 409", async () => {
    const { app } = make();
    const project = await createProject(app);
    const res = await app.inject({ method: "PUT", url: `/api/editor/projects/${project.id}`, payload: { doc: project.doc, revision: 99 } });
    expect(res.statusCode).toBe(409);
  });

  it("复制工程生成独立 id 且名称带副本后缀", async () => {
    const { app } = make();
    const project = await createProject(app, "雨夜");
    const res = await app.inject({ method: "POST", url: `/api/editor/projects/${project.id}/duplicate` });
    const copy = (res.json() as { project: any }).project;
    expect(copy.id).not.toBe(project.id);
    expect(copy.name).toContain("副本");
  });

  it("删除后查询 404", async () => {
    const { app } = make();
    const project = await createProject(app);
    await app.inject({ method: "DELETE", url: `/api/editor/projects/${project.id}` });
    const res = await app.inject({ method: "GET", url: `/api/editor/projects/${project.id}` });
    expect(res.statusCode).toBe(404);
  });

  it("能力面板返回 fps=24 与显存分档", async () => {
    const { app } = make();
    const res = await app.inject({ method: "GET", url: "/api/editor/capabilities" });
    const caps = res.json() as any;
    expect(caps.fps).toBe(24);
    expect(caps.maxTracks).toBe(7);
    expect(typeof caps.tier).toBe("string");
  });

  it("渲染缺 projectId 返回 400，工程不存在返回 404", async () => {
    const { app } = make();
    expect((await app.inject({ method: "POST", url: "/api/editor/render", payload: {} })).statusCode).toBe(400);
    expect((await app.inject({ method: "POST", url: "/api/editor/render", payload: { projectId: "nope" } })).statusCode).toBe(404);
  });

  it("空视频轨渲染立即标记失败并给出原因", async () => {
    const { app } = make();
    const project = await createProject(app);
    const res = await app.inject({ method: "POST", url: "/api/editor/render", payload: { projectId: project.id } });
    const job = (res.json() as { job: any }).job;
    expect(job.id).toBeTruthy();
    await new Promise(resolve => setTimeout(resolve, 60));
    const status = await app.inject({ method: "GET", url: `/api/editor/render/${job.id}` });
    const latest = (status.json() as { job: any }).job;
    expect(latest.status).toBe("failed");
    expect(String(latest.error)).toContain("视频轨");
  });

  it("波形缺 file 参数返回 400", async () => {
    const { app } = make();
    const res = await app.inject({ method: "GET", url: "/api/editor/waveform" });
    expect(res.statusCode).toBe(400);
  });
});
