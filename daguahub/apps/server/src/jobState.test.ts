import { mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync, fsyncSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { JobStateStore, JOB_STATE_WARNING, type JobRecord } from "./jobState.js";
import { resolveH3VideoTiming } from "@daguahub/core";

vi.mock("node:fs", async importOriginal => {
  const fs = await importOriginal<typeof import("node:fs")>();
  return { ...fs, renameSync: vi.fn(fs.renameSync), fsyncSync: vi.fn(fs.fsyncSync),
    readFileSync: vi.fn(fs.readFileSync) };
});

const temporaryRoots: string[] = [];
function stateFile(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "daguahub-job-state-test-"));
  temporaryRoots.push(dir);
  return path.join(dir, "jobs-state.json");
}
function job(id: string, active = false): JobRecord {
  return { id, promptId: `comfy-${id}`, status: active ? "running" : "succeeded",
    outputs: active ? [] : [{ filename: "test.mp4", subfolder: "test", type: "output", url: "/test.mp4", kind: "video", duration: 2.5 }],
    startedAt: 100, ...(active ? {} : { finishedAt: 200 }),
    mode: "i2v", request: { prompt: "test prompt", productionMode: "storyboard", duration: 2.5, generateAudio: false },
    refreshing: true };
}

beforeEach(async () => {
  const actual = await vi.importActual<typeof import("node:fs")>("node:fs");
  vi.mocked(renameSync).mockReset().mockImplementation(actual.renameSync);
  vi.mocked(fsyncSync).mockReset().mockImplementation(actual.fsyncSync);
  vi.mocked(readFileSync).mockReset().mockImplementation(actual.readFileSync);
});

afterEach(() => {
  for (const dir of temporaryRoots.splice(0)) {
    const resolved = path.resolve(dir);
    if (!resolved.startsWith(path.join(path.resolve(os.tmpdir()), "daguahub-job-state-test-"))) {
      throw new Error("Unsafe test cleanup path");
    }
    rmSync(resolved, { recursive: true });
  }
});

describe("job-state durability", () => {
  it("persists validated video timing plans and measured results, retaining legacy jobs", () => {
    const file = stateFile();
    const videoJob = { ...job("video"), videoTiming: resolveH3VideoTiming(2.37, 30),
      outputs: [{ ...job("video").outputs[0], fps: 30, frameCount: 71, duration: 71 / 30 }] };
    const store = new JobStateStore(file);
    store.save([videoJob, job("legacy")]);
    expect(store.load()).toEqual([{ ...videoJob, refreshing: false }, { ...job("legacy"), refreshing: false }]);
    const before = readFileSync(file, "utf8");
    expect(() => store.save([{ ...videoJob, videoTiming: { ...videoJob.videoTiming, outputFrames: 999 } }])).toThrow();
    expect(readFileSync(file, "utf8")).toBe(before);
  });

  it("treats only a missing state file as a fresh installation", () => {
    expect(new JobStateStore(stateFile()).load()).toEqual([]);
    const file = stateFile();
    writeFileSync(file, "[{broken", "utf8");
    expect(() => new JobStateStore(file).load()).toThrow("不能将其当作空历史覆盖");
    expect(readFileSync(file, "utf8")).toBe("[{broken");
  });

  it("rejects malformed entries and duplicate IDs as a whole without altering the file", () => {
    const file = stateFile();
    for (const invalid of [{ jobs: [] }, [job("a"), { id: "broken" }], [job("a"), job("a")],
      [{ ...job("a"), status: "running" }], [{ ...job("a"), request: {} }]]) {
      const text = JSON.stringify(invalid);
      writeFileSync(file, text, "utf8");
      expect(() => new JobStateStore(file).load()).toThrow("格式无效");
      expect(readFileSync(file, "utf8")).toBe(text);
    }
  });

  it("does not hide unreadable storage as empty history", () => {
    const file = stateFile();
    vi.mocked(readFileSync).mockImplementationOnce(() => {
      throw Object.assign(new Error("test storage denied"), { code: "EACCES" });
    });
    expect(() => new JobStateStore(file).load()).toThrow("已停止启动以保护原记录");
  });

  it("flushes and replaces the file, then reloads outputs, requests and in-flight records", () => {
    const file = stateFile();
    const store = new JobStateStore(file);
    store.save([job("old")]);
    store.save([job("active", true), job("new")]);
    expect(fsyncSync).toHaveBeenCalled();
    expect(new JobStateStore(file).load()).toEqual([
      { ...job("active", true), refreshing: false }, { ...job("new"), refreshing: false },
    ]);
    expect(readdirSync(path.dirname(file))).toEqual(["jobs-state.json"]);
    expect(store.warning).toBeUndefined();
  });

  it.each(["flush", "rename"] as const)("preserves original bytes on %s failure and recovers on retry", failure => {
    const file = stateFile();
    const store = new JobStateStore(file);
    store.save([job("old")]);
    const before = readFileSync(file, "utf8");
    const fail = () => { throw Object.assign(new Error("test disk failure"), { code: "EIO" }); };
    if (failure === "flush") vi.mocked(fsyncSync).mockImplementationOnce(fail);
    else vi.mocked(renameSync).mockImplementationOnce(fail);
    expect(() => store.save([job("new")])).toThrow("test disk failure");
    expect(store.warning).toBe(JOB_STATE_WARNING);
    expect(readFileSync(file, "utf8")).toBe(before);
    expect(readdirSync(path.dirname(file))).toEqual(["jobs-state.json"]);
    store.save([job("new")]);
    expect(new JobStateStore(file).load()[0].id).toBe("new");
    expect(store.warning).toBeUndefined();
  });

  it("rejects invalid live state without replacing the last valid snapshot", () => {
    const file = stateFile();
    const store = new JobStateStore(file);
    store.save([job("old")]);
    const before = readFileSync(file, "utf8");
    expect(() => store.save([{ ...job("invalid"), promptId: "" }])).toThrow();
    expect(readFileSync(file, "utf8")).toBe(before);
    expect(store.warning).toBe(JOB_STATE_WARNING);
  });

  it("retains all in-flight tasks even with more than 200 completed tasks", () => {
    const file = stateFile();
    const active = Array.from({ length: 205 }, (_, i) => ({ ...job(`active-${i}`, true), startedAt: i }));
    const completed = Array.from({ length: 220 }, (_, i) => ({ ...job(`done-${i}`), startedAt: 1000 + i }));
    new JobStateStore(file).save([...active, ...completed]);
    const recovered = new JobStateStore(file).load();
    expect(recovered.filter(item => item.finishedAt === undefined)).toHaveLength(205);
    expect(recovered.filter(item => item.finishedAt !== undefined)).toHaveLength(200);
    expect(recovered.some(item => item.id === "done-19")).toBe(false);
    expect(recovered.some(item => item.id === "done-219")).toBe(true);
  });
});
