import type { FastifyInstance } from "fastify";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { DoctorCheck, DoctorReport } from "@daguahub/core";
import { ffmpegBin, runFfmpeg } from "../ffmpeg.js";
import { resolveFontFile } from "../editor/text.js";
import { describeGpu, detectGpu, type GpuInfo } from "./gpu.js";

/**
 * 环境体检：把「为什么跑不起来」变成一张能照着做的清单。
 *
 * 设计边界：
 *  - 只读探测 + 一次临时文件写入（测根目录可写），不装任何依赖、不改任何配置。
 *  - 每条都带一句 `fix`，写用户能执行的命令或动作，不写「请联系管理员」。
 *  - 缺引擎（engine-host）只是 warn 不是 missing：当前主链路走本机 ComfyUI，引擎是可选加速层。
 */

export interface DoctorSource {
  root: string;
  platform: string;
  node: string;
  dataDir: string;
  generatedDir: string;
  modelsDir: string;
  comfyAppDir: string;
  /** 字体探测结果（编辑器烧字幕要用）。 */
  fontFile: string | null;
  ffmpeg: { bin: string; ok: boolean; version?: string; error?: string };
  diskFreeGb: number | null;
  /** 本机 NVIDIA 显卡（探不到为 null，纯云端也能出片）。 */
  gpu: GpuInfo | null;
  writable: boolean;
  comfyAppExists: boolean;
  engineHostExists: boolean;
  /** 引擎进程入口（用于在报告里直接显示它在哪）。 */
  engineHostPath: string;
}

export interface DoctorInputs {
  root: string;
  dataDir: string;
  generatedDir: string;
  modelsDir: string;
  comfyAppDir: string;
  engineHostPath: string;
}

const MIN_DISK_GB = 20;

