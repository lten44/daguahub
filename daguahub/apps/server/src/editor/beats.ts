import type { EditorBeatHit, EditorBeats } from "@daguahub/core";

/**
 * 拍点分析（纯函数，不碰 ffmpeg）：
 * 解码好的单声道 PCM → 能量包络 → onset 峰值 → 间隔中位数估 BPM → 拍点网格。
 * 目的不是做专业节拍器，而是给剪辑台一个能吸附的网格；量不出来就明说 bpm=null。
 */

export const HOP_SECONDS = 0.01;
const MIN_GAP_SECONDS = 0.12;
const MAX_HITS = 4000;
const MAX_GRID = 2000;

/** 每个 hop 的 RMS 能量，归一到 0..1（除以本段最大能量）。 */
export function energyEnvelope(samples: Int16Array, sampleRate: number, hopSeconds = HOP_SECONDS): number[] {
  const hop = Math.max(1, Math.round(sampleRate * hopSeconds));
  const frames = Math.floor(samples.length / hop);
  if (frames <= 0) return [];
  const energy: number[] = new Array(frames);
  let peak = 0;
  for (let i = 0; i < frames; i += 1) {
    const start = i * hop;
    const end = start + hop;
    let sum = 0;
    for (let j = start; j < end; j += 1) {
      const value = samples[j] / 32768;
      sum += value * value;
    }
    const rms = Math.sqrt(sum / hop);
    energy[i] = rms;
    if (rms > peak) peak = rms;
  }
  if (peak <= 0) return energy;
  for (let i = 0; i < frames; i += 1) energy[i] /= peak;
  return energy;
}

/** 能量正差分 = 起音强度（onset）；静音段自然为 0。 */
export function onsetStrength(energy: number[]): number[] {
  const out: number[] = new Array(energy.length).fill(0);
  for (let i = 1; i < energy.length; i += 1) {
    out[i] = Math.max(0, energy[i] - energy[i - 1]);
  }
  return out;
}

export interface HitOptions {
  threshold?: number;
  minGapSeconds?: number;
  hopSeconds?: number;
}

/** 贪心取峰：超过阈值、且与上一个命中间隔够长。 */
export function pickHits(onset: number[], options: HitOptions = {}): number[] {
  const threshold = options.threshold ?? 0.35;
  const hop = options.hopSeconds ?? HOP_SECONDS;
  const minGap = Math.max(1, Math.round((options.minGapSeconds ?? MIN_GAP_SECONDS) / hop));
  const times: number[] = [];
  let lastIndex = -Infinity;
  for (let i = 1; i < onset.length - 1; i += 1) {
    const value = onset[i];
    if (value < threshold) continue;
    if (value < onset[i - 1] || value < onset[i + 1]) continue;
    if (i - lastIndex < minGap) continue;
    times.push(Number((i * hop).toFixed(3)));
    lastIndex = i;
    if (times.length >= MAX_HITS) break;
  }
  return times;
}

/** 间隔中位数 → BPM；折叠到 70..180 这个常用区间。 */
export function estimateBpm(hits: number[]): number | null {
  if (hits.length < 4) return null;
  const gaps: number[] = [];
  for (let i = 1; i < hits.length; i += 1) {
    const gap = hits[i] - hits[i - 1];
    if (gap >= 0.12 && gap <= 2) gaps.push(gap);
  }
  if (gaps.length < 3) return null;
  gaps.sort((a, b) => a - b);
  const median = gaps[Math.floor(gaps.length / 2)];
  if (!median) return null;
  let bpm = 60 / median;
  while (bpm < 70) bpm *= 2;
  while (bpm >= 180) bpm /= 2;
  // 间隔抖动大会让中位数落在 0.5 BPM 之外，四舍五入到整数更像人手写的数值。
  return Math.round(bpm);
}

/** 从第一个命中开始按 BPM 铺网格，覆盖到 duration 秒。 */
export function buildGrid(bpm: number | null, duration: number, anchor = 0): number[] {
  if (!bpm || duration <= 0) return [];
  const step = 60 / bpm;
  if (step <= 0) return [];
  const grid: number[] = [];
  for (let t = anchor; t <= duration; t += step) {
    grid.push(Number(t.toFixed(3)));
    if (grid.length >= MAX_GRID) break;
  }
  return grid;
}

/** 把 hits 转成带强弱的命中点（相对最大起音强度）。 */
export function toHitList(onset: number[], hits: number[], hopSeconds = HOP_SECONDS): EditorBeatHit[] {
  const peak = onset.reduce((max, value) => Math.max(max, value), 0) || 1;
  return hits.map(at => ({
    at,
    strength: Number((onset[Math.min(onset.length - 1, Math.round(at / hopSeconds))] / peak).toFixed(3)),
  }));
}

/** 端到端：PCM → EditorBeats（供路由直接用，方便单测）。 */
export function analyzeBeats(samples: Int16Array, sampleRate: number, durationSeconds?: number): EditorBeats {
  const duration = durationSeconds ?? samples.length / sampleRate;
  const energy = energyEnvelope(samples, sampleRate);
  const onset = onsetStrength(energy);
  const hits = pickHits(onset);
  const bpm = estimateBpm(hits);
  if (!bpm) {
    return {
      bpm: null,
      grid: [],
      hits: toHitList(onset, hits.slice(0, 60)),
      note: hits.length < 4 ? "能量起伏太少，量不出稳定节拍；可以手动对拍。" : "节拍间隔不整齐，暂不提供网格。",
    };
  }
  return {
    bpm,
    grid: buildGrid(bpm, duration, hits[0] ?? 0),
    hits: toHitList(onset, hits.slice(0, 200)),
    note: `约 ${bpm} BPM · 命中 ${hits.length} 处`,
  };
}
