import { describe, expect, it } from "vitest";
import { resolveH3VideoTiming } from "@daguahub/core";
import { buildH3ReferenceVideo, buildH3Video } from "./index.js";

describe("H3 native sampling and delivery timing", () => {
  it.each([8, 12, 24, 30, 48, 60])("keeps native AV at 24fps for %ifps delivery in every video path", fps => {
    const timing = resolveH3VideoTiming(5, fps);
    expect(timing.outputFrames).toBe(5 * fps);
    expect(timing.outputDuration).toBe(5);
    expect(timing.generatedFrames).toBe(124);
    for (const built of [buildH3Video({ prompt: "test", duration: 5, fps }),
      buildH3Video({ prompt: "test", duration: 5, fps, workflowId: "h3-pika" }, "first.png"),
      buildH3ReferenceVideo({ prompt: "test", duration: 5, fps }, { images: ["cat.png"] }),
      buildH3ReferenceVideo({ prompt: "test", duration: 5, fps, workflowId: "h3-pika-ref" }, { images: ["cat.png"] })]) {
      const nodes = Object.values(built.prompt);
      expect(nodes.find(node => typeof node === "object" && node !== null && "class_type" in node &&
        (node.class_type === "MiniMaxH3ImageToVideo" || node.class_type === "MiniMaxH3ReferenceToVideo")))
        .toHaveProperty("inputs.length", timing.generatedFrames);
      expect(nodes.find(node => typeof node === "object" && node !== null && "class_type" in node && node.class_type === "CreateVideo"))
        .toHaveProperty("inputs.fps", 24);
    }
  });

  it("never under-generates fractional shots, including values immediately above grid boundaries", () => {
    for (const fps of [8, 12, 24, 30, 48, 60]) {
      for (const duration of [1, 22 / 24 + .001, 1.626, 2.37, 3.333, 5.17, 14.99, 15]) {
        const timing = resolveH3VideoTiming(duration, fps);
        expect(timing.generatedFrames % 17).toBe(5);
        expect(timing.generatedDuration).toBeGreaterThanOrEqual(timing.outputDuration);
        expect(timing.generatedDuration - timing.outputDuration).toBeLessThan(17 / 24 + 1e-10);
        expect(Math.abs(timing.outputDuration - timing.requestedDuration)).toBeLessThanOrEqual(.5 / fps + 1e-10);
      }
    }
  });

  it("retains supported limits and rejects invalid timing instead of producing NaN graphs", () => {
    expect(resolveH3VideoTiming()).toMatchObject({ requestedDuration: 5, fps: 24 });
    expect(resolveH3VideoTiming(.5, 1)).toMatchObject({ requestedDuration: 1, fps: 8 });
    expect(resolveH3VideoTiming(30, 120)).toMatchObject({ requestedDuration: 15, fps: 60 });
    for (const value of [NaN, Infinity, 0, -1]) {
      expect(() => resolveH3VideoTiming(value)).toThrow("有效的正数");
      expect(() => resolveH3VideoTiming(5, value)).toThrow("有效的正数");
    }
  });
});
