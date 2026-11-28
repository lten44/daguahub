import { describe, expect, it } from "vitest";
import { buildH3Video } from "./index.js";

describe("H3 hard frame chain", () => {
  it("wires first_frame and last_frame into MiniMaxH3ImageToVideo", () => {
    const built = buildH3Video({ prompt: "test", duration: 6, fps: 24 }, "prev-last.png", "current-frame.png");
    const node = built.prompt["8"] as { class_type: string; inputs: Record<string, unknown> };
    expect(node.class_type).toBe("MiniMaxH3ImageToVideo");
    expect(node.inputs.first_frame).toEqual(["21", 0]);
    expect(node.inputs.last_frame).toEqual(["23", 0]);
    expect(typeof built.prompt["20"]).toBe("object");
    expect(typeof built.prompt["22"]).toBe("object");
    expect(built.meta.mode).toBe("i2v");
    expect(built.meta.frameChain).toBe(true);
  });

  it("keeps last_frame absent for an ordinary first-frame run", () => {
    const built = buildH3Video({ prompt: "test", duration: 6, fps: 24 }, "first.png");
    const node = built.prompt["8"] as { inputs: Record<string, unknown> };
    expect(node.inputs.first_frame).toEqual(["21", 0]);
    expect(node.inputs.last_frame).toBeUndefined();
    expect(built.meta.frameChain).toBeUndefined();
  });
});
