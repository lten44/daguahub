import { DatabaseSync } from "node:sqlite";
import { existsSync, linkSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, it } from "vitest";
import type { DirectorRun } from "@daguahub/core";
import { directorConfig } from "./directorSchema.js";
import { DirectorProjects } from "./drama/directorProjects.js";
import { attributeRun } from "./jobAttribution.js";

function fixture() {
  const base = path.resolve(os.tmpdir()), root = mkdtempSync(path.join(base, "dagua-project-delete-"));
  const roots = { generate: path.join(root, "output"), upload: path.join(root, "assets"), library: path.join(root, "library"), trash: path.join(root, "trash") };
  Object.values(roots).forEach(dir => mkdirSync(dir));
  const db = new DatabaseSync(":memory:");
  db.exec(`CREATE TABLE storyboard_projects(id TEXT PRIMARY KEY,title TEXT,version INTEGER,document_json TEXT,updated_at INTEGER);
    CREATE TABLE director_runs(id TEXT PRIMARY KEY,project_id TEXT,state TEXT,updated_at INTEGER);
    CREATE TABLE director_media(id TEXT PRIMARY KEY,run_id TEXT,state TEXT,created_at INTEGER);
    CREATE TABLE canvas_state(id TEXT,name TEXT,nodes_json TEXT);`);
  db.prepare("INSERT INTO storyboard_projects VALUES(?,?,?,?,?)").run("p", "测试项目", 1, '{"shots":[]}', 100);
  const output = { filename: "result.png", subfolder: "", type: "output", url: "/api/preview?filename=result.png&type=output" };
  const run: DirectorRun = { id: "r", projectId: "p", projectVersion: 1, title: "测试项目", createdAt: 1, updatedAt: 2, status: "ready", config: directorConfig.parse({}), shots: [], reviewed: [], steps: [{ id: "step", kind: "image", shot: 1, status: "succeeded", output }] };
  const save = () => db.prepare("INSERT OR REPLACE INTO director_runs VALUES(?,?,?,?)").run("r", "p", JSON.stringify(run), 2);
  save(); writeFileSync(path.join(roots.generate, "result.png"), "generated-by-project");
  writeFileSync(path.join(roots.upload, "user-photo.png"), "keep-user-input");
  linkSync(path.join(roots.generate, "result.png"), path.join(roots.library, "mirror.png"));
  let busy = false;
  const manager = new DirectorProjects(db, { roots, runs: () => db.prepare("SELECT state FROM director_runs").all().map(row => JSON.parse(String(row.state)) as DirectorRun),
    media: () => [], jobs: () => [], busy: () => busy, originals: async () => ({ outputs: [], unavailable: 0 }) });
  const close = () => { db.close(); if (!root.startsWith(path.join(base, "dagua-project-delete-"))) throw new Error("Unsafe test cleanup"); rmSync(root, { recursive: true }); };
  return { db, roots, manager, run, save, close, setBusy: (value: boolean) => { busy = value; } };
}
it("moves only owned results and library hard links, restores exact files and database rows", async () => {
  const f = fixture();
  try {
    const before = await f.manager.preview("p"); expect(before).toMatchObject({ files: 1, blocked: false });
    const deleted = await f.manager.remove("p", before.token);
    expect(f.db.prepare("SELECT * FROM storyboard_projects").all()).toHaveLength(0);
    expect(f.db.prepare("SELECT * FROM director_runs").all()).toHaveLength(0);
    expect(existsSync(path.join(f.roots.generate, "result.png"))).toBe(false);
    expect(existsSync(path.join(f.roots.library, "mirror.png"))).toBe(false);
    expect(readFileSync(path.join(f.roots.upload, "user-photo.png"), "utf8")).toBe("keep-user-input");
    expect(f.manager.trash()).toHaveLength(1);
    f.manager.restore(deleted.archiveId);
    expect(readFileSync(path.join(f.roots.generate, "result.png"), "utf8")).toBe("generated-by-project");
    expect(readFileSync(path.join(f.roots.library, "mirror.png"), "utf8")).toBe("generated-by-project");
    expect(f.db.prepare("SELECT * FROM director_runs").all()).toHaveLength(1);
    expect(f.manager.trash()).toHaveLength(0);
  } finally { f.close(); }
});
it("keeps assets referenced by another canvas and invalidates stale previews", async () => {
  const f = fixture();
  try {
    const old = await f.manager.preview("p");
    f.db.prepare("INSERT INTO canvas_state VALUES(?,?,?)").run("c", "保留画布", JSON.stringify([{ imageUrl: f.run.steps[0].output?.url }]));
    await expect(f.manager.remove("p", old.token)).rejects.toThrow("已变化");
    const next = await f.manager.preview("p"); expect(next.files).toBe(0); expect(next.shared).toHaveLength(1);
    await f.manager.remove("p", next.token);
    expect(existsSync(path.join(f.roots.generate, "result.png"))).toBe(true);
    expect(existsSync(path.join(f.roots.library, "mirror.png"))).toBe(true);
  } finally { f.close(); }
});
it("blocks active workers and unresolved submissions without touching files", async () => {
  const f = fixture();
  try {
    f.setBusy(true); const preview = await f.manager.preview("p"); expect(preview.blocked).toBe(true);
    await expect(f.manager.remove("p", preview.token)).rejects.toThrow("仍有");
    f.setBusy(false); f.run.status = "paused"; f.run.steps[0].status = "submitting"; f.save();
    expect((await f.manager.preview("p")).blocked).toBe(true);
    expect(existsSync(path.join(f.roots.generate, "result.png"))).toBe(true);
  } finally { f.close(); }
});
it("rolls files and database back together on a database failure", async () => {
  const f = fixture();
  try {
    const preview = await f.manager.preview("p");
    f.db.exec("CREATE TRIGGER stop_delete BEFORE DELETE ON storyboard_projects BEGIN SELECT RAISE(ABORT, 'disk failure'); END");
    await expect(f.manager.remove("p", preview.token)).rejects.toThrow("disk failure");
    expect(f.db.prepare("SELECT * FROM director_runs").all()).toHaveLength(1);
    expect(existsSync(path.join(f.roots.generate, "result.png"))).toBe(true);
    expect(existsSync(path.join(f.roots.library, "mirror.png"))).toBe(true);
    expect(f.manager.trash()).toHaveLength(0);
  } finally { f.close(); }
});
it("deletes results whose job log was pruned, using the durable attribution table", async () => {
  const f = fixture();
  try {
    // 任务日志只保留最近 200 条已完成记录；这里模拟该项目已被裁剪，只剩固化归属。
    f.db.prepare("DELETE FROM director_runs").run();
    attributeRun(f.db, "p", [{ jobId: "pruned-job", output: f.run.steps[0].output! }]);
    const preview = await f.manager.preview("p");
    expect(preview.files).toBe(1);
    await f.manager.remove("p", preview.token);
    expect(existsSync(path.join(f.roots.generate, "result.png"))).toBe(false);
    expect(f.db.prepare("SELECT * FROM job_attribution").all()).toHaveLength(0);
  } finally { f.close(); }
});
it("deletes project-owned uploads that only the project document references", async () => {
  const f = fixture();
  try {
    writeFileSync(path.join(f.roots.upload, "role-lin.png"), "character-photo");
    f.db.prepare("UPDATE storyboard_projects SET document_json=? WHERE id=?")
      .run(JSON.stringify({ shots: [], characters: [{ name: "林夏", imageUrl: "/api/assets/role-lin.png" }] }), "p");
    const preview = await f.manager.preview("p");
    expect(preview.files).toBe(2);
    await f.manager.remove("p", preview.token);
    expect(existsSync(path.join(f.roots.upload, "role-lin.png"))).toBe(false);
  } finally { f.close(); }
});
it("rejects traversal in persisted outputs and refuses restore over another file", async () => {
  const f = fixture();
  try {
    const preview = await f.manager.preview("p"), deleted = await f.manager.remove("p", preview.token);
    writeFileSync(path.join(f.roots.generate, "result.png"), "user-replacement");
    expect(() => f.manager.restore(deleted.archiveId)).toThrow("未覆盖");
    expect(readFileSync(path.join(f.roots.generate, "result.png"), "utf8")).toBe("user-replacement");
  } finally { f.close(); }
  const second = fixture();
  try { second.run.steps[0].output!.subfolder = "../../"; second.save(); await expect(second.manager.preview("p")).rejects.toThrow("越界"); }
  finally { second.close(); }
});
