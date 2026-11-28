import { expect, it } from "vitest";
import { patchDirectorDesign, directorRunRecovery } from "./directorGuide";
import type { DirectorRun } from "@daguahub/core";
import { directorImageRevision } from "@daguahub/core";
import { defaultDirector } from "./directorApi";
import { attachReferences, currentAudioCues, imagesOutdated, missingReferences, needsReferencePlan, imageRunForShot, usableReferenceRuns, filmShotOutdated, filmAffectedDownstream } from "./directorGuide";

const config = { ...defaultDirector, cast: [{ id: "cat", name: "猫", description: "blue collar", images: [] }], scenes: [{ id: "door", name: "门口", description: "wooden door", images: [] }] };
const board = { shots: [{ index: 1, start: 0, end: 2, duration: 2, characters: ["cat"], sceneId: "door" }] };
it("links design edits only to affected shots and ignores voice-only edits", () => {
  const source = { ...board, shots: [...board.shots, { ...board.shots[0], index: 2, characters: [], sceneId: "other" }] };
  const changed = patchDirectorDesign(source, config, { cast: [{ ...config.cast[0], description: "red collar" }] });
  expect(changed.shots[0].promptNeedsSync).toBe(true); expect(changed.shots[1]).toEqual(source.shots[1]);
  expect(patchDirectorDesign(source, config, { cast: [{ ...config.cast[0], voice: "Huihui" }] }).shots).toEqual(source.shots);
  expect(patchDirectorDesign(source, config, { scenes: [{ ...config.scenes[0], description: "glass door" }] }).shots[0].promptNeedsSync).toBe(true);
});
const run: DirectorRun = { id: "refs", projectId: "p", projectVersion: 1, title: "film", createdAt: 0, updatedAt: 0, status: "ready", purpose: "references", imagePromptRevision: directorImageRevision, config, shots: board.shots, reviewed: [],
  steps: [{ id: "1", kind: "image", shot: 0, status: "succeeded", reference: { kind: "cast", id: "cat", name: "猫", description: "blue collar" }, output: { filename: "cat.png", subfolder: "", type: "output", kind: "image", url: "/api/assets/cat.png" } }] };
