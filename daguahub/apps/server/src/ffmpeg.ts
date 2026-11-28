import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

/**
 * 全仓唯一的 ffmpeg 可执行文件解析。
 * 优先级：显式环境变量 → 安装根 <root>/bin（便携分发把 ffmpeg 收在这里）→ 已知开发机位置 → PATH。
 * 便携根靠 DAGUAHUB_ROOT 传入（桌面壳与安装器都会设），不在这里猜目录。
 */
export function ffmpegBin(): string {
  const fromEnv = (process.env.DAGUAHUB_FFMPEG ?? "").trim();
  if (fromEnv && existsSync(fromEnv)) return fromEnv;
  const root = (process.env.DAGUAHUB_ROOT ?? "").trim();
  if (root) {
    for (const name of ["ffmpeg.exe", "ffmpeg"]) {
      const candidate = path.join(root, "bin", name);
      if (existsSync(candidate)) return candidate;
    }
  }
  const candidates = [
    path.join(homedir(), "miniconda3", "Library", "bin", "ffmpeg.exe"),
    path.join(homedir(), "miniconda3", "Library", "bin", "ffmpeg"),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return "ffmpeg";
}

export interface FfmpegResult {
  code: number;
  stdout: Buffer;
  stderr: string;
}

/** 跑一次 ffmpeg 并收集结果；统一超时与错误字符串，避免各模块各写一套。 */
export function runFfmpeg(
  args: string[],
  options: { timeoutMs?: number; collectStdout?: boolean; bin?: string } = {},
): Promise<FfmpegResult> {
  const bin = options.bin ?? ffmpegBin();
  const timeoutMs = options.timeoutMs ?? 120_000;
  return new Promise(resolve => {
    const child = spawn(bin, args, { windowsHide: true });
    const out: Buffer[] = [];
    let stderr = "";
    const timer = setTimeout(() => child.kill(), timeoutMs);
    child.stdout?.on("data", chunk => { if (options.collectStdout) out.push(chunk as Buffer); });
    child.stderr?.on("data", chunk => { stderr = (stderr + String(chunk)).slice(-8000); });
    child.on("error", error => { clearTimeout(timer); resolve({ code: -1, stdout: Buffer.alloc(0), stderr: String(error) }); });
    child.on("close", code => { clearTimeout(timer); resolve({ code: code ?? -1, stdout: Buffer.concat(out), stderr }); });
  });
}
