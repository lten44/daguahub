import type { DirectorShot } from "./director.js";

/** Curated, independently worded adaptation of forest-laoli-h3 v2.1.1.
 * Community heuristics remain suggestions, not model guarantees or project authority.
 */
export const directorGuidanceSource = "forest-laoli-h3 v2.1.1 · DAGUA 适配";
export interface DirectorGuidance { id: string; label: string; hint: string; warning?: string }

const identity: DirectorGuidance = { id: "identity", label: "人物与参考图分工", hint: "角色图提供稳定外貌，动作图提供姿势；本镜使用真实传入的参考编号。" };
const space: DirectorGuidance = { id: "space", label: "空间与状态延续", hint: "写明当前可见背景、持物与开场状态；保留固定布局，门窗与道具按本镜动作变化，不只写‘同参考’。" };
const light: DirectorGuidance = { id: "light", label: "统一光线与画风", hint: "沿用全片媒介、光源方向与色板；不为氛围凭空添加烟雾或改变角色照片。" };
const actingHint = "把情绪写成当前景别看得见的眼神、眉眼、嘴或身体动作，选必要部位，不强制四区同时夸张表演。";
const contactHint = "保持身体、肢体与支撑面连接；明确接触方向、相对尺度和动作前后状态。";

export function directorRulesForShot(shot: Pick<DirectorShot, "action" | "promptVideo" | "characters"> & { camera?: string }): DirectorGuidance[] {
  const text = [shot.promptVideo || shot.action || "", shot.camera || ""].join("\n");
  const rules: DirectorGuidance[] = [identity, space, light];
  if (/(?:紧张|惊讶|震惊|害怕|愤怒|悲伤|压迫感|特写|\b(?:nervous|angry|sad|shocked|surprised|emotion|close-up)\b)/i.test(text)) {
    const visible = /(?:眉|眼|嘴|唇|颌|肩|\b(?:breath|gaze|lids|eyebrows|brows|lips|jaw|shoulders)\b)/i.test(text);
    rules.push({ id: "acting", label: "可见表演", hint: actingHint, ...(!visible ? { warning: "情绪描述较抽象，请补充当前景别可见的眼神或身体变化。" } : {}) });
  }
  if (/(?:不要越轴|禁止越轴|避免越轴|\b(?:do not|don't|avoid)\s+cross(?:ing)?.*axis\b)/i.test(text))
    rules.push({ id: "positive-position", label: "正向描述站位", hint: "明确谁在左、谁在右、各自依靠什么；无走位时位置延续。", warning: "建议将“不要越轴”改成角色左右位置和朝向；原文不会被自动删除。" });
  if (/(?:敲门声|画外.*(?:敲门|脚步)|门外.*敲门|off[- ]screen.*(?:knock|footsteps)|knock.*(?:outside|far side|off[- ]screen))/i.test(text))
    rules.push({ id: "offscreen", label: "画外动作与声音隔离", hint: "画面只写可见反应；画外声源在独立动作音效或环境声中安排。", warning: "若敲门或脚步来自画外，请将声音移到独立音效，画面只保留可见结果。" });
  if (/(?:穿过|伸进|伸入|承托|坐在.*爪|break.*glass|through.*window|sits?.*paw)/i.test(text))
    rules.push({ id: "contact", label: "穿窗与承托关系", hint: contactHint, warning: "此镜涉及穿窗或承托，请重点核对接触面、肢体连接、头爪比例和玻璃初始状态。" });
  if (/(?:全蹲|深蹲|窄缝|门缝.*(?:塞|穿|滑)|crouches? on (?:his|her|their) heels|slides? through (?:the )?(?:gap|slit))/i.test(text))
    rules.push({ id: "complex-motion", label: "复杂姿态单镜验证", hint: "先验证动作起止状态和形变；需要时拆镜，保留剧情意图。", warning: "复杂低姿态或窄缝运动建议先做单镜验证；进度停顿还须检查队列、显存和后台日志。" });
  if ((shot.characters?.filter(id => id !== "narrator").length ?? 0) > 1)
    rules.push({ id: "cast-position", label: "多人身份与位置", hint: "区分每人的服装、位置及动作归属，背景人物简化；不因换位再生成同一角色。" });
  return rules;
}

export function directorWritingGuidance(task: "script" | "references" | "analysis"): string {
  const shared = [
    `内置导演规则来源：${directorGuidanceSource}。以下为适配后的写作指导，不替代用户故事与本工作台字段、时长、声音规则。`,
    "人物参考只描述稳定身份与衣服；空间参考描述具体可见背景、布局、光源方向和色板，不以‘同参考’代替空间描述，动态门窗状态留在镜头。光线写清方向、软硬和落点，材质遵循全片画风；清洁办公室不强加烟雾、香炉或其他新物件。",
  ];
  if (task === "analysis") return [...shared,
    "当前任务是对照参考画面拉片，不是自由改编。区分亲眼可见的姿势、支撑点、人物方位、光线和门窗状态；无法确认的动作先后、身份、声音或运镜明确写无法判断，不凭单帧补故事。",
    "image_prompt 描述一个已观察时刻，video_prompt 只描述截图序列能支持的主要动作与起止状态。只写可见的表演证据，不把抽象心理当作已确认事实。画面提示不写对白、字幕或画外声音，保留真实穿窗等剧情。",
  ].join("\n");
  if (task === "references") return [...shared,
    "现有角色照片与用户已定外观优先，不能因场景气氛重新设计脸型。体型相对变化不是新角色；场景道具的数量和位置须有脚本依据。",
  ].join("\n");
  return [...shared, actingHint, contactHint,
    "优先用可见站位和状态表达约束，例如固定谁在左、谁在右；保持用户要求的否定含义，不能机械删除‘不’或把已破玻璃改回完整。",
    "每镜明确主要动作、动作归属、支撑物及视线落点；根据脚本写清持物、空闲手与必要道具的起始状态及变化，无依据不新增递杯、喝水或其他人的动作。多人镜不无故换位或复制身份；不为所有镜头硬套两人上限或结尾一秒定格。",
    "画外敲门等动作不要安到画内角色身上；画面只写可见反应或物体变化，声音由独立声轨安排。无声展示镜头允许保留，不硬塞对白。",
    "复杂蹲姿、穿窗、承托和窄缝动作保留故事意图，先拆清起始状态、运动与终态；若需拆镜应保持连贯，不用简单禁令改掉剧情。",
  ].join("\n");
}
