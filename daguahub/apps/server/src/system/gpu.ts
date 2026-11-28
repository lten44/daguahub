import { execFile } from "node:child_process";

/**
 * GPU 探测与装机分档。
 *
 * 为什么要它：安装包按显卡分档（`docs/规划/安装包分档与可选组件.md`），
 * 但此前只能让用户自己看「我这是几 G 显卡」。这里把 `nvidia-smi` 的输出
 * 翻译成一句「你该下哪一档」，装机器与体检共用同一份判定。
 *
 * 设计边界：
 *  - 只读：只跑 `nvidia-smi --query-gpu=...`，不碰驱动、不装任何东西。
 *  - 探不到显卡不是错误（纯云端也能出片），所以调用方按 warn 处理。
 *  - 多卡取显存最大的那张：创作链路一次只用一个 GPU。
 */

export interface GpuInfo {
  name: string;
  vramGb: number;
}

export type GpuTier = "cloud" | "light" | "standard" | "high";

export interface GpuTierInfo {
  tier: GpuTier;
  label: string;
  /** 该档位建议的最小显存（GB）。 */
  minVramGb: number;
  note: string;
}

/** 从高到低，`recommendTier` 取第一个满足阈值的档位。 */
export const GPU_TIERS: GpuTierInfo[] = [
  { tier: "high", label: "高阶档", minVramGb: 24, note: "本地可跑 720P/1080P 长镜头与放大，模型约 30–40 GB" },
  { tier: "standard", label: "标准档", minVramGb: 12, note: "本地 480P/720P 主力档，模型约 12 GB" },
  { tier: "light", label: "轻量档", minVramGb: 6, note: "本地只跑小模型，长镜头交给云端，模型约 4 GB" },
  { tier: "cloud", label: "仅云端档", minVramGb: 0, note: "不装本地权重，全部走云模型" },
];

/** nvidia-smi 的 CSV 行 → 显卡信息。取第一张能解析的，多卡取显存最大。 */
export function parseSmiOutput(stdout: string): GpuInfo | null {
  let best: GpuInfo | null = null;
  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    // 格式：`NVIDIA GeForce RTX 4090, 24564`（MB），名字里可能带逗号，故按最后一个逗号切。
    const cut = line.lastIndexOf(",");
    if (cut <= 0) continue;
    const name = line.slice(0, cut).trim();
    const mb = Number(line.slice(cut + 1).trim());
    if (!name || !Number.isFinite(mb) || mb <= 0) continue;
    const vramGb = Math.round((mb / 1024) * 10) / 10;
    if (!best || vramGb > best.vramGb) best = { name, vramGb };
  }
  return best;
}

export function recommendTier(vramGb: number): GpuTierInfo {
  const found = GPU_TIERS.find(item => vramGb >= item.minVramGb);
  return found ?? GPU_TIERS[GPU_TIERS.length - 1]!;
}

export type GpuRunner = (file: string, args: string[]) => Promise<{ code: number; stdout: string; stderr: string }>;

const defaultRunner: GpuRunner = (file, args) =>
  new Promise(resolve => {
    execFile(file, args, { timeout: 8000, windowsHide: true }, (error, stdout, stderr) => {
      resolve({ code: error ? (typeof error.code === "number" ? error.code : 1) : 0, stdout: String(stdout ?? ""), stderr: String(stderr ?? "") });
    });
  });

/** 探测本机 NVIDIA 显卡；没装驱动 / 是核显 / 非 Windows 都返回 null，不抛。 */
export async function detectGpu(run: GpuRunner = defaultRunner): Promise<GpuInfo | null> {
  try {
    const result = await run("nvidia-smi", ["--query-gpu=name,memory.total", "--format=csv,noheader,nounits"]);
    if (result.code !== 0) return null;
    return parseSmiOutput(result.stdout);
  } catch {
    return null;
  }
}

/** 一句话摘要，体检与安装器都直接展示。 */
export function describeGpu(gpu: GpuInfo | null): { status: "ok" | "warn"; detail: string; fix?: string } {
  if (!gpu) {
    return {
      status: "warn",
      detail: "没探测到 NVIDIA 显卡（nvidia-smi 不可用）；只能走云端生成",
      fix: "装好显卡驱动后重开软件；确实无独显就用「仅云端档」，不下载本地权重",
    };
  }
  const tier = recommendTier(gpu.vramGb);
  if (tier.tier === "cloud") {
    return {
      status: "warn",
      detail: `${gpu.name} · ${gpu.vramGb} GB 显存偏小，本地生成容易爆显存`,
      fix: `建议用「${tier.label}」：${tier.note}`,
    };
  }
  return { status: "ok", detail: `${gpu.name} · ${gpu.vramGb} GB 显存 · 建议「${tier.label}」（${tier.note}）` };
}
