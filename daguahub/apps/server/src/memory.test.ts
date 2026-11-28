import { afterEach, describe, expect, it, vi } from "vitest";
import type { ComfyClient } from "@daguahub/comfy";
import { MemoryManager } from "./memory.js";

function manager(soft = 120, hard = 300) {
  const memoryCleanup = vi.fn(async () => ({ ok: true }));
  const comfy = { memoryCleanup } as unknown as ComfyClient;
  const log = { info: vi.fn(), warn: vi.fn() };
  return { manager: new MemoryManager(comfy, log, soft, hard), memoryCleanup };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("memory idle cleanup scheduling", () => {
  it("schedules soft then hard cleanup immediately at startup", async () => {
    vi.useFakeTimers();
    const { manager: memory, memoryCleanup } = manager();

    memory.start();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(memoryCleanup).toHaveBeenCalledWith("soft");
    expect(memory.policy().lastCleanupMode).toBe("soft");

    await vi.advanceTimersByTimeAsync(180_000);
    expect(memoryCleanup).toHaveBeenCalledWith("hard");
    expect(memory.policy().lastCleanupMode).toBe("hard");
  });

  it("does not clean while a generation job is active", async () => {
    vi.useFakeTimers();
    const { manager: memory, memoryCleanup } = manager();

    memory.start();
    memory.jobStarted();
    await vi.advanceTimersByTimeAsync(400_000);
    expect(memoryCleanup).not.toHaveBeenCalled();
    expect(memory.policy().activeJobs).toBe(1);
  });

  it("reschedules idle cleanup after the last job finishes", async () => {
    vi.useFakeTimers();
    const { manager: memory, memoryCleanup } = manager();

    memory.start();
    memory.jobStarted();
    await vi.advanceTimersByTimeAsync(100_000);
    memory.jobFinished();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(memoryCleanup).toHaveBeenCalledWith("soft");
  });
});
