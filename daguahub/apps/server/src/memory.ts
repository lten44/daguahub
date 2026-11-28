import type { ComfyClient } from "@daguahub/comfy";

type Logger = {
  info: (obj: unknown, msg?: string) => void;
  warn: (obj: unknown, msg?: string) => void;
};

export interface MemoryPolicy {
  enabled: boolean;
  softIdleSec: number;
  hardIdleSec: number;
  activeJobs: number;
  lastActivityAt: number;
  lastCleanupAt?: number;
  lastCleanupMode?: "soft" | "hard";
}

/**
 * Runs after every finished generation. Two stages:
 *  - soft: clear the torch cache, keep loaded models
 *  - hard: unload models, so the next run pays a cold start
 *
 * The hard cleanup is deliberately skipped while any job is active.
 */
export class MemoryManager {
  private activeJobs = 0;
  private lastActivityAt = Date.now();
  private lastCleanupAt?: number;
  private lastCleanupMode?: "soft" | "hard";
  private softTimer?: NodeJS.Timeout;
  private hardTimer?: NodeJS.Timeout;
  private running = false;

  constructor(
    private readonly comfy: ComfyClient,
    private readonly log: Logger,
    private readonly softIdleSec = Number(
      process.env.DAGUAHUB_MEMORY_SOFT_SEC ?? 120,
    ),
    private readonly hardIdleSec = Number(
      process.env.DAGUAHUB_MEMORY_HARD_SEC ?? 300,
    ),
  ) {}

  start(): void {
    this.schedule();
  }

  jobStarted(): void {
    this.activeJobs += 1;
    this.lastActivityAt = Date.now();
    this.clearTimers();
  }

  jobFinished(): void {
    this.activeJobs = Math.max(0, this.activeJobs - 1);
    this.lastActivityAt = Date.now();
    this.schedule();
  }

  schedule(): void {
    this.clearTimers();
    if (this.activeJobs > 0) return;
    const softMs = Math.max(5, this.softIdleSec) * 1000;
    const hardMs = Math.max(this.softIdleSec + 5, this.hardIdleSec) * 1000;

    this.softTimer = setTimeout(() => {
      void this.run("soft");
    }, softMs);
    this.hardTimer = setTimeout(() => {
      void this.run("hard");
    }, hardMs);
    this.softTimer.unref?.();
    this.hardTimer.unref?.();
  }

  private clearTimers(): void {
    if (this.softTimer) clearTimeout(this.softTimer);
    if (this.hardTimer) clearTimeout(this.hardTimer);
    this.softTimer = undefined;
    this.hardTimer = undefined;
  }

  private async run(mode: "soft" | "hard"): Promise<void> {
    if (this.activeJobs > 0 || this.running) return;
    const idleMs = Date.now() - this.lastActivityAt;
    const threshold = (mode === "soft" ? this.softIdleSec : this.hardIdleSec) * 1000;
    if (idleMs + 500 < threshold) {
      this.schedule();
      return;
    }
    this.running = true;
    try {
      const result = await this.comfy.memoryCleanup(mode);
      this.lastCleanupAt = Date.now();
      this.lastCleanupMode = mode;
      this.log.info({ mode, result }, "memory cleanup finished");
    } catch (error) {
      this.log.warn({ mode, error: String(error) }, "memory cleanup failed");
    } finally {
      this.running = false;
      if (mode === "soft" && this.activeJobs === 0) {
        // Keep the hard timer alive; cancel only the elapsed soft timer.
        this.softTimer = undefined;
      }
    }
  }

  async manualCleanup(mode: "soft" | "hard"): Promise<Record<string, unknown>> {
    if (this.activeJobs > 0) {
      throw new Error("cannot clean memory while a generation is running");
    }
    this.clearTimers();
    const result = await this.comfy.memoryCleanup(mode);
    this.lastCleanupAt = Date.now();
    this.lastCleanupMode = mode;
    this.schedule();
    return result;
  }

  policy(): MemoryPolicy {
    return {
      enabled: this.activeJobs === 0,
      softIdleSec: this.softIdleSec,
      hardIdleSec: this.hardIdleSec,
      activeJobs: this.activeJobs,
      lastActivityAt: this.lastActivityAt,
      lastCleanupAt: this.lastCleanupAt,
      lastCleanupMode: this.lastCleanupMode,
    };
  }
}
