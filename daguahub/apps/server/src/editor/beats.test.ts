import { describe, it, expect } from "vitest";
import { analyzeBeats, buildGrid, energyEnvelope, estimateBpm, onsetStrength, pickHits } from "./beats.js";

const RATE = 8000;

/** 合成一段「每 stepSeconds 一下」的点击信号，用来验证 BPM 估计。 */
function clicks(stepSeconds: number, durationSeconds: number): Int16Array {
  const total = Math.round(RATE * durationSeconds);
  const samples = new Int16Array(total);
  const period = Math.round(RATE * stepSeconds);
  for (let t = 0; t < total; t += period) {
    for (let i = 0; i < 40 && t + i < total; i += 1) {
      samples[t + i] = Math.round(20000 * Math.exp(-i / 10));
    }
  }
  return samples;
}

describe("拍点分析", () => {
  it("能量包络按 hop 切分并归一到 0..1", () => {
    const samples = clicks(0.5, 4);
    const energy = energyEnvelope(samples, RATE);
    expect(energy.length).toBe(Math.floor(samples.length / (RATE * 0.01)));
    expect(Math.max(...energy)).toBeCloseTo(1, 5);
    expect(Math.min(...energy)).toBe(0);
  });

  it("起音强度只看上升沿，静音段为 0", () => {
    const onset = onsetStrength([0, 0.5, 0.2, 0.9, 0.9, 0]);
    expect(onset).toEqual([0, 0.5, 0, 0.7, 0, 0]);
  });

  it("120 BPM 的点击能估出 120", () => {
    const samples = clicks(0.5, 8);
    const hits = pickHits(onsetStrength(energyEnvelope(samples, RATE)));
    expect(hits.length).toBeGreaterThanOrEqual(15);
    expect(estimateBpm(hits)).toBe(120);
  });

  it("静音量不出 BPM，明确返回 null 而不是瞎猜", () => {
    const beats = analyzeBeats(new Int16Array(RATE * 3), RATE);
    expect(beats.bpm).toBeNull();
    expect(beats.grid).toEqual([]);
    expect(beats.note).toBeTruthy();
  });

  it("网格从第一个命中起铺满时长", () => {
    const grid = buildGrid(120, 3, 0.25);
    expect(grid[0]).toBe(0.25);
    expect(grid[1]).toBeCloseTo(0.75, 3);
    expect(grid.at(-1)).toBeLessThanOrEqual(3);
    expect(buildGrid(null, 3)).toEqual([]);
  });

  it("端到端返回 BPM、网格与命中强度", () => {
    const beats = analyzeBeats(clicks(0.5, 6), RATE);
    expect(beats.bpm).toBe(120);
    expect(beats.grid.length).toBeGreaterThan(10);
    expect(beats.hits[0].strength).toBeLessThanOrEqual(1);
    expect(beats.hits[0].strength).toBeGreaterThan(0);
    expect(beats.note).toContain("BPM");
  });
});
