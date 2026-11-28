import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { storyboardDocument } from "./storyboardProjects.js";
import { directorConfig } from "../directorSchema.js";
import { directorIdentityRules, directorSceneRules, directorStylePresets, directorWritingGuidance, inspectDirectorShot } from "@daguahub/core";

export const referenceInstructions = `你是短片美术指导。用户 JSON 是已经确定的镜头脚本，仅分析其中的角色与场景，不修改故事、动作、台词、镜号或时长。
输出纯 JSON：cast:[{id,name,description}], scenes:[{id,name,description}], shots:[{index,summary,characters:[cast.id],sceneId:scenes.id}]。summary 用一句中文忠实解释该镜头，供用户阅读。
覆盖每一个输入镜号且不增加镜头。相同角色跨镜共用同一稳定 id；保留已有角色 id、名称和外观描述，补齐未描述内容。旁白 id=narrator，描述可为空，不出现在视觉 characters 中。
人物/动物都属于角色。角色描述用中文明确脸部、年龄、发型/毛色、衣着/项圈和道具；场景描述明确空间、光线、主要道具。没有的信息用统一、朴素的设计，不添加剧情。
同一空间共用场景 id；每镜最多指定两个主要出场角色，群演保留在原镜头动作描述中。脚本中无标签的台词添加旁白角色。
已有场景保留 id，不遗漏已有角色或场景。
${directorIdentityRules}
${directorSceneRules}
${directorWritingGuidance("references")}
全片 style 是统一画风约束，所有外观与场景都遵守；不同角色不能各自换画风。
不得返回媒体 URL、生成成功或质量通过的结论。所有角色名和描述使用清晰中文，保留脚本中的专名。`;

const entity = z.object({ id: z.string().min(1).max(80), name: z.string().min(1).max(80), description: z.string().max(4000) });
const proposal = z.object({ cast: z.array(entity).max(20), scenes: z.array(entity).min(1).max(30),
  shots: z.array(z.object({ index: z.number().int().positive(), summary: z.string().min(1).max(1500), characters: z.array(z.string()).max(2), sceneId: z.string() })).min(1).max(200) });
const shotProposal = z.object({ shots: z.array(z.object({ index: z.number().int().positive(),
  promptImage: z.string().min(1).max(6000), promptVideo: z.string().min(1).max(6000), staging: z.string().min(1).max(4000),
}).strict()).min(1).max(200) }).strict();
export const shotSyncInstructions = `你是分镜连续性指导。根据当前角色和场景设定修订选中镜头的提示，输出纯 JSON：shots:[{index,promptImage,promptVideo,staging}]，必须完整覆盖且仅覆盖输入镜号。
当前角色设定优先，删去旧提示中冲突的族裔、发色、服装描述；不重新设计人物，不改变故事动作和台词。promptImage 用英文只写一个可见时刻的机位、动作、表情、构图，外貌引用角色名，不重复一大段固定外貌；promptVideo 从该静帧状态继续，不提前或倒退剧情。
staging 用中文明确本镜空间锚点：人物/动物相对建筑的位置（室内/室外）、相对大小、朝向、接触与承托面、门窗/玻璃的当前状态；动作改变状态时明确起始态与终态。只写脚本有依据的信息，不能把巨物缩成室内宠物、把坐在爪垫上变成站在地面。未描述的关系请保守留空，不臆造精确尺寸。
角色图锁外貌，场景图锁固定空间，动作图锁姿势与构图。你没有看到参考图像素，不能声称已检查图片或匹配原片；不要编造 Picture/Subject 编号、URL、生成成果或验收结论。空间关系不足时依原脚本保守表述，不能假设每镜都与前镜一样。
${directorIdentityRules}\n${directorSceneRules}`;

