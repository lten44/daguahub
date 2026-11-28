import path from "node:path";
import type { EditorClip, EditorDoc } from "@daguahub/core";
import { resolveUrlToFile, type EditorMediaOptions } from "./media.js";
import { buildTextFilters, textTempFile } from "./text.js";

/**
 * ffmpeg 参数拼装：把时间线（片段 / 变速 / 倒放 / 转场 / 交叉淡化 / 字幕）翻译成一条 filter_complex。
 * 这里只有纯计算，不碰进程、不碰数据库——出片任务本身在 render.ts。
 */

export const IMAGE_EXT = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp"]);

/** 变速范围与编辑器一致（0.25–4），越界按边界夹取而不是报错。 */
export function clipSpeed(clip: EditorClip): number {
  const raw = clip.speed;
  if (typeof raw !== "number" || !Number.isFinite(raw)) return 1;
  return Math.min(4, Math.max(0.25, raw));
}

/** ffmpeg 的 atempo 每级只吃 0.5–2，超出就串级。 */
export function atempoChain(speed: number): string[] {
  const steps: string[] = [];
  let rest = speed;
  while (rest > 2) {
    steps.push("atempo=2");
    rest /= 2;
  }
  while (rest < 0.5) {
    steps.push("atempo=0.5");
    rest /= 0.5;
  }
  steps.push(`atempo=${Number(rest.toFixed(4))}`);
  return steps;
}

export function listClips(doc: EditorDoc, clipIds?: string[]): { video: EditorClip[]; audio: EditorClip[] } {
  const videoTrack = doc.tracks.filter(track => track.kind === "video").flatMap(track => track.clips);
  const audioTrack = doc.tracks.filter(track => track.kind === "audio").flatMap(track => track.clips);
  const keep = clipIds && clipIds.length ? new Set(clipIds) : null;
  return {
    video: videoTrack.filter(clip => !keep || keep.has(clip.id)).sort((a, b) => a.start - b.start),
    audio: audioTrack.filter(clip => !keep || keep.has(clip.id)).sort((a, b) => a.start - b.start),
  };
}

export interface TextRenderOptions {
  tempDir: string;
  writeText: (file: string, text: string) => void;
  fontFile: string;
}

/**
 * 依次把每段画面接起来：带 transition 的接缝用 xfade 重叠（重叠时长从总时长里扣掉），
 * 不带的接缝用 concat 硬接。用两两相接而不是一次性 concat，是因为一段片子里可能只有
 * 部分接缝要转场；两种接缝混在一条链里，一次性 concat 表达不了。
 */
export function joinVideo(
  labels: string[],
  durations: number[],
  clips: EditorClip[],
  fps: number,
): { filters: string[]; label: string; duration: number } {
  const filters: string[] = [];
  let current = labels[0];
  let total = durations[0];
  for (let i = 1; i < labels.length; i += 1) {
    const transition = clips[i]?.transition;
    // 转场不能比任一侧更长，否则 ffmpeg 会静默产出错帧。
    const overlap = transition ? Math.min(transition.frames / fps, durations[i - 1], durations[i]) : 0;
    const out = `[j${i}]`;
    if (transition && overlap > 0) {
      const offset = Math.max(0, total - overlap);
      filters.push(`${current}${labels[i]}xfade=transition=${transition.type}:duration=${overlap.toFixed(3)}:offset=${offset.toFixed(3)}${out}`);
      total = total + durations[i] - overlap;
    } else {
      filters.push(`${current}${labels[i]}concat=n=2:v=1:a=0${out}`);
      total += durations[i];
    }
    current = out;
  }
  return { filters, label: current, duration: total };
}

/**
 * 音频接缝与画面对齐：某个音频片段和某个视频片段起点相同，就认为它们是同一段素材，
 * 用那一段的转场时长做交叉淡化。对不上就硬接——宁可听出接缝，也别把没对齐的声音错位淡化。
 */
export function transitionForStart(audioClip: EditorClip, videoClips: EditorClip[]): EditorClip["transition"] {
  const match = videoClips.find(clip => clip.start === audioClip.start);
  return match?.transition;
}

export function joinAudio(
  labels: string[],
  durations: number[],
  audioClips: EditorClip[],
  videoClips: EditorClip[],
  fps: number,
): { filters: string[]; label: string } {
  const filters: string[] = [];
  if (labels.length === 1) return { filters, label: labels[0] };
  let current = labels[0];
  for (let i = 1; i < labels.length; i += 1) {
    const transition = transitionForStart(audioClips[i], videoClips);
    const overlap = transition ? Math.min(transition.frames / fps, durations[i - 1], durations[i]) : 0;
    const out = `[aj${i}]`;
    if (transition && overlap > 0) {
      // 画面用 xfade 叠了 overlap 秒，声音必须同样叠，否则整段声音会提前 overlap 秒。
      filters.push(`${current}${labels[i]}acrossfade=d=${overlap.toFixed(3)}:c1=tri:c2=tri${out}`);
    } else {
      filters.push(`${current}${labels[i]}concat=n=2:v=0:a=1${out}`);
    }
    current = out;
  }
  return { filters, label: current };
}

