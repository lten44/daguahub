import { DEFAULT_COMFY_URL } from "@daguahub/core";

export interface ComfyQueue {
  queue_running: unknown[][];
  queue_pending: unknown[][];
}

export interface ComfyImageOutput {
  filename: string;
  subfolder?: string;
  type?: string;
  metadata?: { width?: number; height?: number; kind?: string };
}

export interface ComfyHistoryEntry {
  status?: {
    status_str?: string;
    completed?: boolean;
    messages?: unknown[];
  };
  outputs?: Record<
    string,
    {
      images?: ComfyImageOutput[];
      animated?: boolean[];
      audio?: { filename: string; subfolder?: string; type?: string }[];
    }
  >;
}

export class ComfyError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly body: string,
  ) {
    super(message);
    this.name = "ComfyError";
  }
}

export class ComfyClient {
  constructor(readonly baseUrl = process.env.COMFY_URL ?? DEFAULT_COMFY_URL) {}

  private async request(path: string, init?: RequestInit, timeoutMs = 120_000): Promise<Response> {
    const res = await fetch(`${this.baseUrl}${path}`, {
      ...init,
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      throw new ComfyError(
        `ComfyUI ${path} failed with HTTP ${res.status}`,
        res.status,
        await res.text(),
      );
    }
    return res;
  }

  // timeoutMs 必须可传：就绪探测（/api/health）只等 1 秒左右，
  // 用默认的 120 秒会让「ComfyUI 没装/没起」的机器看起来像服务起不来。
  async getSystemStats(timeoutMs = 120_000): Promise<Record<string, unknown>> {
    return (await (await this.request("/system_stats", undefined, timeoutMs)).json()) as Record<
      string,
      unknown
    >;
  }

  async getQueue(): Promise<ComfyQueue> {
    return (await (await this.request("/queue")).json()) as ComfyQueue;
  }

  async getHistory(promptId: string): Promise<ComfyHistoryEntry | null> {
    const all = (await (
      await this.request(`/history/${encodeURIComponent(promptId)}`)
    ).json()) as Record<string, ComfyHistoryEntry>;
    return all[promptId] ?? null;
  }

  async submitPrompt(
    prompt: Record<string, unknown>,
    clientId = "daguahub",
  ): Promise<{ prompt_id: string; number?: number; node_errors?: unknown }> {
    const res = await this.request("/prompt", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt, client_id: clientId }),
    });
    return (await res.json()) as {
      prompt_id: string;
      number?: number;
      node_errors?: unknown;
    };
  }

  async memoryStatus(): Promise<Record<string, unknown>> {
    return (await (await this.request("/daguahub/memory/status")).json()) as Record<
      string,
      unknown
    >;
  }

  async memoryCleanup(
    mode: "soft" | "hard",
  ): Promise<Record<string, unknown>> {
    const path = mode === "soft" ? "/daguahub/memory/soft" : "/daguahub/memory/free";
    const res = await this.request(path, { method: "POST" });
    return (await res.json()) as Record<string, unknown>;
  }

  async fetchView(
    filename: string,
    subfolder = "",
    type = "output",
  ): Promise<{ data: ArrayBuffer; contentType: string }> {
    const q = new URLSearchParams({ filename, subfolder, type });
    const res = await this.request(`/view?${q.toString()}`);
    return {
      data: await res.arrayBuffer(),
      contentType: res.headers.get("content-type") ?? "application/octet-stream",
    };
  }

  async objectInfo(timeoutMs = 120_000): Promise<Record<string, unknown>> {
    return (await (await this.request("/object_info", undefined, timeoutMs)).json()) as Record<
      string,
      unknown
    >;
  }

  async uploadImage(
    data: Uint8Array,
    filename: string,
  ): Promise<{ name: string; subfolder: string }> {
    const form = new FormData();
    const copy = new Uint8Array(data.byteLength);
    copy.set(data);
    form.append("image", new Blob([copy.buffer as ArrayBuffer]), filename);
    form.append("overwrite", "true");
    const res = await fetch(`${this.baseUrl}/upload/image`, {
      method: "POST",
      body: form,
      signal: AbortSignal.timeout(120_000),
    });
    if (!res.ok) {
      throw new ComfyError(
        "ComfyUI image upload failed",
        res.status,
        await res.text(),
      );
    }
    const json = (await res.json()) as {
      name: string;
      subfolder?: string;
    };
    return { name: json.name, subfolder: json.subfolder ?? "" };
  }

  async cancelPrompt(promptId: string): Promise<void> {
    const queue = await this.getQueue();
    const running = queue.queue_running.some((item) => item[1] === promptId);
    await this.request("/queue", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ delete: [promptId] }),
    });
    if (running) {
      await this.request("/interrupt", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt_id: promptId }),
      });
    }
    for (let attempt = 0; attempt < 10; attempt += 1) {
      const next = await this.getQueue();
      if (![...next.queue_running, ...next.queue_pending].some((item) => item[1] === promptId)) return;
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
    throw new Error("ComfyUI has not confirmed cancellation; the task is still active");
  }
}
