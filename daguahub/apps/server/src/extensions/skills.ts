import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { FastifyInstance } from "fastify";

/**
 * 技能系统（解锁版）。
 *
 * 复刻导演大师的「技能广场 / 技能包 / 内置技能」机制：短剧流水线每个阶段挂一组提示词工程技能，
 * 每阶段有默认技能。区别在于全部解锁、无付费闸口（自用）。技能正文优先读 Dagua 既有 prompt 包，
 * 另可从 dataDir/skill-packs/*.pack（DMSK 格式）加载加密技能包——机制保留，但本地不做任何付费校验。
 */

export interface StageDef {
  key: string;
  label: string;
  defaultSkill: string;
  skills: string[];
}

/** 移植自导演大师 skillFunctionCatalog：短剧流水线各阶段的技能映射。 */
export const STAGES: StageDef[] = [
  { key: "topic", label: "选题立项", defaultSkill: "drama-topic", skills: ["drama-topic", "drama-topic-from-script"] },
  { key: "outline", label: "创作大纲", defaultSkill: "drama-01-outline", skills: ["drama-01-outline", "drama-01-outline-from-script"] },
  { key: "outlineCheck", label: "创作大纲检查", defaultSkill: "drama-01-outline-check-from-script", skills: ["drama-01-outline-check-from-script"] },
  { key: "characterProfile", label: "人物画像", defaultSkill: "drama-02-character", skills: ["drama-02-character"] },
  { key: "characterGap", label: "补齐缺失角色", defaultSkill: "drama-02-character-gap", skills: ["drama-02-character-gap"] },
  { key: "characterPrompt", label: "角色图片提示词", defaultSkill: "image-character-details-zh", skills: ["image-character", "image-character-zh", "image-character-details", "image-character-details-zh", "image-character-details-text", "image-character-details-text-zh"] },
  { key: "sceneProfile", label: "场景信息", defaultSkill: "drama-03-scene", skills: ["drama-03-scene"] },
  { key: "sceneGap", label: "补齐缺失场景", defaultSkill: "drama-03-scene-gap", skills: ["drama-03-scene-gap"] },
  { key: "scenePrompt", label: "场景图片提示词", defaultSkill: "image-scene-master", skills: ["image-scene-master", "image-scene"] },
  { key: "scenePlan", label: "平面图反推提示词", defaultSkill: "image-scene-plan", skills: ["image-scene-plan"] },
  { key: "propProfile", label: "道具信息", defaultSkill: "drama-03-prop", skills: ["drama-03-prop"] },
  { key: "propGap", label: "补齐缺失道具", defaultSkill: "drama-03-prop-gap", skills: ["drama-03-prop-gap"] },
  { key: "propPrompt", label: "道具图片提示词", defaultSkill: "image-prop", skills: ["image-prop"] },
  { key: "standingProfile", label: "站位信息", defaultSkill: "drama-03-standing", skills: ["drama-03-standing"] },
  { key: "standingGap", label: "补齐缺失站位", defaultSkill: "drama-03-standing-gap", skills: ["drama-03-standing-gap"] },
  { key: "standingPrompt", label: "站位图片提示词", defaultSkill: "image-standing", skills: ["image-standing"] },
  { key: "assetImage", label: "出图", defaultSkill: "gpt-image-2", skills: ["gpt-image-2"] },
  { key: "sceneAngle", label: "多角度场景润色", defaultSkill: "scene-angle-polish", skills: ["scene-angle-polish"] },
  { key: "refLayout", label: "角色占位润色", defaultSkill: "ref-layout-polish", skills: ["ref-layout-polish"] },
  { key: "scriptWrite", label: "写剧本", defaultSkill: "drama-04-script", skills: ["drama-04-script", "drama-04-script-from-script", "manju-script"] },
  { key: "scriptRevise", label: "改剧本", defaultSkill: "drama-04-script-revise", skills: ["drama-04-script-revise", "drama-04-script-from-script"] },
  { key: "boardSplit", label: "拆分镜", defaultSkill: "drama-05-board", skills: ["drama-05-board", "drama-05-board-h3", "manju-board"] },
  { key: "boardAdd", label: "加分镜", defaultSkill: "drama-05-add-shot", skills: ["drama-05-add-shot"] },
  { key: "boardRevise", label: "改分镜", defaultSkill: "drama-05-revise-shot", skills: ["drama-05-revise-shot"] },
  { key: "shotVideo", label: "单镜视频提示词", defaultSkill: "drama-05-shot-h3", skills: ["drama-05-shot-h3", "drama-05-shot-h3-zh", "h3-shot-prompt"] },
  { key: "episodeVideo", label: "整集视频提示词", defaultSkill: "drama-06-h3-prompt", skills: ["drama-06-h3-prompt", "h3-prompt"] },
  { key: "framePrompt", label: "分镜图提示词", defaultSkill: "drama-06-frame-prompt", skills: ["drama-06-frame-prompt"] },
];

