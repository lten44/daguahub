import type { DirectorShot } from "./director.js";
import { directorRulesForShot } from "./directorGuidance.js";
export const directorVideoPromptRevision = 3;

/** Inspired by forest-laoli-h3's reference checks and state anchors; not its fixed-slot policy.
 * Field syntax is checked against MiniMax-AI/MiniMax-H3's base-en/ref-en guides.
 * This compiler preserves user content; it does not translate or certify image quality.
 */
export interface DirectorPromptIssue { level: "error" | "warning"; message: string }
export function inspectDirectorShot(shot: DirectorShot): DirectorPromptIssue[] {
  const issues: DirectorPromptIssue[] = [];
  const visual = (shot.promptVideo || shot.action || "").trim();
  if (!visual) issues.push({ level: "error", message: "请填写这一镜的画面动作或视频运动提示。" });
  if (!Number.isFinite(shot.duration) || shot.duration < 1 || shot.duration > 15)
    issues.push({ level: "error", message: "视频制作时长须为 1–15 秒，请调整制作时长。" });
  if (/<\/?d(?:\s|>)/i.test(visual)) issues.push({ level: "error", message: "视频提示含对白标签，请将台词移到“这一镜说什么”，由独立配音制作。" });
  if (/^\s*(?:subject_definitions|summary|retention_analysis|integrated_multimodal_description|detailed_description|overall_soundscape|non_diegetic_music)\s*:/im.test(visual))
    issues.push({ level: "error", message: "视频运动提示中只保留画面与动作；完整 H3 字段由导演台自动编排，避免重复或混入声音。" });
  if (!shot.continuity?.trim()) issues.push({ level: "warning", message: "尚未设置连续组；如果承接前镜，请选择同场景连续组。" });
  if (visual.split(/\s+/).filter(Boolean).length > 100)
    issues.push({ level: "warning", message: "运动提示较长，建议聚焦一个主要动作，减少模型遗漏。" });
  if (/[\u4e00-\u9fff]/.test(visual)) issues.push({ level: "warning", message: "运动提示包含中文；H3 官方建议英文画面描述。原文会保留，不会自动改写或收费翻译。" });
  for (const rule of directorRulesForShot(shot)) if (rule.warning)
    issues.push({ level: "warning", message: rule.warning });
  return issues;
}

export interface DirectorVideoReference {
  kind: "frame" | "identity" | "scene" | "action" | "continuity";
  description: string;
  /** Stable entities support several views per person and several people per photo. */
  entities?: { key: string; description: string }[];
}
export interface DirectorVideoPromptInput {
  visual: string;
  style: string;
  references: DirectorVideoReference[];
  videoCount: number;
  /** Textual descriptions from current project, not inferred previous-shot states. */
  identities: string;
  scene: string;
  /** Optional native H3 audio. When present, spoken dialogue is injected as <d> tags and the
   *  two audio fields carry real soundscape/score instead of N/A. Omitted => identical to before. */
  audio?: DirectorVideoAudio;
}
export interface DirectorVideoAudio {
  /** Spoken lines, delivered as `<d>[Chinese] …</d>` inside the description. */
  dialogue?: string;
  /** overall_soundscape: diegetic ambience / effects. */
  soundscape?: string;
  /** non_diegetic_music: score. */
  music?: string;
}

export function assertDirectorReferenceOrdinals(text: string, imageCount: number, videoCount: number): void {
  const normalized = normalizeMentions(text);
  for (const match of normalized.matchAll(/<?\b(Picture|Video|Audio)\s+(\d+)\b>?/gi)) {
    const count = match[1].toLowerCase() === "picture" ? imageCount : match[1].toLowerCase() === "video" ? videoCount : 0;
    if (Number(match[2]) < 1 || Number(match[2]) > count) throw new Error(`视频提示引用 ${match[1]} ${match[2]}，但实际未传入对应素材，请修正参考编号。`);
  }
}
function normalizeMentions(text: string): string {
  return text.replace(/@图片\s*(\d+)/g, "<Picture $1>").replace(/@视频\s*(\d+)/g, "<Video $1>").replace(/@音频\s*(\d+)/g, "<Audio $1>");
}

