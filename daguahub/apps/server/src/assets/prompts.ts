import type { AssetCard, AssetSlot } from "@daguahub/core";

export interface SlotPromptInput {
  name: string;
  note?: string;
  kind: AssetCard["kind"];
  slotKey: string;
  label: string;
}

const CONSISTENCY: Record<string, string> = {
  character: "同一角色设定，脸型、发型、体型与服装保持一致",
  scene: "同一建筑结构与陈设保持一致，不出现人物",
  prop: "同一件道具，材质、颜色与比例保持一致",
  other: "同一主体，外观保持一致",
};

const BACKDROP: Record<string, string> = {
  character: "纯色浅灰背景，柔和影棚布光，写实摄影风格",
  scene: "写实摄影风格，广角镜头，自然光",
  prop: "纯白背景，单件主体清晰，柔和布光",
  other: "简洁背景，主体清晰",
};

const SLOT_CLAUSE: Record<string, string> = {
  // 人物
  front: "正面全身照，人物直视镜头，双臂自然下垂",
  three_quarter: "四分之三侧面全身照，身体略向左侧转，保留面部特征可辨",
  side: "正侧面全身照，轮廓清晰",
  back: "背面全身照，展示后脑与背部服装细节",
  face: "面部特写，五官清晰，中性表情，占满画面",
  // 场景
  angle_front: "正面平视全景，展示主体立面",
  angle_left: "左侧 45 度视角，展示侧面纵深",
  angle_right: "右侧 45 度视角，与左侧构图对称",
  angle_back: "背面视角，展示背面结构",
  god: "上帝视角高空俯视全景，展示整体布局与动线",
  // 道具
  hero: "主体完整入镜，三分之二视角最能体现造型",
  detail: "局部特写，突出材质与做工细节",
  main: "主体完整入镜",
};

/**
 * 槽位提示词：按素材类型 + 具体槽位拼出可复现的结构化描述。
 * 顺序固定为「主体 → 景别/角度 → 一致性锚 → 背景与光」，便于同卡多槽位保持风格统一。
 */
export function buildSlotPrompt(input: SlotPromptInput): string {
  const subject = `「${input.name.trim()}」`;
  const note = input.note?.trim() ? `（${input.note.trim()}）` : "";
  const clause = SLOT_CLAUSE[input.slotKey] ?? input.label;
  const consistency = CONSISTENCY[input.kind] ?? CONSISTENCY.other;
  const backdrop = BACKDROP[input.kind] ?? BACKDROP.other;
  return `${subject}${note} ${clause}。${consistency}。${backdrop}。`;
}

/** 从卡片里挑锚点槽：人物 front、场景 angle_front、道具 hero、其它 main；没有就退首个有图槽。 */
export function pickAnchorSlot(card: Pick<AssetCard, "kind" | "slots">, anchorKeys: string[]): AssetSlot | undefined {
  for (const key of anchorKeys) {
    const hit = card.slots.find(slot => slot.key === key && slot.url);
    if (hit) return hit;
  }
  return card.slots.find(slot => Boolean(slot.url));
}
