/**
 * 模型中心：本机配置探测 + 可选模型清单 + 「这个卡适合什么」的推荐。
 *
 * 只做三件事，不碰推理：
 * 1. 读硬件（nvidia-smi 拿显卡与显存；CPU/内存走 Node 的 os，不启 PowerShell，省得起进程）；
 * 2. 把 `modelHubCatalog` 的条目与磁盘（已装 / 未装）合起来，按显存给 recommended 标记；
 * 3. 把可一键装的条目注册进 downloader（复用断点续传与镜像），前端调 `/api/downloads/start` 即可。
 *
 * 判断「装好了能不能用」不靠猜：ComfyUI 那类模型只要文件落到对应目录，`/object_info` 立刻列出来，
 * 这一步在阶段54 里实测过（丢文件 → 立刻出现在 LoraLoader 的列表里 → 删掉 → 立刻消失）。
 */
import type { AudioHubRow, HardwareSummary } from "@daguahub/core";
import { execFileSync } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import { resolveAudioDir } from "./audioBackend.js";
import type { ResourceItem } from "../modelCatalog.js";
import { HUB_MODELS, type HubModel } from "../modelHubCatalog.js";
import { readAudioModelSpecs } from "../modelHubAudio.js";

export interface ModelHubOptions {
  /** ComfyUI 模型根目录（<数据根>/models/ComfyUI） */
  modelsRoot: string;
  /** 可选：探测 ComfyUI 是否在线（失败即视为离线，不影响清单本身） */
  comfyOnline?: () => Promise<boolean>;
  /** Aixora Studio 根目录：给了才挂「音频模型」区（specs 直接读磁盘，离线也能列全） */
  audioDir?: string;
  /** Aixora WebUI 地址：在线时叠加 installed / incomplete 状态 */
  audioUrl?: string;
}

export type { HardwareSummary };

export type HardwareTier = "cpu" | "basic" | "standard" | "high" | "ultra";

let cachedHardware: HardwareSummary | null = null;

/** nvidia-smi 一次调用拿到显卡名 / 显存 / 驱动；没有 N 卡就返回空字段，由上层降级。 */
export function detectHardware(): HardwareSummary {
  if (cachedHardware) return cachedHardware;
  const cpus = os.cpus();
  const info: HardwareSummary = {
    gpuName: "",
    vramMiB: 0,
    driver: "",
    cpuName: cpus[0]?.model?.trim() ?? "",
    cpuCores: cpus.length,
    ramMiB: Math.round(os.totalmem() / 1024 / 1024),
    platform: `${os.type()} ${os.release()}`,
  };
  try {
    const out = execFileSync(
      "nvidia-smi",
      ["--query-gpu=name,memory.total,driver_version", "--format=csv,noheader,nounits"],
      { encoding: "utf8", timeout: 4000, windowsHide: true },
    ).trim();
    const first = out.split(/\r?\n/)[0] ?? "";
    const [gpuName, vram, driver] = first.split(",").map((part) => part.trim());
    if (gpuName) info.gpuName = gpuName;
    const mib = Number(vram);
    if (Number.isFinite(mib)) info.vramMiB = mib;
    if (driver) info.driver = driver;
  } catch {
    // 没装驱动 / 没 N 卡：保持空，推荐逻辑会走 cpu 档
  }
  cachedHardware = info;
  return info;
}

export function hardwareTier(vramMiB: number): HardwareTier {
  const gib = vramMiB / 1024;
  if (gib >= 23) return "ultra";
  if (gib >= 15) return "high";
  if (gib >= 11) return "standard";
  if (gib >= 7) return "basic";
  return "cpu";
}

const TIER_LABEL: Record<HardwareTier, string> = {
  cpu: "没有独显，只能跑轻量模型",
  basic: "入门独显：小模型 / 加速 LoRA 为主",
  standard: "主流独显：SDXL、7B 级 LLM 都能跑",
  high: "大显存：开 FLUX 也能整卡加载",
  ultra: "顶配：视频与 30B 级模型有余量",
};