/** 技能 id → Dagua 既有 prompt 包文件（相对 repoRoot）。命中即返回真实提示词正文。 */
const PROMPT_FILE_BY_PREFIX: { prefix: string | RegExp; file: string }[] = [
  { prefix: /^image-character/, file: "packages/prompts/qwen-image-2.1/portrait-master.md" },
  { prefix: /^image-scene/, file: "packages/prompts/qwen-image-2.1/general.md" },
  { prefix: /^image-prop/, file: "packages/prompts/qwen-image-2.1/tags-style.md" },
  { prefix: /^image-standing/, file: "packages/prompts/qwen-image-2.1/portrait-set.md" },
  { prefix: /^drama-02-character/, file: "packages/prompts/short-drama/character-design.md" },
  { prefix: /^drama-03-scene/, file: "packages/prompts/short-drama/scene-design.md" },
  { prefix: /^drama-03-prop/, file: "packages/prompts/short-drama/scene-design.md" },
  { prefix: /^drama-04-script/, file: "packages/prompts/short-drama/novel-writing.md" },
  { prefix: /^manju-script/, file: "packages/prompts/short-drama/novel-writing.md" },
  { prefix: /^drama-05-board/, file: "packages/prompts/short-drama/shot-prompts.md" },
  { prefix: /^manju-board/, file: "packages/prompts/short-drama/shot-prompts.md" },
  { prefix: /^drama-06-frame-prompt/, file: "packages/prompts/qwen-image-2.1/video-storyboard.md" },
  { prefix: /^drama-06-h3-prompt/, file: "packages/prompts/short-drama/shot-prompts.md" },
  { prefix: /^drama-05-shot-h3/, file: "packages/prompts/short-drama/shot-prompts.md" },
  { prefix: /^drama-01-outline/, file: "packages/prompts/short-drama/novel-writing.md" },
  { prefix: /^drama-topic/, file: "packages/prompts/short-drama/novel-writing.md" },
];

const PACK_MAGIC = Buffer.from("DMSK", "ascii");
const PACK_VERSION = 1;

export interface SkillEntry {
  id: string;
  stage: string;
  stageLabel: string;
  label: string;
  isDefault: boolean;
  source: "builtin" | "pack";
}

export interface PackSkill {
  id: string;
  stage?: string;
  label?: string;
  prompt: string;
}

function skillLabel(id: string): string {
  const known: Record<string, string> = {
    "drama-topic": "选题（原创）", "drama-topic-from-script": "选题（据原稿）",
    "drama-01-outline": "大纲（原创）", "drama-01-outline-from-script": "大纲（据原稿）",
    "drama-01-outline-check-from-script": "大纲检查",
    "drama-02-character": "人物画像", "drama-02-character-gap": "补齐角色",
    "drama-03-scene": "场景信息", "drama-03-scene-gap": "补齐场景",
    "drama-03-prop": "道具信息", "drama-03-prop-gap": "补齐道具",
    "drama-03-standing": "站位信息", "drama-03-standing-gap": "补齐站位",
    "drama-04-script": "写剧本", "drama-04-script-revise": "改剧本", "drama-04-script-from-script": "改编剧本",
    "drama-05-board": "拆分镜", "drama-05-board-h3": "拆分镜（H3）", "drama-05-add-shot": "加镜", "drama-05-revise-shot": "改镜",
    "drama-05-shot-h3": "单镜视频（H3）", "drama-05-shot-h3-zh": "单镜视频（中）", "h3-shot-prompt": "H3 单镜",
    "drama-06-h3-prompt": "整集视频（H3）", "h3-prompt": "H3 整集", "drama-06-frame-prompt": "分镜图提示词",
    "image-character-details-zh": "角色细节（中）", "image-scene-master": "场景精修", "image-prop": "道具图", "image-standing": "站位图",
    "gpt-image-2": "出图", "scene-angle-polish": "多角度润色", "ref-layout-polish": "占位润色", "manju-script": "漫剧剧本", "manju-board": "漫剧分镜",
  };
  return known[id] ?? id;
}

function buildBuiltinSkills(): SkillEntry[] {
  const list: SkillEntry[] = [];
  for (const stage of STAGES) {
    for (const id of stage.skills) {
      list.push({ id, stage: stage.key, stageLabel: stage.label, label: skillLabel(id), isDefault: id === stage.defaultSkill, source: "builtin" });
    }
  }
  return list;
}

