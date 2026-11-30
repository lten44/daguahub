/** 制作台七环节的单一事实来源：首页动线、制作台分段都从这里取，避免两处各写一套。
 *
 * required=true 的是「一条片子必须走的环节」；required=false 的是可选增强（分集、配音），
 * 默认折进「更多」，需要时再展开——小白第一次进来不会被七个按钮吓到。
 */
export type ProductionStepKey = "script" | "episodes" | "board" | "director" | "cast" | "voice" | "cut";

export interface ProductionStep {
  key: ProductionStepKey;
  step: string;
  label: string;
  detail: string;
  hint: string;
  required: boolean;
}

export const PRODUCTION_STEPS: ProductionStep[] = [
  { key: "script", step: "①", label: "剧本", detail: "选题 · 大纲 · 剧本", required: true, hint: "选题、大纲与剧本；27 个技能阶段都在这里，从哪一步开始都行。" },
  { key: "episodes", step: "②", label: "分集", detail: "拆集 · 定结构", required: false, hint: "把剧本拆成分集，一集一段，后续分镜按集生成。" },
  { key: "board", step: "③", label: "分镜板", detail: "排镜头 · 看顺序", required: true, hint: "分镜板按集排出镜头顺序，可拖拽调整与预览。" },
  { key: "director", step: "④", label: "导演台", detail: "角色 · 分镜画面 · 视频", required: true, hint: "导演台做真正的分镜制作：项目与角色 → 分镜画面 → 视频与成片。" },
  { key: "cast", step: "⑤", label: "资产定妆", detail: "人物 · 场景 · 道具", required: true, hint: "人物卡、场景卡、道具卡一次定妆，全片复用，可一键补齐多视图。" },
  { key: "voice", step: "⑥", label: "配音", detail: "对白 · 旁白 · 配乐", required: false, hint: "对白、旁白与配乐；参考音色可复用，试听后回导演台合成。" },
  { key: "cut", step: "⑦", label: "出片", detail: "时间线 · 字幕 · 导出", required: true, hint: "时间线剪辑：裁剪、变速、转场、字幕与导出成片。" },
];

export const REQUIRED_STEPS = PRODUCTION_STEPS.filter(step => step.required);
export const OPTIONAL_STEPS = PRODUCTION_STEPS.filter(step => !step.required);

export function findStep(key: ProductionStepKey): ProductionStep {
  return PRODUCTION_STEPS.find(step => step.key === key) ?? PRODUCTION_STEPS[0];
}
