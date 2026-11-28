import { describe, expect, it, vi } from "vitest";
import type { Storyboard, StoryboardProject } from "./api";
import { StoryboardDraft } from "./storyboardDraft";

const board: Storyboard = { title: "original", shots: [{ index: 1, start: 0, end: 1, duration: 1 }] };
const project: StoryboardProject = { id: "p", title: "original", version: 1, updatedAt: 0, storyboard: board };
describe("persistent storyboard session", () => {
  it("saves newer edits after an in-flight save with the new version", async () => {
    let release: (value: StoryboardProject) => void = () => { throw new Error("not started"); };
    const writer = vi.fn().mockImplementationOnce(() => new Promise<StoryboardProject>(resolve => { release = resolve; }))
      .mockImplementationOnce(async (id: string, version: number, storyboard: Storyboard) => ({ ...project, id, version: version + 1, storyboard }));
    const session = new StoryboardDraft(writer);
    session.open(project);
    const edit = { ...board, title: "edit1" };
    session.edit(edit);
    const saved = session.save();
    const concurrent = session.save();
    const latest = { ...board, title: "edit2" };
    session.edit(latest);
    release({ ...project, version: 2, storyboard: edit });
    await saved;
    await concurrent;
    expect(writer).toHaveBeenCalledTimes(2);
    expect(writer.mock.calls[1]).toEqual(["p", 2, latest]);
    expect(session.dirty).toBe(false);
  });
  it("keeps the dirty draft on conflicts and blocks switching projects", async () => {
    const session = new StoryboardDraft(async () => { throw new Error("HTTP 409"); });
    session.open(project);
    session.edit({ ...board, title: "unsaved" });
    await expect(session.save()).rejects.toThrow("409");
    expect(session.dirty).toBe(true);
    expect(() => session.open({ ...project, id: "other" })).toThrow("请先保存");
  });
});