export function buildArgs(
  doc: EditorDoc,
  clips: { video: EditorClip[]; audio: EditorClip[] },
  options: EditorMediaOptions,
  outFile: string,
  textOptions?: TextRenderOptions,
): { args: string[]; error?: string } {
  const fps = doc.fps || 24;
  // libx264 要求宽高为偶数，避免某些分辨率直接编码失败。
  const width = doc.width % 2 === 0 ? doc.width : doc.width - 1;
  const height = doc.height % 2 === 0 ? doc.height : doc.height - 1;
  const args: string[] = ["-y"];
  const filters: string[] = [];
  let inputIndex = 0;
  const videoLabels: string[] = [];
  const audioLabels: string[] = [];
  const audioUsed: EditorClip[] = [];

  for (const clip of clips.video) {
    const url = clip.source.url;
    const local = url ? resolveUrlToFile(url, options) : null;
    if (!local) return { args, error: `片段 ${clip.id} 的源文件找不到（url=${url ?? "空"}）` };
    const dur = clip.frames / fps;
    const ext = path.extname(local).toLowerCase();
    const isImage = IMAGE_EXT.has(ext);
    const speed = isImage ? 1 : clipSpeed(clip);
    // 变速后输出仍是 frames 帧，源要多吃/少吃 speed 倍。
    const sourceSeconds = isImage ? dur : dur * speed;
    if (isImage) {
      args.push("-loop", "1", "-framerate", String(fps), "-t", dur.toFixed(3), "-i", local);
    } else {
      args.push("-ss", (clip.in / fps).toFixed(3), "-t", sourceSeconds.toFixed(3), "-i", local);
    }
    const chain = [
      `scale=${width}:${height}:force_original_aspect_ratio=decrease`,
      `pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2`,
      "setsar=1",
      `fps=${fps}`,
    ];
    if (clip.reverse) chain.push("reverse");
    if (speed !== 1) chain.push(`setpts=${(1 / speed).toFixed(5)}*PTS`);
    filters.push(`[${inputIndex}:v]${chain.join(",")}[v${inputIndex}]`);
    videoLabels.push(`[v${inputIndex}]`);
    inputIndex += 1;
  }

  if (!videoLabels.length) return { args, error: "视频轨没有可渲染的片段" };

  for (const clip of clips.audio) {
    const url = clip.source.url;
    const local = url ? resolveUrlToFile(url, options) : null;
    if (!local) continue;
    const dur = clip.frames / fps;
    const speed = clipSpeed(clip);
    // 音频跟视频用同一套源区间，变速后用 atempo 拉回输出时长。
    args.push("-ss", (clip.in / fps).toFixed(3), "-t", (dur * speed).toFixed(3), "-i", local);
    const gain = clip.volume === undefined ? 1 : clip.volume;
    const chain = ["aresample=48000", `volume=${gain}`, "aformat=sample_fmts=fltp:channel_layouts=stereo"];
    if (clip.reverse) chain.splice(2, 0, "areverse");
    if (speed !== 1) chain.push(...atempoChain(speed));
    filters.push(`[${inputIndex}:a]${chain.join(",")}[a${inputIndex}]`);
    audioLabels.push(`[a${inputIndex}]`);
    audioUsed.push(clip);
    inputIndex += 1;
  }

  // 拼接：有 transition 的相邻片段用 xfade 重叠，其余照旧 concat。
  const durations = clips.video.map(clip => clip.frames / fps);
  const joined = joinVideo(videoLabels, durations, clips.video, fps);
  filters.push(...joined.filters);
  let videoOut = joined.label;
  // 文字轨/字幕轨：在拼接结果上叠 drawtext，不参与 concat（否则会被当成空画面）。
  if (textOptions?.fontFile) {
    const chains = buildTextFilters(doc, {
      fps,
      width,
      height,
      fontFile: textOptions.fontFile,
      textFileOf: (clip, line) => textTempFile(textOptions.tempDir, line === 0 ? clip.id : `${clip.id}-${line}`),
      writeText: textOptions.writeText,
    });
    if (chains.length > 0) {
      filters.push(`${videoOut}${chains.join(",")}[vtext]`);
      videoOut = "[vtext]";
    }
  }
  const maps = ["-map", videoOut];
  if (audioLabels.length) {
    const audioDurations = audioUsed.map(clip => clip.frames / fps);
    const joinedAudio = joinAudio(audioLabels, audioDurations, audioUsed, clips.video, fps);
    filters.push(...joinedAudio.filters);
    // 只有一段时不需要再包一层 concat，xfade 也要求至少两段。
    const audioOut = joinedAudio.label;
    maps.push("-map", audioOut, "-c:a", "aac", "-b:a", "192k");
  }

  args.push("-filter_complex", filters.join(";"), ...maps, "-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p", "-movflags", "+faststart", outFile);
  return { args };
}