/** AES-256-GCM 解密 DMSK 包体：magic(4)+ver(1)+iv(12)+tag(16)+ciphertext。 */
export function decryptPack(buf: Buffer, key: Buffer): PackSkill[] {
  if (buf.length < 4 + 1 + 12 + 16) throw new Error("pack too short");
  if (!buf.subarray(0, 4).equals(PACK_MAGIC)) throw new Error("bad magic");
  const version = buf[4];
  if (version !== PACK_VERSION) throw new Error(`unsupported pack version ${version}`);
  const iv = buf.subarray(5, 17);
  const tag = buf.subarray(17, 33);
  const ciphertext = buf.subarray(33);
  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  const plain = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
  const parsed = JSON.parse(plain);
  if (!Array.isArray(parsed)) throw new Error("pack payload must be an array");
  return parsed as PackSkill[];
}

/** 加密生成 DMSK 包（供打包脚本使用）。 */
export function encryptPack(skills: PackSkill[], key: Buffer): Buffer {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(skills), "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([PACK_MAGIC, Buffer.from([PACK_VERSION]), iv, tag, ciphertext]);
}

function readKey(): Buffer | null {
  const raw = process.env.DAGUA_SKILL_KEY;
  if (!raw) return null;
  try {
    const key = Buffer.from(raw, "hex");
    return key.length === 32 ? key : null;
  } catch {
    return null;
  }
}

export interface LoadedPacks {
  packs: { name: string; count: number; error?: string }[];
  skills: (SkillEntry & { prompt: string })[];
}

export function loadPacks(packDir: string): LoadedPacks {
  const result: LoadedPacks = { packs: [], skills: [] };
  if (!existsSync(packDir)) return result;
  const key = readKey();
  let names: string[] = [];
  try {
    names = readdirSync(packDir).filter(name => name.toLowerCase().endsWith(".pack"));
  } catch {
    return result;
  }
  for (const name of names) {
    try {
      if (!key) throw new Error("未配置 DAGUA_SKILL_KEY，跳过加密包");
      const buf = readFileSync(path.join(packDir, name));
      const skills = decryptPack(buf, key);
      result.packs.push({ name, count: skills.length });
      for (const skill of skills) {
        result.skills.push({
          id: skill.id,
          stage: skill.stage ?? "custom",
          stageLabel: skill.stage ?? "自定义",
          label: skill.label ?? skill.id,
          isDefault: false,
          source: "pack",
          prompt: skill.prompt,
        });
      }
    } catch (error) {
      result.packs.push({ name, count: 0, error: error instanceof Error ? error.message : String(error) });
    }
  }
  return result;
}

function resolvePrompt(repoRoot: string, id: string): string | null {
  for (const rule of PROMPT_FILE_BY_PREFIX) {
    const hit = typeof rule.prefix === "string" ? id === rule.prefix : rule.prefix.test(id);
    if (!hit) continue;
    const file = path.join(repoRoot, rule.file);
    if (existsSync(file)) return readFileSync(file, "utf8");
  }
  return null;
}

export interface ResolvedSkill {
  id: string;
  label: string;
  stage?: string;
  source: "builtin" | "pack";
  prompt: string;
}

/** 统一解析技能正文（加密包优先，其次内置 → packages/prompts）。 */
export function resolveSkill(repoRoot: string, dataDir: string, id: string): ResolvedSkill | null {
  const packDir = path.join(dataDir, "skill-packs");
  const packed = loadPacks(packDir).skills.find(skill => skill.id === id);
  if (packed) return { id, label: packed.label, stage: packed.stage, source: "pack", prompt: packed.prompt };
  const builtinSkill = buildBuiltinSkills().find(entry => entry.id === id);
  if (!builtinSkill) return null;
  return { id, label: builtinSkill.label, stage: builtinSkill.stage, source: "builtin", prompt: resolvePrompt(repoRoot, id) ?? "" };
}

