import type { FastifyInstance } from "fastify";
import { spawn, type ChildProcess } from "node:child_process";
import { createWriteStream, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { modelsDirUnder, pathLayout } from "../paths.js";

/**
 * ComfyUI 启停：工作台自己能把 ComfyUI 拉起来，双击应用就等于双击那个 bat。
 *
 * - ComfyUI 是本地图像/视频后端，离线时本地生成一律不可用（云端 provider 不受影响）。
 * - 默认随应用自动拉起一次（autoStart，可在顶栏关掉），之后可以手动启停。
 * - 进程句柄留在服务端内存里，服务重启会丢；此时如果 8188 已经在听，按「已在运行」处理，
 *   停止按钮也不会去动不是自己起的进程。
 */

export interface ComfyControlOptions {
  comfyUrl?: string;
  /** ComfyUI_windows_portable 目录，默认 <comfyOutputDir>/../../ComfyUI_windows_portable */
  comfyDir?: string;
  /** 模型目录，默认 <comfyDir>/../models/ComfyUI */
  modelsDir?: string;
  /** 成片输出目录（library/generated） */
  outputDir: string;
  /** 日志目录，默认 <dataDir>/logs */
  logDir: string;
  /** 记住「自动启动」开关的文件，默认 <dataDir>/comfy-settings.json */
  settingsPath: string;
  /** 首次没有设置文件时的默认值；安装版传 true，仓库开发默认 false */
  autoStartDefault?: boolean;
}

interface ComfyControlState {
  child: ChildProcess | null;
  startedAt: number | null;
  lastError: string;
  port: number;
  autoStart: boolean;
  settingsPath: string;
}

const DEFAULT_BASE = "http://127.0.0.1:8188";

function baseOf(options: ComfyControlOptions): string {
  const raw = options.comfyUrl ?? process.env.DAGUAHUB_COMFY_URL ?? process.env.COMFY_URL ?? DEFAULT_BASE;
  return raw.replace(/\/+$/, "");
}

function portOf(base: string): number {
  try {
    return Number(new URL(base).port || 8188);
  } catch {
    return 8188;
  }
}

async function reachable(base: string): Promise<boolean> {
  try {
    const response = await fetch(`${base}/system_stats`, { signal: AbortSignal.timeout(2500) });
    return response.ok;
  } catch {
    return false;
  }
}

export function registerComfyControl(app: FastifyInstance, options: ComfyControlOptions): void {
  const base = baseOf(options);
  const comfyDir = options.comfyDir ?? process.env.DAGUAHUB_COMFY_DIR ?? path.resolve(options.outputDir, "..", "..", "ComfyUI_windows_portable");
  const modelsDir = options.modelsDir ?? modelsDirUnder(path.resolve(comfyDir, ".."));
  const pythonExe = pathLayout.comfyPythonExe(comfyDir);
  const mainPy = pathLayout.comfyMainPy(comfyDir);
  const installed = existsSync(pythonExe) && existsSync(mainPy);

  const settingsPath = options.settingsPath;
  const defaultAutoStart = options.autoStartDefault ?? process.env.DAGUAHUB_COMFY_AUTOSTART === "1";

  function readAutoStart(): boolean {
    try {
      const raw = JSON.parse(readFileSync(settingsPath, "utf8")) as { autoStart?: unknown };
      if (typeof raw.autoStart === "boolean") return raw.autoStart;
    } catch {
      /* 没这个文件就用默认值 */
    }
    return defaultAutoStart;
  }

  function writeAutoStart(next: boolean): void {
    try {
      mkdirSync(path.dirname(settingsPath), { recursive: true });
      writeFileSync(settingsPath, JSON.stringify({ autoStart: next }, null, 2), "utf8");
    } catch (error) {
      app.log.warn({ err: error }, "写 comfy-settings.json 失败");
    }
  }

  const state: ComfyControlState = {
    child: null,
    startedAt: null,
    lastError: "",
    port: portOf(base),
    autoStart: readAutoStart(),
    settingsPath,
  };

  const alive = () => Boolean(state.child && state.child.exitCode === null);

  function launch(): { ok: true; pid?: number; log?: string } | { ok: false; error: string } {
    if (!installed) {
      state.lastError = `没找到 ComfyUI：${comfyDir}`;
      return { ok: false, error: state.lastError };
    }
    mkdirSync(options.logDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const logPath = path.join(options.logDir, `comfy-${stamp}.log`);
    const log = createWriteStream(logPath, { flags: "a" });
    const args = [
      "-s",
      mainPy,
      "--windows-standalone-build",
      "--disable-auto-launch",
      "--listen",
      "127.0.0.1",
      "--port",
      String(state.port),
      "--models-directory",
      modelsDir,
      "--output-directory",
      options.outputDir,
    ];
    let child: ChildProcess;
    try {
      child = spawn(pythonExe, args, { cwd: comfyDir, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    } catch (error) {
      state.lastError = error instanceof Error ? error.message : String(error);
      return { ok: false, error: state.lastError };
    }
    state.child = child;
    child.stdout?.pipe(log);
    child.stderr?.pipe(log);
    state.startedAt = Date.now();
    state.lastError = "";
    child.on("exit", (code) => {
      if (code !== 0 && code !== null) state.lastError = `ComfyUI 退出，代码 ${code}（日志 ${logPath}）`;
      state.child = null;
    });
    return { ok: true, pid: child.pid, log: logPath };
  }

  async function ensureStarted(): Promise<{ ok: boolean; already?: boolean; starting?: boolean; pid?: number; log?: string; error?: string }> {
    if (await reachable(base)) return { ok: true, already: true };
    if (alive()) return { ok: true, starting: true, pid: state.child?.pid };
    const result = launch();
    if (!result.ok) return { ok: false, error: result.error };
    return { ok: true, starting: true, pid: result.pid, log: result.log };
  }

  app.get("/api/comfy/control", async () => ({
    online: await reachable(base),
    installed,
    running: alive(),
    pid: state.child?.pid ?? null,
    startedAt: state.startedAt,
    dir: comfyDir,
    url: base,
    autoStart: state.autoStart,
    error: state.lastError,
  }));

  app.post("/api/comfy/control/start", async (_request, reply) => {
    const result = await ensureStarted();
    if (!result.ok) {
      return reply.code(409).send({
        error: "这台机器上没找到 ComfyUI 便携包。",
        hint: "把 ComfyUI_windows_portable 放到数据目录下，或在 设置 → 文本模型 里把 ComfyUI 地址指到已在运行的实例。",
        dir: comfyDir,
      });
    }
    return result;
  });

  app.post<{ Body: { enabled?: unknown } }>("/api/comfy/control/autostart", async (request) => {
    state.autoStart = request.body?.enabled === true;
    writeAutoStart(state.autoStart);
    if (state.autoStart) await ensureStarted();
    return { ok: true, autoStart: state.autoStart };
  });

  app.post("/api/comfy/control/stop", async () => {
    const pid = state.child?.pid;
    if (!pid) return { ok: true, stopped: false, reason: "不是工作台启动的进程，没动它" };
    try {
      spawn("taskkill", ["/pid", String(pid), "/t", "/f"], { windowsHide: true });
    } catch {
      /* 进程可能已经退了 */
    }
    state.child = null;
    state.startedAt = null;
    return { ok: true, stopped: true, pid };
  });

  // 随应用自动拉起：等 Hub 自己先起稳，再拉 ComfyUI，别抢启动时的 CPU。
  if (state.autoStart && installed) {
    setTimeout(() => {
      void ensureStarted().then((result) => {
        if (!result.ok) app.log.warn({ error: result.error }, "自动启动 ComfyUI 失败");
      });
    }, 2500).unref?.();
  }
}