export function tierLabel(tier: HardwareTier): string {
  return TIER_LABEL[tier];
}

/** 把清单条目转成下载器认得的形状（root=models / llm，relativePath 照 ComfyUI 层级）。 */
export function hubDownloadItems(): ResourceItem[] {
  return HUB_MODELS.filter((model) => model.runtime === "comfyui").map((model) => ({
    id: model.id,
    name: model.name,
    kind: "model",
    root: "models",
    group: "hub",
    relativePath: model.relativePath,
    sourceFile: model.fileInRepo,
    license: model.license,
    source: model.repo,
    requiredFor: [],
    downloads: [],
    note: model.note,
    installable: true,
  }));
}

export interface HubRow extends HubModel {
  installed: boolean;
  bytes: number;
  recommended: boolean;
  /** 可一键装（运行时已接 + 有直链） */
  installableNow: boolean;
  /** 为什么不能一键装 / 为什么只是勉强能跑 */
  reason: string;
  /** 分类标签（图片 / 视频 / 音频 / 音乐 / 文字 / 工具） */
  tags: string[];
}

/** 音频模型行：spec 的静态字段 + 在线核对出的就位状态（形状统一在 @daguahub/core 的 contracts.ts）。 */
export type { AudioHubRow };

/** HUB 条目的 tasks → 分类标签。 */
const TASK_TAG: Record<string, string> = {
  image: "图片",
  video: "视频",
  text: "文字",
  audio: "音频",
  music: "音乐",
  upscale: "图片",
};

function hubTags(model: HubModel): string[] {
  const out: string[] = [];
  for (const task of model.tasks) {
    const tag = TASK_TAG[task] ?? "工具";
    if (!out.includes(tag)) out.push(tag);
  }
  return out.length > 0 ? out : ["工具"];
}

