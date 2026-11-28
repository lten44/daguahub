import type { AssetKind, AssetSlot, AssetSlotKey } from "@daguahub/core";

/**
 * 资产中枢的槽位定义（唯一事实来源）。
 *
 * 为什么固定槽位：短剧跨镜一致性靠「同一张卡、同一套视角」。槽位一旦随卡片自由
 * 增删，生成侧就不知道该拿哪张图当参考、剪辑台也不知道缺哪一张。所以槽位按 kind
 * 固定：人物 5 视角、场景 4 角度 + 上帝视角、道具 2 张、其它 1 张。
 */
export interface SlotDef {
  key: AssetSlotKey;
  label: string;
  /** 生成提示词里的视角描述，串到卡片提示词后面。 */
  view: string;
}

export const CHARACTER_SLOTS: SlotDef[] = [
  { key: "front", label: "正面", view: "full body, front view, facing camera, neutral pose" },
  { key: "three_quarter", label: "3/4 侧", view: "full body, three-quarter view" },
  { key: "side", label: "侧面", view: "full body, side profile view" },
  { key: "back", label: "背面", view: "full body, back view" },
  { key: "face", label: "面部特写", view: "close-up portrait, face detail, sharp eyes" },
];

export const SCENE_SLOTS: SlotDef[] = [
  { key: "angle_front", label: "正面", view: "wide establishing shot, front view" },
  { key: "angle_left", label: "左侧", view: "wide shot from the left side" },
  { key: "angle_right", label: "右侧", view: "wide shot from the right side" },
  { key: "angle_back", label: "背面", view: "wide shot from behind, reverse angle" },
  { key: "god", label: "上帝视角", view: "top-down bird's-eye view, overhead shot" },
];

export const PROP_SLOTS: SlotDef[] = [
  { key: "hero", label: "主体", view: "product shot, hero angle" },
  { key: "detail", label: "细节", view: "macro detail shot, texture close-up" },
];

export const OTHER_SLOTS: SlotDef[] = [{ key: "main", label: "主图", view: "" }];

export const ASSET_KINDS: AssetKind[] = ["character", "scene", "prop", "other"];

export function isAssetKind(value: unknown): value is AssetKind {
  return typeof value === "string" && (ASSET_KINDS as string[]).includes(value);
}

export function slotDefsFor(kind: AssetKind): SlotDef[] {
  switch (kind) {
    case "character":
      return CHARACTER_SLOTS;
    case "scene":
      return SCENE_SLOTS;
    case "prop":
      return PROP_SLOTS;
    default:
      return OTHER_SLOTS;
  }
}

/** 新建卡片时的空槽位集合（全部 draft、无图）。 */
export function defaultSlots(kind: AssetKind): AssetSlot[] {
  return slotDefsFor(kind).map(def => ({ key: def.key, label: def.label, url: "", status: "draft" }));
}

export function isSlotKeyOf(kind: AssetKind, key: unknown): key is AssetSlotKey {
  return typeof key === "string" && slotDefsFor(kind).some(def => def.key === key);
}

/**
 * 把客户端传来的槽位数组收敛成「按定义顺序、只留合法键、缺的补空」。
 * 这样即使前端传了乱序/多余/缺失，落库永远是完整且顺序稳定的。
 */
export function normalizeSlots(kind: AssetKind, incoming: unknown): AssetSlot[] {
  const list = Array.isArray(incoming) ? (incoming as AssetSlot[]) : [];
  const byKey = new Map<string, AssetSlot>();
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const key = String((item as AssetSlot).key ?? "");
    if (!isSlotKeyOf(kind, key)) continue;
    byKey.set(key, { ...(item as AssetSlot), key: key as AssetSlotKey });
  }
  return slotDefsFor(kind).map(def => {
    const found = byKey.get(def.key);
    if (!found) return { key: def.key, label: def.label, url: "", status: "draft" as const };
    return {
      key: def.key,
      label: def.label,
      url: String(found.url ?? ""),
      status: found.status === "approved" || found.status === "locked" ? found.status : "draft",
      jobId: found.jobId ?? null,
      seed: typeof found.seed === "number" ? found.seed : null,
      prompt: typeof found.prompt === "string" ? found.prompt : "",
      versions: Array.isArray(found.versions) ? found.versions.slice(0, 5) : [],
      updatedAt: typeof found.updatedAt === "number" ? found.updatedAt : null,
    };
  });
}

/** 封面：指定槽优先，否则第一个有图的槽，再否则空。 */
export function coverUrlOf(card: { coverSlot?: string | null; slots: AssetSlot[] }): string {
  if (card.coverSlot) {
    const hit = card.slots.find(slot => slot.key === card.coverSlot && slot.url);
    if (hit) return hit.url;
  }
  return card.slots.find(slot => slot.url)?.url ?? "";
}
