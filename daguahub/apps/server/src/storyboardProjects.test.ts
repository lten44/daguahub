import Fastify from "fastify";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { registerStoryboardProjects } from "./drama/storyboardProjects.js";

const storyboard = { id: "reference", title: "Test", shots: [{ index: 1, start: 0, end: 1.416, duration: 1.416,
  action: "original", dialogue: "confirmed words", negativePrompt: "captions" }] };

describe("SQLite storyboard projects", () => {
  it("fills partial director defaults and rejects malformed persisted configuration", async () => {
    const db = new DatabaseSync(":memory:"); const app = Fastify(); registerStoryboardProjects(app, db);
    try {
      const valid = await app.inject({ method: "POST", url: "/api/storyboard/projects", payload: { ...storyboard, director: {} } });
      expect(valid.statusCode).toBe(201); expect(valid.json().storyboard.director.cast).toEqual([]);
      expect((await app.inject({ method: "POST", url: "/api/storyboard/projects", payload: { ...storyboard, director: { cast: "invalid" } } })).statusCode).toBe(400);
    } finally { await app.close(); db.close(); }
  });
  it("persists edits across database reopen, retaining source and extra shot fields", async () => {
    const root = path.resolve(os.tmpdir());
    const dir = mkdtempSync(path.join(root, "daguahub-storyboard-test-"));
    const file = path.join(dir, "test.db");
    let db = new DatabaseSync(file);
    let app = Fastify();
    registerStoryboardProjects(app, db);
    try {
      const created = await app.inject({ method: "POST", url: "/api/storyboard/projects", payload: storyboard });
      expect(created.statusCode).toBe(201);
      const project = created.json<{ id: string; version: number }>();
      const edited = { ...storyboard, shots: [{ ...storyboard.shots[0], dialogue: "saved words" }] };
      expect((await app.inject({ method: "PUT", url: `/api/storyboard/projects/${project.id}`,
        payload: { version: 1, storyboard: edited } })).statusCode).toBe(200);
      await app.close(); db.close();
      db = new DatabaseSync(file); app = Fastify();
      registerStoryboardProjects(app, db);
      const reopened = (await app.inject({ url: `/api/storyboard/projects/${project.id}` })).json();
      expect(reopened.version).toBe(2);
      expect(reopened.storyboard).toEqual(edited);
      expect(reopened.deliveryPolicy).toMatchObject({ nativeVideoAudio: "mute", soundEffects: "separate", dialogue: "separate", subtitles: false });
    } finally {
      await app.close(); db.close();
      const resolved = path.resolve(dir);
      if (!resolved.startsWith(path.join(root, "daguahub-storyboard-test-"))) throw new Error("Unsafe test cleanup path");
      rmSync(resolved, { recursive: true });
    }
  });
  it("rejects stale saves without overwriting a newer version", async () => {
    const db = new DatabaseSync(":memory:"); const app = Fastify();
    registerStoryboardProjects(app, db);
    try {
      const { id } = (await app.inject({ method: "POST", url: "/api/storyboard/projects", payload: storyboard })).json<{ id: string }>();
      const url = `/api/storyboard/projects/${id}`;
      expect((await app.inject({ method: "PUT", url, payload: { version: 1, storyboard: { ...storyboard, title: "winner" } } })).statusCode).toBe(200);
      expect((await app.inject({ method: "PUT", url, payload: { version: 1, storyboard: { ...storyboard, title: "stale" } } })).statusCode).toBe(409);
      expect((await app.inject({ url })).json().title).toBe("winner");
    } finally { await app.close(); db.close(); }
  });
  it("rejects duplicate shot identifiers and invalid timing", async () => {
    const db = new DatabaseSync(":memory:"); const app = Fastify();
    registerStoryboardProjects(app, db);
    try {
      for (const shots of [[storyboard.shots[0], storyboard.shots[0]], [{ ...storyboard.shots[0], end: 0 }]]) {
        expect((await app.inject({ method: "POST", url: "/api/storyboard/projects", payload: { ...storyboard, shots } })).statusCode).toBe(400);
      }
      expect((await app.inject({ url: "/api/storyboard/projects" })).json().projects).toEqual([]);
    } finally { await app.close(); db.close(); }
  });
});
