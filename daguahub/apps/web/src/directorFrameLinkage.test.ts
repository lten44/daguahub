import { describe, expect, it, vi } from "vitest";
import type { Storyboard, VisionShotResult } from "./api";
import { prepareFrameLinkage } from "./directorFrameLinkage";

const fixture = (): Storyboard => ({ id: "source", shots: [1, 2, 3].map(index => ({ index, start: index - 1, end: index,
  duration: 1, action: "old", summary: "old summary", frameUrl: `/api/storyboard/source/${index}.jpg`,
  dialogue: "角色：出发吧。", characters: ["hero"], sceneId: "office", refs: ["old-ref"], useSceneReference: true })) });
const services = () => ({
  analyze: vi.fn(async (shots: Storyboard["shots"]) => ({ shots: shots.map(shot => ({ index: shot.index,
    description: `outside-${shot.index}`, image_prompt: "visual", video_prompt: "motion" })) as VisionShotResult[] })),
  sync: vi.fn(async (board: Storyboard): Promise<Storyboard> => ({ ...board, shots: board.shots.map(shot => ({ ...shot,
    promptImage: `synced-${shot.action}`, promptVideo: `video-${shot.action}`, promptNeedsSync: false })) })),
  importFrame: vi.fn(async (_url: string, index: number) => ({ url: `/api/assets/frame-${index}.jpg` })),
});

describe("original-frame linkage preview", () => {
  it("grounds every requested shot before synchronization, preserving dialogue and assignments", async () => {
    const board = fixture(), original = structuredClone(board), api = services();
    const next = await prepareFrameLinkage(board, [1, 3], api);
    expect(api.sync.mock.calls[0][0].shots[0]).toMatchObject({ action: "outside-1", summary: "outside-1", staging: "outside-1" });
    for (const index of [1, 3]) expect(next.shots[index - 1]).toMatchObject({ action: `outside-${index}`,
      promptImage: `synced-outside-${index}`, refs: [`/api/assets/frame-${index}.jpg`], useSceneReference: false,
      dialogue: original.shots[index - 1].dialogue, characters: ["hero"], sceneId: "office", promptNeedsSync: false });
    expect(next.shots[1]).toBe(board.shots[1]);
    expect(board).toEqual(original);
  });
  it("rejects missing frames before any external analysis", async () => {
    const board = fixture(), api = services(); board.shots[1].frameUrl = undefined;
    await expect(prepareFrameLinkage(board, [1, 2], api)).rejects.toThrow("缺少原片帧");
    expect(api.analyze).not.toHaveBeenCalled();
  });
  it("links a full thirteen-shot selection rather than only the active shot", async () => {
    const source = fixture().shots[0], board = { id: "full", shots: Array.from({ length: 13 }, (_, i) => ({ ...source, index: i + 1,
      frameUrl: `/api/storyboard/full/${i + 1}.jpg` })) }, api = services();
    const next = await prepareFrameLinkage(board, board.shots.map(shot => shot.index), api);
    expect(api.analyze.mock.calls[0][0]).toHaveLength(13);
    expect(api.importFrame).toHaveBeenCalledTimes(13);
    expect(next.shots.every(shot => shot.refs?.[0] === `/api/assets/frame-${shot.index}.jpg` && !shot.promptNeedsSync)).toBe(true);
  });
  it("rejects incomplete synchronization before importing frames", async () => {
    const api = services(); api.sync.mockResolvedValue(fixture());
    await expect(prepareFrameLinkage(fixture(), [1, 3], api)).rejects.toThrow("联动整理未完成");
    expect(api.importFrame).not.toHaveBeenCalled();
  });
  it("rejects duplicate or incomplete analysis before synchronization or frame imports", async () => {
    const api = services(); api.analyze.mockResolvedValue({ shots: [{ index: 1, description: "x" }, { index: 1, description: "x" }] });
    await expect(prepareFrameLinkage(fixture(), [1, 3], api)).rejects.toThrow("缺少镜头或提示");
    expect(api.sync).not.toHaveBeenCalled(); expect(api.importFrame).not.toHaveBeenCalled();
  });
  it("does not produce a partial preview when the final frame import fails", async () => {
    const board = fixture(), original = structuredClone(board), api = services();
    api.importFrame.mockResolvedValueOnce({ url: "/api/assets/frame-1.jpg" }).mockRejectedValueOnce(new Error("frame unavailable"));
    await expect(prepareFrameLinkage(board, [1, 3], api)).rejects.toThrow("frame unavailable");
    expect(board).toEqual(original);
  });
});
