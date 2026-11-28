import type { DirectorConfig, DirectorShot } from "./director.js";
import { directorStylePresets } from "./directorPrompts.js";
import { directorBlockingForShot } from "./directorBlocking.js";

export const directorReferenceWorkflows = [
  { id: "qwen-standard", name: "Qwen 2.1 Pro · 20 步" },
  { id: "qwen-turbo", name: "Qwen 2.1 Fast · 8 步" },
  { id: "moss-4step", name: "MOSS SFT · 4 步" },
  { id: "moss-8step", name: "MOSS SFT · 8 步" },
  { id: "moss-15step", name: "MOSS Turbo · 15 步" },
  { id: "moss-50step", name: "MOSS SFT · 50 步" },
  { id: "moss-int8-8step", name: "MOSS INT8 · 8 步" },
  { id: "minimax-image-text", name: "MiniMax H3 Image · 6 步 · 1024 方图" },
] as const;
export const directorReferenceWorkflowIds = directorReferenceWorkflows.map(item => item.id);
export const directorImageModels = [
  { id: "qwen21-edit", name: "Qwen 2.1 Edit · 1–3 张参考图", maxReferences: 3 },
  { id: "moss-edit", name: "MOSS Edit · 1 张参考图", maxReferences: 1 },
] as const;

/** One ordered, deduplicated binding list is used by both the request and its UI preview. */
export function directorImagePlan(config: DirectorConfig, shot: DirectorShot) {
  const cast = config.cast.filter(item => (shot.characters === undefined || shot.characters.includes(item.id)) && item.id !== "narrator" && item.name !== "旁白");
  const scene = config.scenes?.find(item => item.id === shot.sceneId);
  const bindings = [
    ...cast.flatMap(item => item.images.map(url => ({ url, role: "identity" as const, label: `角色“${item.name}”的身份与服装参考，固定脸型、族裔、发色和衣着` }))),
    ...(shot.useSceneReference === false ? [] : [
      ...(scene?.images ?? []).map(url => ({ url, role: "scene" as const, label: `场景“${scene?.name}”的空间与光线参考` })),
      ...config.sceneImages.map(url => ({ url, role: "scene" as const, label: "通用场景的空间与光线参考" })),
    ]),
    ...(shot.refs ?? []).map(url => ({ url, role: "action" as const, label: "动作与构图参考，保留指定姿势、接触面的朝向、承托关系和空间比例；人物身份与服装仍以角色照片为准" })),
  ];
  const references = [...new Set(bindings.map(item => item.url))].map(url => ({ url, label: bindings.filter(item => item.url === url).map(item => item.label).join("；") }));
  const model = directorImageModels.find(item => item.id === config.imageEditModel) ?? directorImageModels[0];
  const error = shot.promptNeedsSync ? `镜 ${shot.index} 的角色或场景设定已变更，请先同步提示词，或手动核对后确认。` :
    references.length > model.maxReferences ? `镜 ${shot.index}：${model.name}，超过 ${model.maxReferences} 张上限，当前有 ${references.length} 张；请精简参考或选择支持多图的模型。` :
    !references.length && config.imageWorkflow === "minimax-image-text" && (config.width !== 1024 || config.height !== 1024) ? `镜 ${shot.index} 无参考图，MiniMax 文生图需要 1024 方图；请更换无参考图模型或绑定参考。` : "";
  const identities = cast.map(item => `${item.name}: ${item.description}`).join("\n");
  const blocking = directorBlockingForShot(shot, cast);
  const prompt = [
    `全片唯一画风（优先于镜头中的其他风格描述）：${config.style.trim() || directorStylePresets[0].prompt}`,
    `当前角色设定（外貌唯一依据，优先于旧镜头描述中的族裔、发色、衣着）：\n${identities || "无主要角色"}`,
    scene?.description ? `场景固定空间与光线：${scene.description}` : "",
    blocking ? `人物站位与视线（优先于其他构图描述）：${blocking}` : "",
    shot.continuity ? `连续组：${shot.continuity}` : "",
    `参考图与角色对应：\n${references.map((item, i) => `<Picture ${i + 1}>：${item.label}。`).join("\n")}`,
    `当前镜头画面（只取本镜动作、机位与构图，人物外貌以上述当前角色设定为准）：${shot.promptImage || shot.action || ""}`,
    shot.staging?.trim() ? `本镜空间锚点（位置、相对尺度、接触面与门窗状态，优先于场景底图的动态状态）：${shot.staging.trim()}` : "",
    "按当前镜头和动作参考构图：角色图只锁定外观，不照抄角色图的站姿、背景或边框；场景图约束空间与光线；动作图保留指定姿态、接触面的朝向与承托关系，不继承动作图的人脸和服装。只画当前单一时刻，不拼贴动作前后状态。只有出场角色，人物年龄与体型遵守角色设定，比例关系按镜头动作。无字幕、文字、标识、水印。",
  ].filter(Boolean).join("\n");
  return { references, modelId: references.length ? model.id : undefined, workflowId: references.length ? undefined : config.imageWorkflow, prompt, error };
}
