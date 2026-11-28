import type { AudioCue, DirectorConfig, DirectorRun } from "@daguahub/core";
import { directorStylePresets, directorImageRevision, directorImagePlan } from "@daguahub/core";
import type { Storyboard } from "./api";

/** Design edits invalidate only shots that use that entity; files and other shots stay intact. */
export function patchDirectorDesign(board: Storyboard, current: DirectorConfig, change: Partial<DirectorConfig>): Storyboard {
  const next = { ...current, ...change };
  const changedCast = next.cast.filter(item => { const old = current.cast.find(value => value.id === item.id); return old && (old.name !== item.name || old.description !== item.description); }).map(item => item.id);
  const changedScenes = (next.scenes ?? []).filter(item => { const old = current.scenes?.find(value => value.id === item.id); return old && (old.name !== item.name || old.description !== item.description); }).map(item => item.id);
  return { ...board, director: next, shots: board.shots.map(shot =>
    changedCast.some(id => shot.characters === undefined || shot.characters.includes(id)) || changedScenes.includes(shot.sceneId ?? "") ? { ...shot, promptNeedsSync: true } : shot) };
}

export function missingReferences(config: DirectorConfig, shots?: Storyboard["shots"]): number {
  return config.cast.filter(item => item.id !== "narrator" && item.name !== "旁白" && !item.images.length &&
    (!shots || shots.some(shot => shot.characters === undefined || shot.characters.includes(item.id)))).length +
    (config.scenes ?? []).filter(item => !item.images.length && (!shots || shots.some(shot => shot.sceneId === item.id && shot.useSceneReference !== false))).length;
}
export function needsReferencePlan(board: Storyboard, config: DirectorConfig): boolean {
  return !config.scenes?.length || board.shots.some(shot => shot.characters === undefined || !shot.sceneId) ||
    config.cast.some(item => item.id !== "narrator" && item.name !== "旁白" && !item.description.trim()) || config.scenes.some(item => !item.description.trim());
}
export function imagesOutdated(board: Storyboard, config: DirectorConfig, run: DirectorRun | undefined, indices: number[]): boolean {
  if (!run || run.purpose !== "images" || run.imagePromptRevision !== directorImageRevision) return true;
  const key = (shot: Storyboard["shots"][number] | DirectorRun["shots"][number], design: DirectorConfig) => JSON.stringify({
    width: design.width, height: design.height, seed: design.seed, style: design.style.trim() || directorStylePresets[0].prompt, workflow: directorImagePlan(design, shot).workflowId,
    prompt: shot.promptImage || shot.action, staging: shot.staging ?? "", promptNeedsSync: !!shot.promptNeedsSync, imageEditModel: directorImagePlan(design, shot).modelId, continuity: shot.continuity ?? "", characters: shot.characters,
    refs: shot.refs ?? [], useSceneReference: shot.useSceneReference !== false, sceneImages: shot.useSceneReference === false ? [] : design.sceneImages,
    cast: design.cast.filter(member => (shot.characters === undefined || shot.characters.includes(member.id)) && member.id !== "narrator" && member.name !== "旁白").map(({ name, description, images }) => ({ name, description, images })),
    scene: design.scenes?.filter(scene => scene.id === shot.sceneId).map(({ name, description, images }) => ({ name: shot.useSceneReference !== false && images.length ? name : undefined, description, images: shot.useSceneReference === false ? [] : images })) ?? [],
  });
  return indices.some(index => {
    const current = board.shots.find(shot => shot.index === index), original = run.shots.find(shot => shot.index === index);
    return !current || !original || key(current, config) !== key(original, run.config);
  });
}
/** Explicitly choosing a generated image replaces only that target's binding, never its description or source file. */
export function attachReferences(board: Storyboard, config: DirectorConfig, run: DirectorRun): Storyboard {
  if (run.purpose !== "references" || run.status !== "ready") throw new Error("参考图尚未完成，请先等待或继续原任务。");
  if ((run.config.style.trim() || directorStylePresets[0].prompt) !== (config.style.trim() || directorStylePresets[0].prompt)) throw new Error("全片画风已修改，请重新生成参考图或手动选择已核对的素材。");
  let cast = [...config.cast], scenes = [...(config.scenes ?? [])];
  for (const step of run.steps) {
    if (!step.reference || step.status !== "succeeded" || !step.output) throw new Error("参考图输出缺失，未改动项目。");
    const target = step.reference; const entities = target.kind === "cast" ? cast : scenes;
    const current = entities.find(item => item.id === target.id);
    if (!current || current.description !== target.description) throw new Error(`“${target.name}”的设定已更改，请先核对旧版参考图，未覆盖当前设定。`);
    const images = [step.output.url];
    if (target.kind === "cast") cast = cast.map(item => item.id === target.id ? { ...item, images } : item);
    else scenes = scenes.map(item => item.id === target.id ? { ...item, images } : item);
  }
  return { ...board, director: { ...config, cast, scenes } };
}
/** Each shot keeps its own latest take, so regenerating one never hides other shots. */
export function imageRunForShot(runs: DirectorRun[], index: number): DirectorRun | undefined {
  return runs.filter(run => run.purpose === "images" && run.shots.some(shot => shot.index === index)).sort((a, b) => b.createdAt - a.createdAt)[0];
}
/** Only matching, completed designs are offered; historical files remain available in the asset library. */
export function usableReferenceRuns(config: DirectorConfig, runs: DirectorRun[], onlyMissing = false): DirectorRun[] {
  const seen = new Set<string>();
  return runs.filter(run => run.purpose === "references" && run.status === "ready" &&
    (run.config.style.trim() || directorStylePresets[0].prompt) === (config.style.trim() || directorStylePresets[0].prompt))
    .sort((a, b) => b.createdAt - a.createdAt).map(run => ({ ...run, steps: run.steps.filter(step => {
      const target = step.reference;
      if (!target || step.status !== "succeeded" || !step.output) return false;
      const current = (target.kind === "cast" ? config.cast : config.scenes ?? []).find(item => item.id === target.id);
      const key = `${target.kind}:${target.id}`;
      if (!current || onlyMissing && current.images.length > 0 || current.description !== target.description || seen.has(key)) return false;
      seen.add(key); return true;
    }) })).filter(run => run.steps.length > 0);
}
export function currentAudioCues(board: Storyboard, config: DirectorConfig, indices: number[]): AudioCue[] {
  const cues = config.cues.filter(cue => indices.includes(cue.shot));
  for (const shot of board.shots.filter(item => indices.includes(item.index))) {
    if (cues.some(cue => cue.shot === shot.index && cue.kind === "dialogue")) continue;
    for (const [index, line] of (shot.dialogue ?? "").split(/\n+/).filter(value => value.trim()).entries()) {
      const labeled = /^([^：:]{1,40})[：:]\s*(.+)$/.exec(line.trim());
      const speaker = labeled ? config.cast.find(member => member.id === labeled[1] || member.name === labeled[1]) : config.cast.find(member => member.id === "narrator");
      if (!speaker) throw new Error(`镜 ${shot.index} 的“${labeled?.[1] ?? "旁白"}”未设置角色，请到第 2 步添加。`);
      cues.push({ id: `script-${shot.index}-${index}`, kind: "dialogue", shot: shot.index, offset: 0, gain: .9, speaker: speaker.id, text: labeled?.[2] ?? line.trim(), autoSequence: true });
    }
  }
  return cues;
}
function filmDesignKey(shot: Storyboard["shots"][number] | DirectorRun["shots"][number], design: DirectorConfig): string {
  return JSON.stringify({
    width: design.width, height: design.height, fps: design.fps, seed: design.seed,
    style: design.style.trim() || directorStylePresets[0].prompt, videoWorkflow: design.videoWorkflow, h3Profile: design.h3Profile ?? "",
    continuityMode: design.continuity, sceneImages: shot.useSceneReference === false ? [] : design.sceneImages,
    prompt: shot.promptVideo || shot.action || "", staging: shot.staging ?? "", promptNeedsSync: !!shot.promptNeedsSync, duration: shot.duration, continuity: shot.continuity ?? "",
    characters: shot.characters, refs: shot.refs ?? [], useSceneReference: shot.useSceneReference !== false,
    cast: design.cast.filter(member => (shot.characters === undefined || shot.characters.includes(member.id)) && member.id !== "narrator" && member.name !== "旁白").map(({ name, description, images }) => ({ name, description, images })),
    scene: design.scenes?.filter(scene => scene.id === shot.sceneId).map(({ name, description, images }) => ({ name: shot.useSceneReference !== false && images.length ? name : undefined, description, images: shot.useSceneReference === false ? [] : images })) ?? [],
  });
}
/** A film shot is stale when its current script or design differs from the version that produced the video. */
export function filmShotOutdated(board: Storyboard, config: DirectorConfig, run: DirectorRun | undefined, indices: number[]): boolean {
  if (!run || (run.purpose && run.purpose !== "film")) return true;
  return indices.some(index => {
    const current = board.shots.find(shot => shot.index === index);
    const original = run.shots.find(shot => shot.index === index);
    return !current || !original || filmDesignKey(current, config) !== filmDesignKey(original, run.config);
  });
}
/** Downstream shots that reuse this shot's video as a motion reference (motion continuity chain). */
export function filmAffectedDownstream(run: DirectorRun | undefined, index: number): number[] {
  if (!run || run.config.continuity !== "motion") return [];
  const source = run.shots.find(shot => shot.index === index);
  if (!source?.continuity) return [];
  const affected: number[] = [];
  let previous = source;
  for (const later of run.shots.filter(shot => shot.index > index)) {
    if (!(later.continuity && later.continuity === previous.continuity)) break;
    affected.push(later.index); previous = later;
  }
  return affected;
}

/** Recovery preserves the original submission identity; retry needs a known job to check. */
export function directorRunRecovery(run: DirectorRun) {
  const step = run.steps.find(item => item.status !== "succeeded");
  const unsubmitted = step?.status === "pending" && !step.jobId;
  const network = /fetch failed|ECONN|ETIMEDOUT|Failed to fetch/i.test(run.error ?? "");
  const error = network ? unsubmitted
    ? "生成服务连接中断，此镜尚未提交。服务恢复后点“恢复任务”，从当前镜继续；已完成镜头保留。"
    : "生成服务连接中断，提交结果待核对。点“恢复任务”先核对原任务，不会换编号重复提交。"
    : run.error?.replace(/^Error:\s*/, "");
  return { error, canRetry: run.status === "blocked" && !run.cancelRequested && !!step?.jobId,
    resumeLabel: run.status === "blocked" ? "恢复任务" : "继续原任务" };
}
