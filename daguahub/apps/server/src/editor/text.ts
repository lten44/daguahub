import fs from "node:fs";
import path from "node:path";
import type { EditorClip, EditorDoc, EditorTextStyle } from "@daguahub/core";

/**
 * 文字与字幕烧录（纯函数层，不调 ffmpeg）：
 * 把文字轨/字幕轨上的片段编译成一串 drawtext 滤镜参数。
 * 用 textfile= 而不是 text=，中文、引号、逗号、冒号都不需要再做多层转义。
 *
 * 换行：drawtext 自己不会折行，一行太长会被画面裁掉，
 * 所以这里按「估算字宽」先把文本切成多行，再逐行发一个 drawtext 垂直堆叠。
 */

/** 字体候选：便携根 fonts/ 优先（分发时随包带一个），再按 Windows/macOS/Linux 常见路径找。 */
export function fontCandidates(root = (process.env.DAGUAHUB_ROOT ?? "").trim()): string[] {
  const portable = root ? [`${root}/fonts/simhei.ttf`, `${root}/fonts/msyh.ttc`].map(p => p.replace(/\\/g, "/")) : [];
  return [
    ...portable,
    "C:/Windows/Fonts/simhei.ttf",
    "C:/Windows/Fonts/msyh.ttc",
    "C:/Windows/Fonts/msyhbd.ttc",
    "C:/Windows/Fonts/arial.ttf",
    "/System/Library/Fonts/PingFang.ttc",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
  ];
}

export const FONT_CANDIDATES = fontCandidates();

export function resolveFontFile(exists: (p: string) => boolean = fs.existsSync, override = process.env.DAGUAHUB_FONT): string | null {
  if (override && exists(override)) return override;
  for (const candidate of fontCandidates()) {
    if (exists(candidate)) return candidate;
  }
  return null;
}

/**
 * ffmpeg 滤镜参数里要转义，且 **冒号要转义两层**：
 * 先过滤镜图解析（`:` 是滤镜分隔），再过滤镜参数解析（`:` 是选项分隔），
 * 单层 `\:` 会在第一层被还原成 `:`，第二层就把值截断（实测报 "No option name near '/Windows/…"）。
 * 中文路径里的反斜杠同样要翻倍，所以我们统一把路径写成正斜杠。
 */
