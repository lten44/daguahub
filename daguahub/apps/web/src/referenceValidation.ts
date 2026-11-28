import type { GenerationMode } from "./types";

/** Validate the media this UI actually submits, before an expensive generation. */
export function referenceIssue(mode: GenerationMode, modelId: string, prompt: string,
  refs: { images: string[]; videos: string[]; audios: string[] }): string | undefined {
  const limits = mode === "ref2v" ? [9, 3, 3] : mode === "i2i" ? [modelId.startsWith("qwen") ? 3 : 1, 0, 0] :
    mode === "i2v" ? [1, 0, 0] : mode === "cover" ? [0, 0, 1] : [0, 0, 0];
  const groups = [refs.images, refs.videos, refs.audios]; const labels = ["图片", "视频", "音频"];
  for (let i = 0; i < groups.length; i++) if (groups[i].length > limits[i])
    return limits[i] ? `当前方式最多使用 ${limits[i]} 个${labels[i]}参考，已选 ${groups[i].length} 个；请移除多余引用。` :
      `当前方式不使用${labels[i]}参考，请切换生成方式或解除对应引用。`;
  if (modelId === "h3-audio-drive" && refs.audios.length === 0)
    return "H3 对白驱动需要一条参考音频；请连接配音、上传音频，或在台词输入框生成配音后再运行。";
  const counts = { Picture: refs.images.length, Video: refs.videos.length, Audio: refs.audios.length };
  for (const match of prompt.matchAll(/@(图片|视频|音频)\s*(\d+)|<(Picture|Video|Audio)\s+(\d+)>/g)) {
    const kind = match[3] ?? ({ 图片: "Picture", 视频: "Video", 音频: "Audio" }[match[1]]);
    const count = kind === "Picture" ? counts.Picture : kind === "Video" ? counts.Video : counts.Audio;
    const ordinal = Number(match[4] ?? match[2]);
    if (!Number.isSafeInteger(ordinal) || ordinal < 1 || ordinal > count)
      return `提示词引用 ${kind} ${ordinal}，但实际只选了 ${count} 个对应素材；请修正编号。`;
  }
}
