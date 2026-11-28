/**
 * Aixora 音频模型清单：直接读它磁盘上的 model_specs/*.json（离线也能列全 132 条），
 * 在线时由 modelHub 叠加 /api/workbench/catalog 的 installed / incomplete 状态。
 *
 * 只做登记与介绍，不做下载：下载走 Aixora 自己的下载器（断点续传 + 官方/镜像自动切换是现成的），
 * 由 audioBackend 的 /api/audio/download/* 代理；生成链路也走 audioBackend 的句柄。
 */
import type { AudioModelSpec } from "@daguahub/core";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

export type { AudioModelSpec };

/** 分类 → 模型中心标签：生成类算音乐，处理类算工具，其余都是音频。 */
const CATEGORY_TAGS: Record<string, string[]> = {
  audio_generation: ["音乐"],
  audio_tools: ["工具"],
  tts: ["音频"],
  asr: ["音频"],
  speech_analysis: ["音频"],
  voice_conversion: ["音频"],
  community: ["音频"],
};

/** 按 task 给中文介绍：能干什么 / 适合做什么。没命中的任务落到兜底句。 */
const TASK_INTRO: Record<string, [string, string]> = {
  tts: ["把文字台词转成说话音频。", "给角色配音、念旁白、批量出台词音。"],
  clone: ["给一段 30 秒内的参考音频就能复刻音色。", "把现成录音变成角色的声音，再说参考里没讲过的话。"],
  asr: ["把音频转成文字。", "给克隆用的参考音补「原话」，或整理字幕。"],
  s2s: ["整段音频进、整段音频出（修复、转换、增强）。", "降噪重录、变声、救老录音。"],
  sep: ["把混音拆成人声、伴奏等多轨。", "提取人声、做伴奏、后期分轨。"],
  vad: ["检测音频里哪段有人在说话。", "切长录音、去空白段。"],
  design: ["按文字描述生成一个新音色。", "没有参考音频时快速造角色声音。"],
  music: ["按文字描述生成音乐。", "出片配乐、主题旋律、氛围底。"],
  sfx: ["生成音效。", "转场音、环境音、拟音点缀。"],
  edit: ["编辑已有音频。", "改时长、局部重做、拼段落。"],
  vc: ["把一段人声换成另一个音色。", "配音换声、统一角色声线。"],
  turn: ["检测说话轮次的切换点。", "切对话、做实时语音的轮次判断。"],
  midi: ["从音频转出 MIDI / 乐谱。", "扒谱、给编曲改旋律。"],
  wake_word: ["持续监听唤醒词。", "实时语音助手的触发。"],
  analysis: ["分析语音的情感、说话人等特征。", "情绪标注、区分说话人。"],
  enhance: ["提升音频质量（超分、修复）。", "救低采样率或带噪素材。"],
};

const FALLBACK_INTRO: [string, string] = ["音频处理工具。", "按音频工作台里的任务说明使用。"];

function readSpec(file: string): AudioModelSpec | null {
  try {
    const raw = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
    const id = String(raw.family ?? "");
    if (!id) return null;
    const tasks = Array.isArray(raw.tasks) ? raw.tasks.map(String) : [];
    const hit = tasks.map((task) => TASK_INTRO[task]).find(Boolean);
    const pair = hit ?? FALLBACK_INTRO;
    const category = String(raw.category ?? "");
    return {
      id,
      name: String(raw.display_name ?? id),
      category,
      tasks,
      languages: Array.isArray(raw.languages) ? raw.languages.map(String) : [],
      intro: pair[0],
      usage: pair[1],
      description: String(raw.description ?? ""),
      tags: CATEGORY_TAGS[category] ?? ["音频"],
      status: String(raw.status ?? ""),
    };
  } catch {
    return null;
  }
}

/** 读出全部 specs；目录不在（没装 Aixora）返回空数组，不报错。 */
export function readAudioModelSpecs(specsDir: string): AudioModelSpec[] {
  if (!specsDir || !existsSync(specsDir)) return [];
  const out: AudioModelSpec[] = [];
  for (const file of readdirSync(specsDir)) {
    if (!file.endsWith(".json")) continue;
    const spec = readSpec(path.join(specsDir, file));
    if (spec) out.push(spec);
  }
  out.sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name));
  return out;
}