export function escapeFilterValue(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/:/g, "\\\\:")
    .replace(/([';\[\]])/g, "\\$1");
}

export interface TextStyleInput {
  fps: number;
  width: number;
  height: number;
  fontFile: string;
  /** 每段文字的第 n 行落到哪个临时文件；由调用方负责清理。 */
  textFileOf: (clip: EditorClip, line: number) => string;
}

/** 按位置算字号与基线：底部留 8% 边距，顶部同理，中部居中。 */
export function positionOf(style: EditorTextStyle | undefined, height: number) {
  const size = style?.size && style.size > 0 ? Math.round(style.size) : Math.round(height * 0.045);
  const margin = Math.round(height * 0.08);
  const position = style?.position ?? "bottom";
  const y = position === "top" ? `${margin}` : position === "middle" ? "(h-text_h)/2" : `h-text_h-${margin}`;
  return { size, y, margin, position };
}

/** 左右安全边距：字幕最多占画面宽度的 88%，两侧各留 6%。 */
export const SAFE_WIDTH_RATIO = 0.88;
/** 行高倍数：1.25 倍字号，中文阅读节奏舒服又不至于太散。 */
export const LINE_HEIGHT_RATIO = 1.25;

/** 全角字符（中日韩、全角标点、韩文）按 1 em 计，其余按 0.55 em（等宽近似）。 */
export function isWideChar(char: string): boolean {
  const code = char.codePointAt(0) ?? 0;
  if (code >= 0x1100 && code <= 0x115f) return true;
  if (code >= 0x2e80 && code <= 0x303e) return true;
  if (code >= 0x3041 && code <= 0x33ff) return true;
  if (code >= 0x3400 && code <= 0x4dbf) return true;
  if (code >= 0x4e00 && code <= 0x9fff) return true;
  if (code >= 0xa000 && code <= 0xa4cf) return true;
  if (code >= 0xac00 && code <= 0xd7a3) return true;
  if (code >= 0xf900 && code <= 0xfaff) return true;
  if (code >= 0xfe30 && code <= 0xfe6f) return true;
  if (code >= 0xff00 && code <= 0xff60) return true;
  if (code >= 0xffe0 && code <= 0xffe6) return true;
  if (code >= 0x20000 && code <= 0x3fffd) return true;
  return false;
}

/** 估算一行文字的像素宽度（原样返回 em 值，乘字号即像素）。 */
export function textWidthEm(text: string): number {
  let em = 0;
  for (const char of text) em += isWideChar(char) ? 1 : 0.55;
  return em;
}

export interface WrapOptions {
  fontSize: number;
  /** 可用的水平像素宽度。 */
  maxWidth: number;
  /** 最多几行；0 表示不限制（不丢字）。 */
  maxLines?: number;
}

/**
 * 按估算字宽折行：先尊重原文里的换行，再对每个段落做贪心换行。
 * 英文字母串优先在空格处断；中文按字逐个断。**不丢字**，只有显式给 maxLines 时才截断并加省略号。
 */
export function wrapTextLines(text: string, options: WrapOptions): string[] {
  const fontSize = options.fontSize > 0 ? options.fontSize : 16;
  const budget = Math.max(1, options.maxWidth / fontSize);
  const paragraphs = text.replace(/\r\n/g, "\n").split("\n");
  const lines: string[] = [];
  for (const paragraph of paragraphs) {
    const trimmed = paragraph.replace(/\s+$/, "");
    if (trimmed.length === 0) {
      lines.push("");
      continue;
    }
    let current = "";
    let width = 0;
    const flush = () => {
      if (current.length > 0) {
        lines.push(current);
        current = "";
        width = 0;
      }
    };
    for (const char of trimmed) {
      const charWidth = isWideChar(char) ? 1 : 0.55;
      if (width + charWidth > budget && current.length > 0) {
        // 英文单词尽量整词换行：回退到最后一个空格之后。
        const space = current.lastIndexOf(" ");
        if (space > 0 && char !== " " && !isWideChar(current[current.length - 1] ?? "")) {
          const head = current.slice(0, space);
          const tail = current.slice(space + 1);
          lines.push(head);
          current = tail;
          width = textWidthEm(current);
        } else {
          flush();
        }
      }
      current += char;
      width += charWidth;
    }
    flush();
  }
  const cleaned = lines.map(line => line.trim()).filter((line, index, all) => !(line.length === 0 && (index === 0 || index === all.length - 1)));
  const result = cleaned.length > 0 ? cleaned : [""];
  const limit = options.maxLines ?? 0;
  if (limit > 0 && result.length > limit) {
    const head = result.slice(0, limit);
    head[limit - 1] = `${head[limit - 1]}…`;
    return head;
  }
  return result;
}

/** 逐行算 y：底部向上堆叠，顶部向下堆叠，中部整体居中。 */
export function linePositions(lines: number, input: { height: number; fontSize: number; style?: EditorTextStyle }): string[] {
  const { height, fontSize } = input;
  const lineHeight = Math.round(fontSize * LINE_HEIGHT_RATIO);
  const margin = Math.round(height * 0.08);
  const position = input.style?.position ?? "bottom";
  if (position === "top") {
    return Array.from({ length: lines }, (_, index) => `${margin + index * lineHeight}`);
  }
  if (position === "middle") {
    const block = lines * lineHeight;
    const top = Math.round((height - block) / 2);
    return Array.from({ length: lines }, (_, index) => `${top + index * lineHeight}`);
  }
  // bottom：最后一行贴住底边距，往上依次抬升。
  return Array.from({ length: lines }, (_, index) => `h-text_h-${margin + (lines - 1 - index) * lineHeight}`);
}

/**
 * 编译一段文字：先折行，再逐行发一个 drawtext。
 * enable 用 between(t,起,止)，时间按帧换算成秒；返回的字符串可直接拼进 filter_complex。
 */
export function drawtextFiltersFor(clip: EditorClip, input: TextStyleInput): string[] {
  const { size } = positionOf(clip.textStyle, input.height);
  const start = (clip.start / input.fps).toFixed(3);
  const end = ((clip.start + clip.frames) / input.fps).toFixed(3);
  const color = clip.textStyle?.color && /^[#0-9a-zA-Z]+$/.test(clip.textStyle.color) ? clip.textStyle.color : "white";
  const maxWidth = Math.round(input.width * SAFE_WIDTH_RATIO);
  const lines = wrapTextLines(clip.text ?? "", { fontSize: size, maxWidth });
  const ys = linePositions(lines.length, { height: input.height, fontSize: size, style: clip.textStyle });
  return lines.map((_, index) => {
    const pairs = [
      `fontfile=${escapeFilterValue(input.fontFile)}`,
      `textfile=${escapeFilterValue(input.textFileOf(clip, index))}`,
      `fontsize=${size}`,
      `fontcolor=${color}`,
      "borderw=2",
      "bordercolor=black",
      "x=(w-text_w)/2",
      `y=${ys[index]}`,
      `enable=between(t\\,${start}\\,${end})`,
    ];
    return `drawtext=${pairs.join(":")}`;
  });
}

/** 兼容旧调用：只取第一行的 drawtext（不要用它渲染多行文本）。 */
export function drawtextFor(clip: EditorClip, input: TextStyleInput): string {
  return drawtextFiltersFor(clip, input)[0];
}

/** 文档里所有要烧的文字片段（文字轨 + 字幕轨），按起点排序。 */
export function textClips(doc: EditorDoc): EditorClip[] {
  return doc.tracks
    .filter(track => track.kind === "text" || track.kind === "subtitle")
    .flatMap(track => track.clips)
    .filter(clip => (clip.text ?? "").trim().length > 0)
    .sort((a, b) => a.start - b.start);
}

/** 把文字片段逐行写成临时 txt，返回滤镜链（无文字时返回空数组）。 */
export function buildTextFilters(doc: EditorDoc, input: TextStyleInput & { writeText: (file: string, text: string) => void }): string[] {
  const clips = textClips(doc);
  if (clips.length === 0) return [];
  const chains: string[] = [];
  for (const clip of clips) {
    const { size } = positionOf(clip.textStyle, input.height);
    const lines = wrapTextLines(clip.text ?? "", { fontSize: size, maxWidth: Math.round(input.width * SAFE_WIDTH_RATIO) });
    lines.forEach((line, index) => input.writeText(input.textFileOf(clip, index), line));
    chains.push(...drawtextFiltersFor(clip, input));
  }
  return chains;
}

export function textTempFile(tempDir: string, clipId: string): string {
  // 统一正斜杠：ffmpeg 滤镜里反斜杠还要再转义一层，没必要给自己找麻烦。
  return path.join(tempDir, `text-${clipId.replace(/[^\w-]/g, "_")}.txt`).replace(/\\/g, "/");
}