export function applyShotSync(board: z.infer<typeof storyboardDocument>, indices: number[], value: unknown) {
  const plan = shotProposal.parse(value);
  if (!indices.length || new Set(indices).size !== indices.length || indices.some(index => !board.shots.some(shot => shot.index === index)) ||
    plan.shots.length !== indices.length || new Set(plan.shots.map(shot => shot.index)).size !== indices.length || plan.shots.some(shot => !indices.includes(shot.index)))
    throw new Error("整理结果镜号不匹配，原脚本未修改。");
  return storyboardDocument.parse({ ...board, shots: board.shots.map(shot => {
    const revised = plan.shots.find(item => item.index === shot.index);
    if (!revised) return shot;
    const next = { ...shot, ...revised, promptNeedsSync: false };
    if (inspectDirectorShot(next).some(issue => issue.level === "error") || /<(?:Picture|Subject)\s+\d+>|@(?:图片|图像|视频)\d+/i.test(`${revised.promptImage}\n${revised.promptVideo}\n${revised.staging}`))
      throw new Error(`镜 ${shot.index} 的整理结果含不适用的格式，请重试或手动编辑，原脚本未修改。`);
    return next;
  }) });
}
export function applyReferencePlan(board: z.infer<typeof storyboardDocument>, value: unknown) {
  const plan = proposal.parse(value); const current = directorConfig.parse(board.director ?? {});
  if (new Set(plan.cast.map(item => item.id)).size !== plan.cast.length || new Set(plan.scenes.map(item => item.id)).size !== plan.scenes.length ||
    new Set(plan.shots.map(item => item.index)).size !== plan.shots.length || plan.shots.length !== board.shots.length ||
    board.shots.some(shot => !plan.shots.some(item => item.index === shot.index)) ||
    plan.shots.some(shot => !plan.scenes.some(item => item.id === shot.sceneId) || shot.characters.some(id => !plan.cast.some(item => item.id === id && item.id !== "narrator" && item.name !== "旁白"))))
    throw new Error("角色或场景与原镜头不匹配，原脚本未修改；请重试整理或手动填写。");
  const cast = plan.cast.map(item => {
    const original = current.cast.find(old => old.id === item.id || old.name === item.name);
    if (original && original.id !== item.id) throw new Error("已有角色编号被改写，原参考与配音已保留；请重新整理。");
    return { ...item, name: original?.name ?? item.name, description: original?.description.trim() || item.description, images: original?.images ?? [], voice: original?.voice };
  });
  if (current.cast.some(item => !cast.some(next => next.id === item.id))) throw new Error("整理结果遗漏已有角色，原设置未修改。");
  if (new Set(cast.map(item => item.name.trim())).size !== cast.length) throw new Error("角色名重复，会导致配音错配；请使用不同角色名。");
  const scenes = plan.scenes.map(item => {
    const original = current.scenes.find(old => old.id === item.id);
    return { ...item, description: original?.description.trim() || item.description, images: original?.images ?? [] };
  });
  if (current.scenes.some(item => !scenes.some(next => next.id === item.id))) throw new Error("整理结果遗漏已有场景，原参考未修改。");
  if (cast.some(item => item.id !== "narrator" && item.name !== "旁白" && !item.description.trim()) || scenes.some(item => !item.description.trim())) throw new Error("整理结果缺少外观或场景描述，请补充后再生成。");
  return storyboardDocument.parse({ ...board, director: { ...current, cast, scenes }, shots: board.shots.map(shot => {
    const assignment = plan.shots.find(item => item.index === shot.index);
    if (!assignment) throw new Error("镜头分配缺失。");
    return { ...shot, summary: assignment.summary, characters: assignment.characters, sceneId: assignment.sceneId, continuity: shot.continuity || assignment.sceneId };
  }) });
}
export function registerDirectorPlanning(app: FastifyInstance, ai: (text: string, instructions: string) => Promise<unknown>) {
  app.post("/api/director/sync-shots", async (request, reply) => {
    const input = z.object({ board: storyboardDocument, shots: z.array(z.number().int().positive()).min(1).max(200) }).safeParse(request.body);
    if (!input.success) return reply.code(400).send({ error: "请选择有效镜头。" });
    const { board, shots } = input.data;
    if (new Set(shots).size !== shots.length || shots.some(index => !board.shots.some(shot => shot.index === index))) return reply.code(400).send({ error: "所选镜号不存在或重复。" });
    const config = directorConfig.parse(board.director ?? {});
    const selected = board.shots.filter(shot => shots.includes(shot.index));
    const text = JSON.stringify({ style: config.style.trim() || directorStylePresets[0].prompt,
      cast: config.cast.map(({ id, name, description }) => ({ id, name, description })),
      scenes: config.scenes.map(({ id, name, description }) => ({ id, name, description })),
      shots: selected.map(({ index, action, promptImage, promptVideo, staging, characters, sceneId, useSceneReference, refs }) =>
        ({ index, action, promptImage, promptVideo, staging, characters, sceneId, useSceneReference, actionReferenceCount: refs?.length ?? 0 })),
    });
    try { return applyShotSync(board, shots, await ai(text, shotSyncInstructions)); }
    catch (error) { app.log.warn({ err: error }, "shot synchronization failed"); return reply.code(422).send({ error: error instanceof z.ZodError ? "整理结果格式不完整，原脚本已保留。" : error instanceof Error ? error.message : "镜头整理失败，原脚本已保留。" }); }
  });
  app.post("/api/director/reference-plan", async (request, reply) => {
    const input = storyboardDocument.safeParse(request.body);
    if (!input.success) return reply.code(400).send({ error: "请先导入有效镜头脚本。" });
    const board = input.data;
    const design = board.director;
    const complete = !!design && design.cast.length > 0 && design.scenes.length > 0
      && board.shots.every(shot => shot.sceneId && design.scenes.some(scene => scene.id === shot.sceneId)
        && Array.isArray(shot.characters) && shot.characters.length > 0
        && shot.characters.every(id => design.cast.some(member => member.id === id)))
      && design.cast.every(member => member.id === "narrator" || member.name === "旁白" || member.description.trim() !== "")
      && design.scenes.every(scene => scene.description.trim() !== "");
    // 小说链路已经产出完整角色、场景和逐镜绑定：无需再让 AI 重排，直接沿用，避免小模型格式失败阻断一键出片。
    if (complete) return board;
    const text = JSON.stringify({ title: board.title, style: board.director?.style.trim() || directorStylePresets[0].prompt, cast: board.director?.cast.map(({ id, name, description }) => ({ id, name, description })),
      scenes: board.director?.scenes?.map(({ id, name, description }) => ({ id, name, description })), shots: board.shots.map(({ index, action, promptImage, dialogue, characters, sceneId }) => ({ index, action, promptImage, dialogue, characters, sceneId })) });
    try { return applyReferencePlan(board, await ai(text, referenceInstructions)); }
    catch (error) { app.log.warn({ err: error }, "reference planning failed"); return reply.code(422).send({ error: error instanceof z.ZodError ? "AI 返回的角色与场景格式不完整，原脚本已保留。" : error instanceof Error ? error.message : "角色整理失败，原脚本已保留。" }); }
  });
}