it("offers recovery instead of misleading retry for an unsubmitted connection failure", () => {
  const blocked: DirectorRun = { ...run, status: "blocked", error: "Error: TypeError: fetch failed", steps: [{ id: "same-request", shot: 1, kind: "image", status: "pending" }] };
  expect(directorRunRecovery(blocked)).toMatchObject({ resumeLabel: "恢复任务", canRetry: false });
  expect(directorRunRecovery(blocked).error).toContain("此镜尚未提交");
  const uncertain: DirectorRun = { ...blocked, steps: [{ ...blocked.steps[0], status: "submitting" }] };
  expect(directorRunRecovery(uncertain).error).toContain("提交结果待核对");
  expect(directorRunRecovery(uncertain).canRetry).toBe(false);
  expect(directorRunRecovery({ ...blocked, steps: [{ ...blocked.steps[0], status: "waiting", jobId: "original" }] }).canRetry).toBe(true);
  expect(directorRunRecovery({ ...blocked, status: "paused" }).resumeLabel).toBe("继续原任务");
});
it("applies references to the matching design and refuses to overwrite a changed identity", () => {
  expect(missingReferences(config)).toBe(2); expect(needsReferencePlan(board, config)).toBe(false);
  const applied = attachReferences(board, config, run);
  expect(applied.director?.cast[0].images).toEqual(["/api/assets/cat.png"]); expect(missingReferences(applied.director ?? config)).toBe(1);
  expect(() => attachReferences(board, { ...config, cast: [{ ...config.cast[0], description: "red collar" }] }, run)).toThrow("设定已更改");
});
it("offers matching references across batches, replaces only explicit targets and rejects obsolete styles", () => {
  const bound = { ...config, cast: [{ ...config.cast[0], images: ["/api/assets/old.png"] }] };
  expect(attachReferences(board, bound, run).director?.cast[0].images).toEqual(["/api/assets/cat.png"]);
  expect(usableReferenceRuns({ ...config, cast: [{ ...config.cast[0], description: "changed" }] }, [run])).toEqual([]);
  expect(usableReferenceRuns(config, [run])[0].steps).toHaveLength(1);
  expect(() => attachReferences(board, { ...config, style: "anime" }, run)).toThrow("画风已修改");
});
it("finds the latest take per shot instead of hiding older unaffected shots", () => {
  const first = { ...run, purpose: "images" as const, createdAt: 1, shots: [...board.shots, { ...board.shots[0], index: 2 }] };
  const revised = { ...first, id: "revised", createdAt: 2, shots: [board.shots[0]] };
  expect(imageRunForShot([first, revised], 1)?.id).toBe("revised"); expect(imageRunForShot([revised, first], 2)?.id).toBe(first.id);
});
it("fills only missing references without replacing an uploaded identity", () => {
  const bound = { ...config, cast: [{ ...config.cast[0], images: ["/api/assets/custom.png"] }] };
  const sceneRun = { ...run, id: "scene", steps: [{ ...run.steps[0], reference: { kind: "scene" as const, id: "door", name: "门口", description: "wooden door" } }] };
  const choices = usableReferenceRuns(bound, [run, sceneRun], true);
  expect(choices).toHaveLength(1); expect(choices[0].id).toBe("scene");
  expect(attachReferences(board, bound, choices[0]).director?.cast[0].images).toEqual(["/api/assets/custom.png"]);
});
it("counts only references needed by selected shots and respects scene-image opt-out", () => {
  const withCat = { ...config, cast: [{ ...config.cast[0], images: ["/api/assets/cat.png"] }] };
  expect(missingReferences(withCat, board.shots)).toBe(1);
  expect(missingReferences(withCat, [{ ...board.shots[0], useSceneReference: false }])).toBe(0);
  expect(missingReferences(config, [{ ...board.shots[0], characters: [], useSceneReference: false }])).toBe(0);
});
it("invalidates changed scene mappings and ignores disabled scene photos", () => {
  const filled = { ...config, scenes: [{ ...config.scenes[0], images: ["/api/assets/room.png"] }] };
  const images = { ...run, config: filled, purpose: "images" as const };
  expect(imagesOutdated(board, { ...filled, scenes: [{ ...filled.scenes[0], name: "大厅" }] }, images, [1])).toBe(true);
  const noPhoto = { ...board, shots: [{ ...board.shots[0], useSceneReference: false }] };
  const disabled = { ...images, shots: noPhoto.shots };
  expect(imagesOutdated(noPhoto, { ...filled, scenes: [{ ...filled.scenes[0], images: [] }] }, disabled, [1])).toBe(false);
  expect(imagesOutdated(board, filled, disabled, [1])).toBe(true);
});
it("uses current dialogue, permits removing old dialogue, and preserves explicit per-shot recordings", () => {
  const current = { ...board, shots: [{ ...board.shots[0], dialogue: "猫：新台词" }] };
  expect(currentAudioCues(current, config, [1])).toMatchObject([{ text: "新台词", speaker: "cat", shot: 1 }]);
  expect(currentAudioCues({ ...current, shots: [{ ...current.shots[0], dialogue: "" }] }, config, [1])).toEqual([]);
  const custom = { ...config, cues: [{ id: "recording", kind: "dialogue" as const, shot: 1, offset: 0, gain: .9, url: "/api/assets/voice.wav" }] };
  expect(currentAudioCues(current, custom, [1])).toEqual(custom.cues);
  expect(() => currentAudioCues({ ...current, shots: [{ ...current.shots[0], dialogue: "狗：谁在说话" }] }, config, [1])).toThrow("未设置角色");
});
it("flags changed pictures or script while allowing voice-only edits without redoing images", () => {
  const images = { ...run, purpose: "images" as const };
  expect(imagesOutdated(board, config, images, [1])).toBe(false);
  expect(imagesOutdated({ ...board, shots: [{ ...board.shots[0], dialogue: "猫：新对白" }] }, { ...config, cast: [{ ...config.cast[0], voice: "voice" }] }, images, [1])).toBe(false);
  expect(imagesOutdated(board, { ...config, cast: [{ ...config.cast[0], images: ["/api/assets/new.png"] }] }, images, [1])).toBe(true);
  expect(imagesOutdated({ ...board, shots: [{ ...board.shots[0], action: "different action" }] }, config, images, [1])).toBe(true);
  expect(imagesOutdated({ ...board, shots: [{ ...board.shots[0], staging: "cat outside the building" }] }, config, images, [1])).toBe(true);
  const referenced = { ...config, cast: [{ ...config.cast[0], images: ["/api/assets/cat.png"] }] };
  expect(imagesOutdated(board, { ...referenced, imageEditModel: "moss-edit" }, { ...images, config: referenced }, [1])).toBe(true);
  expect(imagesOutdated(board, { ...referenced, imageWorkflow: "minimax-image-text" }, { ...images, config: referenced }, [1])).toBe(false);
});
it("marks legacy image inputs obsolete when the generation contract changes", () => {
  const legacy = { ...run, purpose: "images" as const, imagePromptRevision: undefined };
  expect(imagesOutdated(board, config, legacy, [1])).toBe(true);
  expect(imagesOutdated(board, config, { ...legacy, imagePromptRevision: 2 }, [1])).toBe(true);
  expect(imagesOutdated(board, config, { ...legacy, imagePromptRevision: directorImageRevision }, [1])).toBe(false);
});
it("flags changed film shots and lists motion-continuity dependents", () => {
  const filmConfig = { ...config, continuity: "motion" as const };
  const filmShots = [{ ...board.shots[0], continuity: "g" }, { ...board.shots[0], index: 2, continuity: "g" }, { ...board.shots[0], index: 3, continuity: "x" }];
  const filmBoard = { ...board, shots: filmShots };
  const filmRun: DirectorRun = { ...run, id: "film", purpose: "film", config: filmConfig, shots: filmShots,
    steps: filmShots.map((item, i) => ({ id: `v${i}`, kind: "video" as const, shot: item.index, status: "succeeded" as const, output: { filename: `${item.index}.mp4`, subfolder: "", type: "output", kind: "video" as const, url: `/api/assets/${item.index}.mp4` } })) };
  expect(filmShotOutdated(filmBoard, filmConfig, filmRun, [1])).toBe(false);
  expect(filmShotOutdated({ ...filmBoard, shots: [{ ...filmShots[0], action: "changed" }, filmShots[1], filmShots[2]] }, filmConfig, filmRun, [1])).toBe(true);
  expect(filmAffectedDownstream(filmRun, 1)).toEqual([2]);
  expect(filmAffectedDownstream({ ...filmRun, config: { ...filmConfig, continuity: "references" as const } }, 1)).toEqual([]);
});