export function compileDirectorVideoPrompt(input: DirectorVideoPromptInput): string {
  const references = input.references.map(ref => ({ ...ref, description: normalizeMentions(ref.description) }));
  const { videoCount } = input;
  const style = normalizeMentions(input.style);
  const identities = normalizeMentions(input.identities);
  const scene = normalizeMentions(input.scene);
  if (!references.length || references.length > 9 || references[0].kind !== "frame")
    throw new Error("视频须以当前已确认分镜为第一张参考，图片参考最多 9 张。");
  if (!Number.isInteger(videoCount) || videoCount < 0 || videoCount > 3) throw new Error("视频参考数量无效。");
  const visual = normalizeMentions(input.visual.trim());
  const userContent = [visual, style, identities, scene, ...references.map(ref => ref.description)].join("\n");
  const preflight = inspectDirectorShot({ index: 1, duration: 1, promptVideo: userContent }).filter(issue => issue.level === "error");
  if (preflight.length) throw new Error(preflight.map(issue => issue.message).join(" "));
  // Validate actual incoming ordinals. Slots may change between shots, so we rebuild every mapping.
  assertDirectorReferenceOrdinals(userContent, references.length, videoCount);
  const groups: { key: string; number: number; kind: "identity" | "scene"; description: string; pictures: number[] }[] = [];
  references.forEach((ref, i) => {
    if (ref.kind !== "identity" && ref.kind !== "scene") return;
    for (const entity of ref.entities ?? [{ key: `picture-${i + 1}`, description: ref.description }]) {
      const key = `${ref.kind}:${entity.key}`;
      const existing = groups.find(group => group.key === key);
      if (existing) { if (!existing.pictures.includes(i + 1)) existing.pictures.push(i + 1); }
      else groups.push({ key, number: groups.length + 1, kind: ref.kind, description: entity.description, pictures: [i + 1] });
    }
  });
  const subjects = groups.map(group => group.number);
  for (const match of userContent.matchAll(/<Subject\s+(\d+)>/gi)) {
    if (!subjects.includes(Number(match[1]))) throw new Error(`视频提示的 Subject ${match[1]} 没有对应角色或场景参考。`);
  }
  const anchor = "The shot begins from <Picture 1>, using its composition, visible initial state, contact surfaces and relative body scale. Develop the requested action forward from that state. Stable identity, clothing, background layout and lighting remain consistent; pose, glass and props change only as specified in the action. Keep limbs connected to the same body and preserve plausible weight-bearing contact during motion; change contact orientation only when specified.";
  const content = [anchor, identities, scene, visual].filter(Boolean).join("\n")
    + (input.audio?.dialogue?.trim() ? `\n<d>[Chinese] ${normalizeMentions(input.audio.dialogue.trim())}</d>\nDialogue pacing: speak each line naturally, finish the final syllable before the shot ends, and leave a brief tail of silence instead of clipping the last word.` : "");
  const soundscapeLine = input.audio?.soundscape?.trim() ? `overall_soundscape: ${normalizeMentions(input.audio.soundscape.trim())}` : "overall_soundscape: N/A";
  const musicLine = input.audio?.music?.trim() ? `non_diegetic_music: ${normalizeMentions(input.audio.music.trim())}` : "non_diegetic_music: N/A";
  if (references.length === 1 && videoCount === 0) return [
    "For the target video, at 0.00 seconds into the target video, <Picture 1> (from [Shot 1]) is fully referenced.",
    `integrated_multimodal_description: [Shot 1] ${style}\n${content}`,
    soundscapeLine, musicLine,
  ].join("\n\n");

  const definitions = references.flatMap((ref, i) => {
    const n = i + 1;
    if (ref.kind === "identity" || ref.kind === "scene") return groups.filter(group => group.pictures[0] === n).map(group =>
      `<Subject ${group.number}> is the ${group.kind === "identity" ? "character identity and clothing" : "environment layout and lighting"} referenced in ${group.pictures.map(p => `<Picture ${p}>`).join(", ")}: ${group.description}`);
    return [`<Picture ${n}> is ${ref.kind === "frame" ? "the opening composition and visible initial state of [Shot 1]" : ref.kind === "action" ? "an action and staging reference; character appearance follows the identity references" : "the prior shot's spatial reference; the target composition follows <Picture 1>"}. ${ref.description}`];
  });
  const retention = references.flatMap((ref, i) => {
    if (ref.kind === "identity" || ref.kind === "scene") return [];
    return [`<Picture ${i + 1}>: ${ref.kind === "frame" ? "partially_preserved - opening composition and initial state; motion develops forward" : "weak_reference - staging and continuity only"}.`];
  });
  retention.push(...groups.map(group => `<Subject ${group.number}>: ${group.kind === "identity" ? "fully_preserved - identity and clothing" : "partially_preserved - layout and lighting; dynamic object states follow the current frame and action"}.`));
  const videoLines = Array.from({ length: videoCount }, (_, i) => `<Video ${i + 1}>`);
  definitions.push(...videoLines.map(label => `${label} is prior motion and geography guidance for this new shot, rather than a source to replay.`));
  retention.push(...videoLines.map(label => `${label}: weak_reference - prior motion and geography.`));
  const subjectsInShot = subjects.map(n => `<Subject ${n}>`).join(", ");
  return [
    `subject_definitions:\n${definitions.join("\n")}`,
    "summary: [keyframe completion + reference generation] Animate [Shot 1] from <Picture 1>, following the defined identity, environment and staging references.",
    `retention_analysis:\n${retention.join("\n")}`,
    `detailed_description: ${style}\n[Shot 1] ${content}${subjectsInShot ? `\n${subjectsInShot} retain the characteristics specified above.` : ""}${videoCount ? `\n${videoLines.join(", ")} guide motion continuity; the new shot develops from <Picture 1>.` : ""}`,
    soundscapeLine, musicLine,
  ].join("\n\n");
}