export function registerSkills(app: FastifyInstance, options: { repoRoot: string; dataDir: string }): void {
  const packDir = path.join(options.dataDir, "skill-packs");
  const builtin = buildBuiltinSkills();

  app.get("/api/skills", async () => {
    const packs = loadPacks(packDir);
    const packById = new Map(packs.skills.map(skill => [skill.id, skill]));
    const stages = STAGES.map(stage => ({
      key: stage.key,
      label: stage.label,
      defaultSkill: stage.defaultSkill,
      skills: stage.skills.map(id => {
        const builtinSkill = builtin.find(entry => entry.id === id);
        const source: "builtin" | "pack" = packById.has(id) ? "pack" : "builtin";
        return { id, label: builtinSkill?.label ?? skillLabel(id), isDefault: id === stage.defaultSkill, source };
      }),
    }));
    // 包中未挂到标准阶段的技能单列
    const extra = packs.skills.filter(skill => !STAGES.some(stage => stage.skills.includes(skill.id)))
      .map(skill => ({ id: skill.id, stage: skill.stage, stageLabel: skill.stageLabel, label: skill.label, isDefault: false, source: "pack" as const }));
    return { stages, extraSkills: extra, packs: packs.packs, total: builtin.length + packs.skills.length };
  });

  app.get("/api/skills/packs", async () => loadPacks(packDir).packs);
  app.post<{ Body: { name?: unknown; dataBase64?: unknown } }>("/api/skills/packs/import", async (request, reply) => {
    const key = readKey();
    if (!key) return reply.code(400).send({ error: "未配置 DAGUA_SKILL_KEY（服务端环境变量，32 字节 hex），无法解密技能包" });
    const rawName = typeof request.body?.name === "string" ? request.body.name : "";
    const dataBase64 = typeof request.body?.dataBase64 === "string" ? request.body.dataBase64 : "";
    if (!dataBase64) return reply.code(400).send({ error: "dataBase64 不能为空" });
    const safe = (rawName || `pack-${Date.now()}`).replace(/[^\w.\-]+/g, "_").replace(/\.pack$/i, "");
    const fileName = `${safe}.pack`;
    let buf: Buffer;
    try {
      buf = Buffer.from(dataBase64, "base64");
    } catch {
      return reply.code(400).send({ error: "base64 解析失败" });
    }
    let skills: PackSkill[];
    try {
      skills = decryptPack(buf, key);
    } catch (error) {
      return reply.code(400).send({ error: `技能包解密失败：${error instanceof Error ? error.message : String(error)}` });
    }
    if (!existsSync(packDir)) mkdirSync(packDir, { recursive: true });
    writeFileSync(path.join(packDir, fileName), buf);
    return { ok: true, name: fileName, count: skills.length, packs: loadPacks(packDir).packs };
  });

  app.post<{ Body: { name?: unknown; skills?: unknown } }>("/api/skills/packs/export", async (request, reply) => {
    const key = readKey();
    if (!key) return reply.code(400).send({ error: "未配置 DAGUA_SKILL_KEY（服务端环境变量，32 字节 hex），无法加密技能包" });
    const list = Array.isArray(request.body?.skills) ? (request.body.skills as PackSkill[]) : null;
    if (!list || list.length === 0) return reply.code(400).send({ error: "skills 必须是非空数组" });
    const rawName = typeof request.body?.name === "string" ? request.body.name : "";
    const safe = (rawName || `pack-${Date.now()}`).replace(/[^\w.\-]+/g, "_").replace(/\.pack$/i, "");
    const fileName = `${safe}.pack`;
    if (!existsSync(packDir)) mkdirSync(packDir, { recursive: true });
    const buf = encryptPack(list, key);
    writeFileSync(path.join(packDir, fileName), buf);
    return { ok: true, name: fileName, count: list.length, dataBase64: buf.toString("base64"), packs: loadPacks(packDir).packs };
  });

  app.delete<{ Params: { name: string } }>("/api/skills/packs/:name", async (request, reply) => {
    const safe = request.params.name.replace(/[^\w.\-]+/g, "_");
    const target = path.join(packDir, safe.toLowerCase().endsWith(".pack") ? safe : `${safe}.pack`);
    if (!existsSync(target)) return reply.code(404).send({ error: "技能包不存在" });
    unlinkSync(target);
    return { ok: true, packs: loadPacks(packDir).packs };
  });

  app.get("/api/skills/:id", async (request, reply) => {
    const { id } = request.params as { id: string };
    const packs = loadPacks(packDir);
    const packed = packs.skills.find(skill => skill.id === id);
    if (packed) return { id, stage: packed.stage, label: packed.label, source: "pack", prompt: packed.prompt };
    const builtinSkill = builtin.find(entry => entry.id === id);
    if (!builtinSkill) return reply.code(404).send({ error: "skill not found" });
    const body = resolvePrompt(options.repoRoot, id);
    return {
      id,
      stage: builtinSkill.stage,
      stageLabel: builtinSkill.stageLabel,
      label: builtinSkill.label,
      source: "builtin",
      prompt: body ?? `（技能 ${id}：${builtinSkill.label}——尚未绑定提示词正文，可放入 packages/prompts 或加密包后生效。）`,
    };
  });
}