export function registerModelHub(app: FastifyInstance, options: ModelHubOptions): void {
  const resolveTarget = (model: HubModel) => {
    const base = model.runtime === "llm" ? path.resolve(options.modelsRoot, "..", "llm") : options.modelsRoot;
    return path.resolve(base, model.relativePath);
  };

  app.get("/api/model-hub", async () => {
    const hardware = detectHardware();
    const tier = hardwareTier(hardware.vramMiB);
    const vramGib = hardware.vramMiB / 1024;
    const comfyOnline = options.comfyOnline ? await options.comfyOnline().catch(() => false) : false;

    // 音频模型区：specs 永远从磁盘读（后端离线也列得全），在线时再叠加就位状态。
    // main.cjs 按数据根拼的 <数据根>/Aixora-Studio 在本机可能不存在（装在别处），
    // 这里走与音频后端同一条回退链找到真实位置，否则清单会读空。
    const audioDir = options.audioDir ? resolveAudioDir(options.audioDir) : "";
    const specsDir = audioDir ? path.join(audioDir, "model_specs") : "";
    const specs = readAudioModelSpecs(specsDir);
    let audioOnline = false;
    const liveById = new Map<
      string,
      { installed: boolean; incomplete: boolean; sizeBytes: number | null; minVramGb: number | null }
    >();
    if (specs.length > 0 && options.audioUrl) {
      try {
        const health = await fetch(`${options.audioUrl}/api/workbench/health`, {
          signal: AbortSignal.timeout(2500),
        });
        audioOnline = health.ok;
      } catch {
        audioOnline = false;
      }
      if (audioOnline) {
        try {
          const res = await fetch(`${options.audioUrl}/api/workbench/catalog`, {
            signal: AbortSignal.timeout(6000),
          });
          const payload = (await res.json()) as { models?: Array<Record<string, unknown>> };
          for (const entry of payload.models ?? []) {
            const id = String(entry.id ?? "");
            if (!id) continue;
            liveById.set(id, {
              installed: entry.installed === true,
              incomplete: entry.incomplete === true,
              sizeBytes: typeof entry.size_bytes === "number" ? entry.size_bytes : null,
              minVramGb: typeof entry.min_vram_gb === "number" ? entry.min_vram_gb : null,
            });
          }
        } catch {
          /* 清单拿不到就全当未知，不拦着页面 */
        }
      }
    }
    // 匹配要宽容：catalog 的 id 常用连字符（breeze-tts），spec 的 family 用下划线（breeze_tts），
    // 还有 clone/design 变体（breeze-tts-clone）与版本尾巴（index-tts2.5 vs index_tts2）。
    const normKey = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, "");
    const liveEntries = [...liveById.entries()];
    const matchLive = (specId: string) => {
      const specKey = normKey(specId);
      // 前缀互咬本身就覆盖全等（相等时 startsWith 成立），别先全等短路——
      // 否则 index-tts2（未装）会挡住 index-tts2.5（已装）这样的版本兄弟。
      let hits =
        specKey.length >= 6
          ? liveEntries.filter(([id]) => {
              const key = normKey(id);
              return key.startsWith(specKey) || specKey.startsWith(key);
            })
          : liveEntries.filter(([id]) => normKey(id) === specKey);
      if (hits.length === 0 && specId.startsWith("builtin_")) {
        // builtin 工具族：catalog 拆成多个 builtin-<name> 条目，任一在就算这个族在。
        hits = liveEntries.filter(([id]) => id.startsWith("builtin-"));
      }
      if (hits.length === 0) return undefined;
      return {
        installed: hits.some(([, data]) => data.installed),
        incomplete: hits.some(([, data]) => data.incomplete),
        sizeBytes: hits.map(([, data]) => data.sizeBytes).find((v) => typeof v === "number") ?? null,
        minVramGb: hits.map(([, data]) => data.minVramGb).find((v) => typeof v === "number") ?? null,
      };
    };
    const audioRows: AudioHubRow[] = specs.map((spec) => {
      const live = matchLive(spec.id);
      return {
        ...spec,
        installed: live ? live.installed : false,
        incomplete: live ? live.incomplete : false,
        known: live !== undefined,
        sizeBytes: live?.sizeBytes ?? null,
        minVramGb: live?.minVramGb ?? null,
      };
    });

    const rows: HubRow[] = HUB_MODELS.map((model) => {
      const target = resolveTarget(model);
      let installed = false;
      let bytes = 0;
      if (existsSync(target)) {
        try {
          const stat = statSync(target);
          installed = stat.size > 0;
          bytes = stat.size;
        } catch {
          installed = false;
        }
      }
      const fits = vramGib <= 0 ? model.minVramGiB <= 0 : vramGib + 0.5 >= model.minVramGiB;
      const runtimeReady = model.runtime === "comfyui" ? comfyOnline : false;
      const reason = !fits
        ? `需要约 ${model.minVramGiB} GB 显存，本机 ${(vramGib || 0).toFixed(1)} GB`
        : model.runtime === "llm"
          ? "需要本地文本推理后端（下一步接），先只登记不下载"
          : model.runtime === "aixora"
            ? "需要音频后端（Aixora），下一步接"
            : comfyOnline
              ? "下载到模型目录后画布立刻可用"
              : "ComfyUI 未上线：先启动再装";
      return {
        ...model,
        installed,
        bytes,
        recommended: fits && model.runtime === "comfyui",
        installableNow: model.runtime === "comfyui" && fits,
        reason,
        tags: hubTags(model),
      };
    });

    return {
      hardware,
      tier,
      tierLabel: TIER_LABEL[tier],
      runtime: {
        comfyui: { online: comfyOnline },
        aixora: { online: audioOnline, dir: audioDir || null },
      },
      models: rows,
      audio: audioRows,
    };
  });
}
