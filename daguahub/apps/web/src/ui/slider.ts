/**
 * 滑动条已填充比例。
 *
 * WebKit/Blink 没有 `::-moz-range-progress` 的等价物，填充段只能靠轨道上的
 * `linear-gradient(color 到 X%, track 从 X%)` 画，而这个 X 必须由当前值算出来。
 * 指南给的 `progress()` + `attr(min type(<number>))` 方案要 Chrome 138 / 133，
 * 交付环境的 Electron 33 = Chromium 130 都不支持，所以在 JS 里算好再写进
 * 自定义属性 `--slider-progress`。
 */
export function sliderProgress(value: number, min: number, max: number): string {
  const span = max - min;
  if (!Number.isFinite(span) || span <= 0) return "0%";
  const ratio = (value - min) / span;
  const clamped = Number.isFinite(ratio) ? Math.min(1, Math.max(0, ratio)) : 0;
  return `${(clamped * 100).toFixed(2)}%`;
}

/** 直接给 `<input type="range">` 用的 style，避免每个调用点重复写属性名。 */
export function sliderStyle(value: number, min: number, max: number): Record<string, string> {
  return { "--slider-progress": sliderProgress(value, min, max) };
}
