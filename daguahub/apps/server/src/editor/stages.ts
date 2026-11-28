import { STAGES } from "../extensions/skills.js";
import type { PipelineGroup, PipelineStageView } from "@daguahub/core";

/** 8 个生产阶段 → 其下的技能阶段 key（与 apps/server/src/extensions/skills.ts 的 STAGES 对应）。 */
export const PIPELINE_GROUPS: PipelineGroup[] = [
  { key: "source", label: "① 原著选题", hint: "小说 / 选题立项 / 大纲", stages: ["topic", "outline", "outlineCheck"] },
  { key: "cast", label: "② 人物画像", hint: "人物、场景、道具、站位的画像与提示词", stages: ["characterProfile", "characterGap", "characterPrompt", "sceneProfile", "sceneGap", "scenePrompt", "scenePlan", "propProfile", "propGap", "propPrompt", "standingProfile", "standingGap", "standingPrompt"] },
  { key: "script", label: "③ 剧本", hint: "写剧本 / 改剧本", stages: ["scriptWrite", "scriptRevise"] },
  { key: "episode", label: "④ 分集分级", hint: "分集与分级（按集输出）", stages: [] },
  { key: "board", label: "⑤ 分镜表", hint: "拆分镜 / 加分镜 / 改分镜", stages: ["boardSplit", "boardAdd", "boardRevise"] },
  { key: "look", label: "⑥ 资产定妆", hint: "出图 / 多角度场景 / 占位润色", stages: ["assetImage", "sceneAngle", "refLayout"] },
  { key: "generate", label: "⑦ 生成素材", hint: "单镜视频 / 整集视频 / 分镜图提示词", stages: ["shotVideo", "episodeVideo", "framePrompt"] },
  { key: "edit", label: "⑧ 剪辑交付", hint: "进入剪辑台，时间线拼装与出片", stages: [] },
];

/** 把 27 个技能阶段序列化成前端可直接渲染的流水线视图（附带所属生产阶段）。 */
export function pipelineView(): { groups: PipelineGroup[]; stages: PipelineStageView[] } {
  const groupOf = new Map<string, string>();
  for (const group of PIPELINE_GROUPS) for (const key of group.stages) groupOf.set(key, group.key);
  const stages: PipelineStageView[] = STAGES.map(stage => ({
    key: stage.key,
    label: stage.label,
    defaultSkill: stage.defaultSkill,
    skills: stage.skills,
    group: groupOf.get(stage.key) ?? "other",
  }));
  return { groups: PIPELINE_GROUPS, stages };
}
