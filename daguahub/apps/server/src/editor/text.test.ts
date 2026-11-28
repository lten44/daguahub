import { describe, it, expect } from "vitest";
import type { EditorClip, EditorDoc } from "@daguahub/core";
import {
  buildTextFilters,
  drawtextFiltersFor,
  drawtextFor,
  escapeFilterValue,
  linePositions,
  positionOf,
  resolveFontFile,
  textClips,
  textTempFile,
  textWidthEm,
  wrapTextLines,
} from "./text.js";

const base: EditorClip = {
  id: "s1",
  source: { kind: "generated" },
  in: 0,
  frames: 48,
  start: 24,
  text: "第一句字幕",
};

function docWith(tracks: EditorDoc["tracks"]): EditorDoc {
  return { version: 1, fps: 24, width: 1344, height: 768, tracks };
}

describe("文字烧录", () => {
  it("字体解析：环境变量优先，其次 simhei，都没有就返回 null", () => {
    expect(resolveFontFile(() => true, "D:/f/my.ttf")).toBe("D:/f/my.ttf");
    expect(resolveFontFile(p => p.endsWith("simhei.ttf"), undefined)).toBe("C:/Windows/Fonts/simhei.ttf");
    expect(resolveFontFile(() => false, undefined)).toBeNull();
  });

  it("滤镜参数里的冒号要转义两层，逗号引号按需转义", () => {
    // 实测：单层 \: 会被滤镜图解析还原成 ":"，随后把手误当成选项分隔符。
    expect(escapeFilterValue("C:/Windows/Fonts/simhei.ttf")).toBe(String.raw`C\\:/Windows/Fonts/simhei.ttf`);
    expect(escapeFilterValue("a,b c")).toBe("a,b c");
    expect(escapeFilterValue("it's")).toBe(String.raw`it\'s`);
  });

  it("按位置算字号与基线，底部留 8% 边距", () => {
    expect(positionOf(undefined, 1000)).toMatchObject({ size: 45, y: "h-text_h-80", position: "bottom" });
    expect(positionOf({ position: "top" }, 1000)).toMatchObject({ size: 45, y: "80" });
    expect(positionOf({ position: "middle", size: 60 }, 1000)).toMatchObject({ size: 60, y: "(h-text_h)/2" });
  });

  it("一段字幕编译成 drawtext：时间按帧换算、逗号转义、颜色白名单", () => {
    const chains = drawtextFiltersFor(base, {
      fps: 24,
      width: 1344,
      height: 768,
      fontFile: "C:/Windows/Fonts/simhei.ttf",
      textFileOf: (clip, line) => textTempFile("E:/tmp", line === 0 ? clip.id : `${clip.id}-${line}`),
    });
    expect(chains).toHaveLength(1);
    const chain = chains[0];
    expect(chain).toContain("drawtext");
    expect(chain).toContain(String.raw`fontfile=C\\:/Windows/Fonts/simhei.ttf`);
    expect(chain).toContain("fontcolor=white");
    expect(chain).toContain("enable=between(t\\,1.000\\,3.000)");
    expect(chain).toContain("x=(w-text_w)/2");
    expect(chain).toContain(String.raw`textfile=E\\:/tmp/text-s1.txt`);
  });

  it("非法颜色退回白色，不让奇怪字符串进滤镜", () => {
    const chain = drawtextFor({ ...base, textStyle: { color: "'; rm -rf" } }, {
      fps: 24,
      width: 1344,
      height: 768,
      fontFile: "C:/f.ttf",
      textFileOf: () => "E:/t.txt",
    });
    expect(chain).toContain("fontcolor=white");
  });

  it("只收集文字轨与字幕轨里的非空文本，并按起点排序", () => {
    const doc = docWith([
      { id: "v1", kind: "video", clips: [{ ...base, id: "c1", text: "不是字幕" }] },
      { id: "s1", kind: "subtitle", clips: [{ ...base, id: "s2", start: 96 }, { ...base, id: "s1", start: 24 }] },
      { id: "t1", kind: "text", clips: [{ ...base, id: "t1", text: "   " }] },
    ]);
    expect(textClips(doc).map(clip => clip.id)).toEqual(["s1", "s2"]);
  });

  it("buildTextFilters 每段写一个 txt 并在没有文字时返回空数组", () => {
    const written: { file: string; text: string }[] = [];
    const chains = buildTextFilters(docWith([{ id: "s1", kind: "subtitle", clips: [base] }]), {
      fps: 24,
      width: 1344,
      height: 768,
      fontFile: "C:/f.ttf",
      textFileOf: (clip, line) => textTempFile("E:/tmp", line === 0 ? clip.id : `${clip.id}-${line}`),
      writeText: (file, text) => written.push({ file, text }),
    });
    expect(chains).toHaveLength(1);
    expect(written[0].text).toBe("第一句字幕");
    expect(buildTextFilters(docWith([{ id: "v1", kind: "video", clips: [] }]), {
      fps: 24,
      width: 1344,
      height: 768,
      fontFile: "C:/f.ttf",
      textFileOf: () => "E:/t.txt",
      writeText: () => undefined,
    })).toEqual([]);
  });

  it("估算字宽：中文 1em、英文 0.55em", () => {
    expect(textWidthEm("字幕")).toBe(2);
    expect(textWidthEm("ab")).toBeCloseTo(1.1, 5);
  });

  it("长句折行：中文按字断，英文按空格断，且不丢字", () => {
    // 字号 40、宽度 400 → 每行最多 10 em，中文一行 10 个字。
    const lines = wrapTextLines("这是一句很长的中文字幕需要折成两行才行", { fontSize: 40, maxWidth: 400 });
    expect(lines.length).toBeGreaterThan(1);
    expect(lines.join("")).toBe("这是一句很长的中文字幕需要折成两行才行");
    expect(textWidthEm(lines[0])).toBeLessThanOrEqual(10);

    const latin = wrapTextLines("the quick brown fox jumps over the lazy dog", { fontSize: 40, maxWidth: 400 });
    expect(latin.length).toBeGreaterThan(1);
    expect(latin.join(" ")).toBe("the quick brown fox jumps over the lazy dog");
    // 不允许把单词劈开
    for (const line of latin.slice(0, -1)) expect(line.endsWith(" ")).toBe(false);
  });

  it("尊重原文换行；maxLines 才会截断并加省略号", () => {
    expect(wrapTextLines("上行\n下行", { fontSize: 40, maxWidth: 400 })).toEqual(["上行", "下行"]);
    const capped = wrapTextLines("一二三四五六七八九十一二三四五六七八九十", { fontSize: 40, maxWidth: 80, maxLines: 2 });
    expect(capped).toHaveLength(2);
    expect(capped[1].endsWith("…")).toBe(true);
  });

  it("多行字幕按行高堆叠：底部向上、顶部向下、中部居中", () => {
    // 字号 45 → 行高 56；768 高、8% 边距 = 61。
    const bottom = linePositions(2, { height: 768, fontSize: 45 });
    expect(bottom).toEqual(["h-text_h-117", "h-text_h-61"]);
    const top = linePositions(2, { height: 768, fontSize: 45, style: { position: "top" } });
    expect(top).toEqual(["61", "117"]);
    const middle = linePositions(2, { height: 768, fontSize: 45, style: { position: "middle" } });
    expect(middle).toEqual(["328", "384"]);
  });

  it("长句烧录会拆成多条 drawtext，每行一个 textfile", () => {
    const clip: EditorClip = { ...base, text: "这一句非常长的字幕需要在画面里折成三行才不会顶到边缘去" };
    const files: string[] = [];
    const chains = drawtextFiltersFor(clip, {
      fps: 24,
      width: 400,
      height: 768,
      fontFile: "C:/f.ttf",
      textFileOf: (c, line) => {
        const file = textTempFile("E:/tmp", line === 0 ? c.id : `${c.id}-${line}`);
        files.push(file);
        return file;
      },
    });
    expect(chains.length).toBeGreaterThan(1);
    expect(files).toHaveLength(chains.length);
    expect(new Set(files).size).toBe(files.length);
    // 每行 y 不同，否则会叠在一起
    const ys = chains.map(chain => /y=([^:]+)/.exec(chain)?.[1]);
    expect(new Set(ys).size).toBe(chains.length);
  });
});