/** child 是否在 parent 之下（用于判定「数据是否都落在便携根里」）。 */
function isInside(parent: string, child: string): boolean {
  const rel = path.relative(path.resolve(parent), path.resolve(child));
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

function check(id: string, label: string, status: DoctorCheck["status"], detail: string, fix?: string): DoctorCheck {
  const result: DoctorCheck = { id, label, status, detail };
  if (fix) result.fix = fix;
  return result;
}

/** 纯函数：把探测结果翻译成体检报告。路由与测试共用同一份判定，避免「测试过、线上不过」。 */
export function buildDoctorReport(source: DoctorSource, now = Date.now()): DoctorReport {
  const checks: DoctorCheck[] = [];

  checks.push(
    source.writable
      ? check("root-writable", "数据目录可写", "ok", source.dataDir)
      : check("root-writable", "数据目录可写", "missing", `无法写入 ${source.dataDir}`, "换一个非系统盘目录，或给当前用户写权限"),
  );

  // 便携模式：数据目录是否整个落在程序根里（便携包删文件夹即卸载，数据不能漏到系统盘）。
  checks.push(
    isInside(source.root, source.dataDir) && isInside(source.root, source.modelsDir)
      ? check("portable-mode", "便携模式", "ok", `数据都在程序目录内：${source.root}`)
      : check(
          "portable-mode",
          "便携模式",
          "warn",
          `数据目录在程序目录之外（${source.dataDir}），删程序目录不会带走数据`,
          "便携包请用「启动 DAGUA.cmd」启动，它会设置 DAGUAHUB_DATA/LIBRARY/MODELS 到程序目录内",
        ),
  );

  checks.push(
    source.ffmpeg.ok
      ? check("ffmpeg", "FFmpeg", "ok", `${source.ffmpeg.bin}${source.ffmpeg.version ? ` · ${source.ffmpeg.version}` : ""}`)
      : check(
          "ffmpeg",
          "FFmpeg",
          "missing",
          source.ffmpeg.error ? `${source.ffmpeg.bin} 不可用：${source.ffmpeg.error}` : `${source.ffmpeg.bin} 不可用`,
          "把 ffmpeg.exe 放到安装根目录的 bin/ 下，或设置 DAGUAHUB_FFMPEG 指向它",
        ),
  );

  checks.push(
    source.fontFile
      ? check("fonts", "字幕字体", "ok", source.fontFile)
      : check("fonts", "字幕字体", "warn", "没找到可用的中文字体，出片时字幕/文字会失败", "把任意中文字体（如 simhei.ttf）放进安装根目录 fonts/，或设置 DAGUAHUB_FONT"),
  );

  checks.push(
    source.comfyAppExists
      ? check("comfyui", "ComfyUI", "ok", source.comfyAppDir)
      : check("comfyui", "ComfyUI", "warn", `没找到 ${source.comfyAppDir}，本地生成会不可用（云模型不受影响）`, "从模型中心下载便携版，或首次启动时让安装器装到安装根目录"),
  );

  checks.push(
    source.engineHostExists
      ? check("engine-host", "FreeVideo 引擎", "ok", source.engineHostPath)
      : check("engine-host", "FreeVideo 引擎", "warn", "引擎进程未安装，当前走本机 ComfyUI + 云端模型", "想用 VDN-H3 8 步加速时再装引擎组件"),
  );

  checks.push(
    source.diskFreeGb !== null && source.diskFreeGb >= MIN_DISK_GB
      ? check("disk", "磁盘余量", "ok", `可用 ${source.diskFreeGb.toFixed(1)} GB`)
      : check(
          "disk",
          "磁盘余量",
          "warn",
          source.diskFreeGb === null ? "读不到磁盘余量" : `只剩 ${source.diskFreeGb.toFixed(1)} GB，模型与成片容易写满`,
          `清理到至少 ${MIN_DISK_GB} GB 可用空间`,
        ),
  );

  const gpu = describeGpu(source.gpu);
  checks.push(check("gpu", "显卡", gpu.status, gpu.detail, gpu.fix));

  checks.push(
    fs.existsSync(source.modelsDir)
      ? check("models", "模型目录", "ok", source.modelsDir)
      : check("models", "模型目录", "warn", `模型目录还不存在：${source.modelsDir}`, "在模型中心登记一个已有模型目录，或让它随首次下载自动创建"),
  );

  return {
    ready: checks.every(item => item.status !== "missing"),
    root: source.root,
    platform: source.platform,
    node: source.node,
    checkedAt: now,
    checks,
  };
}

/** 探测：写一个临时文件再删掉，别用 accessSync（Windows 上目录只读也能通过）。 */
function probeWritable(dir: string): boolean {
  try {
    fs.mkdirSync(dir, { recursive: true });
    const probe = path.join(dir, `.doctor-${process.pid}-${Date.now()}`);
    fs.writeFileSync(probe, "ok");
    fs.unlinkSync(probe);
    return true;
  } catch {
    return false;
  }
}

function diskFreeGb(dir: string): number | null {
  try {
    const stats = fs.statfsSync(dir);
    return (stats.bavail * stats.bsize) / 1024 ** 3;
  } catch {
    return null;
  }
}

async function probeFfmpeg(bin: string): Promise<DoctorSource["ffmpeg"]> {
  const result = await runFfmpeg(["-version"], { bin, timeoutMs: 8000 });
  if (result.code !== 0) return { bin, ok: false, error: result.stderr.split("\n")[0]?.slice(0, 160) || `exit ${result.code}` };
  const first = result.stderr.split("\n")[0] ?? "";
  const version = /ffmpeg version (\S+)/.exec(first)?.[1];
  return { bin, ok: true, version };
}

export async function inspectEnvironment(inputs: DoctorInputs): Promise<DoctorReport> {
  const bin = ffmpegBin();
  const [ffmpeg, gpu] = await Promise.all([probeFfmpeg(bin), detectGpu()]);
  return buildDoctorReport({
    root: inputs.root,
    platform: `${os.type()} ${os.release()} ${process.arch}`,
    node: process.version,
    dataDir: inputs.dataDir,
    generatedDir: inputs.generatedDir,
    modelsDir: inputs.modelsDir,
    comfyAppDir: inputs.comfyAppDir,
    fontFile: resolveFontFile(),
    ffmpeg,
    diskFreeGb: diskFreeGb(inputs.dataDir),
    gpu,
    writable: probeWritable(inputs.dataDir),
    comfyAppExists: fs.existsSync(inputs.comfyAppDir),
    engineHostExists: fs.existsSync(inputs.engineHostPath),
    engineHostPath: inputs.engineHostPath,
  });
}

export function registerDoctor(app: FastifyInstance, inputs: DoctorInputs): void {
  app.get("/api/system/doctor", async () => {
    return inspectEnvironment(inputs);
  });
}
