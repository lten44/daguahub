import { describe, expect, it } from "vitest";
import { mergeVisionShots } from "./storyboardMerge";
import type { Storyboard } from "./api";

const fixture = (): Storyboard => ({ id: "a", shots: Array.from({ length: 5 }, (_, i) =>
  ({ index: i + 1, start: i, end: i + 1, duration: 1, action: `original-${i + 1}` })) });

describe("selected-shot analysis", () => {
  it("analysing only shot 5 leaves every other shot untouched", () => {
    const original = fixture();
    const next = mergeVisionShots(original, original, new Set([5]), [{ index: 5, description: "new" }]);
    expect(next.shots.slice(0, 4)).toEqual(original.shots.slice(0, 4));
    expect(next.shots[0]).toBe(original.shots[0]);
    expect(next.shots[4].action).toBe("new");
  });
  it("does not fall back to result order or accept unsolicited shots", () => {
    const original = fixture();
    const next = mergeVisionShots(original, original, new Set([5]), [{ index: 1, description: "wrong" }]);
    expect(next.shots).toEqual(original.shots);
  });
  it("preserves manual edits made during analysis", () => {
    const original = fixture();
    const current = { ...original, shots: original.shots.map(s => s.index === 5 ? { ...s, action: "manual" } : s) };
    expect(mergeVisionShots(current, original, new Set([5]), [{ index: 5, description: "late" }]).shots[4].action).toBe("manual");
  });
  it("does not apply analysis to another project", () => {
    const original = fixture();
    const current = { ...original, id: "b" };
    expect(mergeVisionShots(current, original, new Set([5]), [{ index: 5, description: "late" }])).toBe(current);
  });
});
