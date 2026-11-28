// 云端模型（网络 API）的类型与内置模板。
//
// 为什么单独一套：本地 ComfyUI 走「工作流 JSON + 队列」，云端走「HTTP 请求 + 轮询」，
// 两套执行模型差别太大，硬塞进 /api/generate 会把那 400 行核心逻辑搅成浆糊。
// 这里给出独立的提交/轮询通道，前端 api 层做一个适配器，对画布暴露同样的 JobSnapshot。
//
// 约定：模型 id 对外一律是 `cloud:<providerId>:<modelId>`，带前缀就能一眼看出走哪条路。

export type CloudKind = "image" | "video";

/** 各家接口的"说话方式"，一种协议一个实现，新增厂商优先复用已有协议。 */
export type CloudProtocol =
  /** OpenAI 兼容：POST {base}/images/generations，同步返回 b64_json 或 url。 */
  | "openai-images"
  /** OpenAI 兼容改图：POST {base}/images/edits（multipart），同步返回。 */
  | "openai-images-edit"
  /** 火山方舟视频：POST {base}/contents/generations/tasks，异步任务，轮询取 video_url。 */
  | "ark-video";

export interface CloudModelConfig {
  /** 厂商侧模型名，原样发给远端（如 gpt-image-1、doubao-seedance-1-0-pro）。 */
  id: string;
  label: string;
  kind: CloudKind;
  protocol: CloudProtocol;
  /** 该模型的默认参数：size / steps / duration / fps 等，按协议解释，可被请求覆盖。 */
  params?: Record<string, unknown>;
}

export interface CloudProviderConfig {
  /** 本地唯一 id，只用于拼 `cloud:<id>:<model>`，改了等于换 provider。 */
  id: string;
  name: string;
  baseUrl: string;
  apiKey?: string;
  enabled: boolean;
  models: CloudModelConfig[];
}

export interface CloudProviderTemplate {
  id: string;
  name: string;
  baseUrl: string;
  /** 申请 key 的入口，配置页直接显示给用户。 */
  docs?: string;
  hint?: string;
  models: CloudModelConfig[];
}

/** 内置模板：配置页一键填好 baseUrl 与模型清单，用户只需要贴 key。 */
export const CLOUD_TEMPLATES: CloudProviderTemplate[] = [
  {
    id: "openai",
    name: "OpenAI",
    baseUrl: "https://api.openai.com/v1",
    docs: "https://platform.openai.com/api-keys",
    hint: "gpt-image-1 按张计费；dall-e-3 更便宜但只出 1 张。",
    models: [
      { id: "gpt-image-1", label: "GPT Image 1", kind: "image", protocol: "openai-images", params: { size: "1024x1024" } },
      { id: "dall-e-3", label: "DALL·E 3", kind: "image", protocol: "openai-images", params: { size: "1024x1024" } },
    ],
  },
  {
    id: "ark",
    name: "火山方舟（豆包）",
    baseUrl: "https://ark.cn-beijing.volces.com/api/v3",
    docs: "https://console.volcengine.com/ark",
    hint: "视频走异步任务，出片要 1–5 分钟；模型名要填方舟里的接入点或模型 ID。",
    models: [
      {
        id: "doubao-seedance-1-0-pro-250528",
        label: "豆包 Seedance Pro（视频）",
        kind: "video",
        protocol: "ark-video",
        params: { duration: 5, ratio: "16:9" },
      },
      { id: "doubao-seedream-3-0-t2i-250415", label: "豆包 Seedream 3.0（图片）", kind: "image", protocol: "openai-images", params: { size: "1024x1024" } },
    ],
  },
  {
    id: "siliconflow",
    name: "硅基流动 SiliconFlow",
    baseUrl: "https://api.siliconflow.cn/v1",
    docs: "https://cloud.siliconflow.cn/account/ak",
    hint: "国内直连、按张计费，适合先跑通链路。",
    models: [
      { id: "Kwai-Kolors/Kolors", label: "Kolors（图片）", kind: "image", protocol: "openai-images", params: { image_size: "1024x1024" } },
    ],
  },
  {
    id: "custom",
    name: "自定义（OpenAI 兼容）",
    baseUrl: "https://",
    hint: "任何 OpenAI 兼容的图片接口都行：填 baseUrl（到 /v1 为止）、key、模型名。",
    models: [
      { id: "", label: "自定义图片模型", kind: "image", protocol: "openai-images" },
    ],
  },
];

/** 对外模型 id：`cloud:<provider>:<model>`。 */
export function cloudModelKey(providerId: string, modelId: string): string {
  return `cloud:${providerId}:${modelId}`;
}

/** 解析 `cloud:<provider>:<model>`；不是云端 id 返回 null。 */
export function parseCloudModelKey(value: string): { providerId: string; modelId: string } | null {
  if (!value.startsWith("cloud:")) return null;
  const rest = value.slice("cloud:".length);
  const sep = rest.indexOf(":");
  if (sep <= 0) return null;
  return { providerId: rest.slice(0, sep), modelId: rest.slice(sep + 1) };
}
