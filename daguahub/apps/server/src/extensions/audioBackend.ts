import type { FastifyInstance } from "fastify";
import { exec, spawn, type ChildProcess } from "node:child_process";
import { createWriteStream, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

/**
 * 音频后端（Aixora Studio / audio.cpp workbench）托管。
 *
 * 形状跟 comfyControl.ts 一致：探活 → 一键启动 → 停止 → 记住「随应用启动」。
 * 差别在于它的停止方式：它自带 `workbench_launcher.py --diagnostic --stop`，
 * 比自己 taskkill 干净（会释放实例锁），所以优先走那条，超时再退回到杀进程。
 *
 * 两个必须设的环境变量：
 * - AUDIOCPP_NO_BROWSER=1       别让它自己弹一个浏览器标签
 * - AUDIOCPP_DISABLE_REALTIME=1 它默认会在 8765 起实时语音服务，而 8765 是安装版 Hub 的端口
 */

/** 音频后端的目录回退链：给定的位置没装就依次试同级、上上级、本机约定位置。
 *  modelHub 读 model_specs 时用同一条链，避免 main.cjs 按数据根拼出来的
 *  <数据根>/Aixora-Studio（本机不存在）让清单读空。 */
export function resolveAudioDir(given: string): string {
  const candidates = [
    given,
    path.resolve(given, "..", "Aixora-Studio"),
    path.resolve(given, "..", "..", "Aixora-Studio"),
    "E:/Aixora-Studio",
  ];
  const looksInstalled = (dir: string) =>
    existsSync(path.join(dir, "venv", "python.exe")) && existsSync(path.join(dir, "webui", "workbench_launcher.py"));
  return candidates.find(looksInstalled) ?? given;
}

/** 注册完交回给生成链路用的最小句柄：地址 + 探活并拉起到在线。 */
export interface AudioBackendHandle {
  /** 去掉尾斜杠的工作台地址，如 http://127.0.0.1:7899 */
  base: string;
  /** 回退链解析后的真实安装目录（给 modelHub 读 model_specs 用）。 */
  dir: string;
  /** 已在线直接过；没起就拉起来等它在线（约 70 秒上限）。 */
  ensureOnline(): Promise<{ ok: boolean; error?: string; hint?: string; dir?: string }>;
  /** 清掉父进程已退出的 audiocpp_server 孤儿（旧工作台留下的常驻后端），返回清了几个。
   *  孤儿占着 8088 时，当前工作台每个模型任务都会报「外部 server 占用」拒绝启动。 */
  sweepOrphanServers(): Promise<number>;
}

export interface AudioBackendOptions {
  /** Aixora Studio 根目录，默认 <repo>/../Aixora-Studio */
  audioDir?: string;
  /** 服务地址，默认 http://127.0.0.1:7899 */
  audioUrl?: string;
  /** 音频模型目录；不给就用它自带的 <audioDir>/models */
  modelsDir?: string;
  /** 日志目录 */
  logDir: string;
  /** 记住「自动启动」开关的文件 */
  settingsPath: string;
  /** 首次没有设置文件时的默认值；安装版传 true */
  autoStartDefault?: boolean;
}

interface AudioBackendState {
  child: ChildProcess | null;
  startedAt: number | null;
  lastError: string;
  port: number;
  autoStart: boolean;
}

interface WorkbenchStatus {
  server?: { text?: string; model?: string | null };
  hardware?: { vram_gb?: number; backend?: string; name?: string };
  busy?: boolean;
  job?: { id?: string; task?: string; model?: string; state?: string } | null;
}

/** Aixora WebUI 的默认地址；index.ts 给 modelHub 传 audioUrl 时复用同一个值。 */
export const DEFAULT_AUDIO_URL = "http://127.0.0.1:7899";

function baseOf(options: AudioBackendOptions): string {
  const raw = options.audioUrl ?? process.env.DAGUAHUB_AUDIO_URL ?? DEFAULT_AUDIO_URL;
  return raw.replace(/\/+$/, "");
}

function portOf(base: string): number {
  try {
    return Number(new URL(base).port || 7899);
  } catch {
    return 7899;
  }
}

async function getJson<T>(url: string, timeoutMs = 2500): Promise<T | null> {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    if (!response.ok) return null;
    return (await response.json()) as T;
  } catch {
    return null;
  }
}

export function registerAudioBackend(app: FastifyInstance, options: AudioBackendOptions): AudioBackendHandle {
  const base = baseOf(options);
  const given = options.audioDir ?? process.env.DAGUAHUB_AUDIO_DIR ?? path.resolve(options.logDir, "..", "..", "Aixora-Studio");
  // 安装版默认指向 <数据根>/Aixora-Studio，但很多人把它放在数据根旁边的同级目录，
  // 所以用同一条回退链，谁先找到 python + launcher 就用谁；最后一档是本机约定位置，
  // 开源用户没装就用不到它（面板会显示「没找到」并给出目录提示）。
  const audioDir = resolveAudioDir(given);
  const pythonExe = path.join(audioDir, "venv", "python.exe");
  const launcher = path.join(audioDir, "webui", "workbench_launcher.py");
  const looksInstalled = (dir: string) =>
    existsSync(path.join(dir, "venv", "python.exe")) && existsSync(path.join(dir, "webui", "workbench_launcher.py"));
  const installed = looksInstalled(audioDir);

  const defaultAutoStart = options.autoStartDefault ?? process.env.DAGUAHUB_AUDIO_AUTOSTART === "1";

  function readAutoStart(): boolean {
    try {
      const raw = JSON.parse(readFileSync(options.settingsPath, "utf8")) as { autoStart?: unknown };
      if (typeof raw.autoStart === "boolean") return raw.autoStart;
    } catch {
      /* 没这个文件就用默认值 */
    }
    return defaultAutoStart;
  }

  function writeAutoStart(next: boolean): void {
    try {
      mkdirSync(path.dirname(options.settingsPath), { recursive: true });
      writeFileSync(options.settingsPath, JSON.stringify({ autoStart: next }, null, 2), "utf8");
    } catch (error) {
      app.log.warn({ err: error }, "写 audio-settings.json 失败");
    }
  }

  const state: AudioBackendState = {
    child: null,
    startedAt: null,
    lastError: "",
    port: portOf(base),
    autoStart: readAutoStart(),
  };

  const alive = () => Boolean(state.child && state.child.exitCode === null);
  const online = async () => (await getJson(`${base}/api/workbench/health`)) !== null;

  function launch(): { ok: true; pid?: number; log?: string } | { ok: false; error: string } {
    if (!installed) {
      state.lastError = `没找到音频后端：${audioDir}`;
      return { ok: false, error: state.lastError };
    }
    // 起之前先清一次孤儿后端：旧工作台留下的 audiocpp_server 占着 8088，起来也干不了活。
    void sweepOrphanServers().catch(() => undefined);
    mkdirSync(options.logDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const logPath = path.join(options.logDir, `audio-${stamp}.log`);
    const log = createWriteStream(logPath, { flags: "a" });
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      AUDIOCPP_UI_PORT: String(state.port),
      AUDIOCPP_NO_BROWSER: "1",
      AUDIOCPP_DISABLE_REALTIME: "1",
      PYTHONUNBUFFERED: "1",
    };
    if (options.modelsDir) {
      // 模型整合：写入目录统一挪到我们的 models/audio 之后，它自带的 models/ 里
      // 已经装好的模型要靠搜索根继续可用，不用重新下载。
      try {
        mkdirSync(options.modelsDir, { recursive: true });
      } catch {
        /* 建不出来时它自己会回退到默认目录，这里不拦启动 */
      }
      env.AUDIOCPP_MODELS_ROOT = options.modelsDir;
      const ownModels = path.join(audioDir, "models");
      const extra = (process.env.AUDIOCPP_MODEL_SEARCH_ROOTS ?? "")
        .split(path.delimiter)
        .filter(Boolean);
      env.AUDIOCPP_MODEL_SEARCH_ROOTS = [ownModels, ...extra.filter((item) => item !== ownModels)].join(path.delimiter);
    }
    let child: ChildProcess;
    try {
      child = spawn(pythonExe, [launcher, "--diagnostic"], { cwd: audioDir, env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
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
      if (code !== 0 && code !== null) state.lastError = `音频后端退出，代码 ${code}（日志 ${logPath}）`;
      state.child = null;
    });
    return { ok: true, pid: child.pid, log: logPath };
  }

  async function ensureStarted(): Promise<{ ok: boolean; already?: boolean; starting?: boolean; pid?: number; log?: string; error?: string }> {
    if (await online()) return { ok: true, already: true };
    if (alive()) return { ok: true, starting: true, pid: state.child?.pid };
    const result = launch();
    if (!result.ok) return { ok: false, error: result.error };
    return { ok: true, starting: true, pid: result.pid, log: result.log };
  }

  /** 给生成链路用：确保工作台在线（没起就拉起来等），生成前调它一次。 */
  async function ensureOnline(): Promise<{ ok: boolean; error?: string; hint?: string; dir?: string }> {
    if (await online()) return { ok: true };
    if (!installed) {
      return {
        ok: false,
        error: "这台机器上没找到音频后端。",
        hint: "把 Aixora-Studio 放到数据根目录下（或在 设置 → 音频后端 里把目录指过去），然后重试。",
        dir: audioDir,
      };
    }
    const result = await ensureStarted();
    if (!result.ok) return { ok: false, error: result.error };
    const deadline = Date.now() + 70_000;
    while (Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 2000));
      if (await online()) return { ok: true };
    }
    return { ok: false, error: "音频后端启动超时（等了 70 秒还没在线）。" };
  }

  /** 清掉父进程已退出的 audiocpp_server（旧工作台留下的常驻后端孤儿）。
   *  判定只看「父进程已死」这一条：当前工作台自己拉起来的后端父进程都活着，不会误伤。
   *  注意：powershell 命令里不能出现嵌套双引号（cmd 转义会把它弄坏，Filter 绑不上参数），
   *  单引号用 [char]39 拼，父进程存活用 Get-Process 判。 */
  async function sweepOrphanServers(): Promise<number> {
    const orphans = await new Promise<number[]>((resolve) => {
      exec(
        [
          "powershell -NoProfile -Command \"",
          "Get-CimInstance Win32_Process -Filter ('Name=' + [char]39 + 'audiocpp_server.exe' + [char]39) | ForEach-Object {",
          "  if (-not (Get-Process -Id $_.ParentProcessId -ErrorAction SilentlyContinue)) { [Console]::WriteLine($_.ProcessId) }",
          "}",
          "\"",
        ].join(" "),
        { windowsHide: true, timeout: 20_000 },
        (error, stdout) => {
          if (error) return resolve([]);
          resolve(
            stdout
              .split(/\r?\n/)
              .map((line) => Number(line.trim()))
              .filter((pid) => Number.isFinite(pid) && pid > 0),
          );
        },
      );
    });
    let cleaned = 0;
    for (const pid of orphans) {
      await new Promise<void>((resolve) => {
        try {
          const killer = spawn("taskkill", ["/pid", String(pid), "/f"], { windowsHide: true, stdio: "ignore" });
          killer.on("exit", () => { cleaned += 1; resolve(); });
          killer.on("error", () => resolve());
        } catch {
          resolve();
        }
      });
    }
    if (cleaned > 0) app.log.warn(`清掉 ${cleaned} 个残留的旧模型服务（audiocpp_server）`);
    return cleaned;
  }

  /** 先让它自己收尾（释放实例锁），10 秒没退再杀。 */
  async function gracefulStop(): Promise<boolean> {
    if (!installed) return false;
    return new Promise<boolean>((resolve) => {
      let settled = false;
      const done = (value: boolean) => {
        if (settled) return;
        settled = true;
        resolve(value);
      };
      let stopper: ChildProcess;
      try {
        stopper = spawn(pythonExe, [launcher, "--diagnostic", "--stop"], {
          cwd: audioDir,
          env: { ...process.env, AUDIOCPP_UI_PORT: String(state.port) },
          windowsHide: true,
          stdio: "ignore",
        });
      } catch {
        return done(false);
      }
      stopper.on("exit", () => done(true));
      stopper.on("error", () => done(false));
      setTimeout(() => done(false), 10_000).unref?.();
    });
  }

  app.get("/api/audio/backend", async () => {
    const health = await getJson<{ application?: string; runtime_revision?: string }>(`${base}/api/workbench/health`);
    const status = health ? await getJson<WorkbenchStatus>(`${base}/api/workbench/status`, 4000) : null;
    return {
      online: Boolean(health),
      installed,
      running: alive(),
      pid: state.child?.pid ?? null,
      startedAt: state.startedAt,
      dir: audioDir,
      url: base,
      modelsDir: options.modelsDir ?? path.join(audioDir, "models"),
      autoStart: state.autoStart,
      error: state.lastError,
      application: health?.application ?? null,
      version: health?.runtime_revision ? health.runtime_revision.slice(0, 12) : null,
      hardware: status?.hardware ?? null,
      serverText: status?.server?.text ?? null,
      serverModel: status?.server?.model ?? null,
      busy: status?.busy ?? false,
      job: status?.job ?? null,
    };
  });

  app.post("/api/audio/backend/start", async (_request, reply) => {
    const result = await ensureStarted();
    if (!result.ok) {
      return reply.code(409).send({
        error: "这台机器上没找到音频后端。",
        hint: "把 Aixora-Studio 放到数据根目录下（或在 设置 → 音频后端 里把目录指过去），然后重试。",
        dir: audioDir,
      });
    }
    return result;
  });

  app.post<{ Body: { enabled?: unknown } }>("/api/audio/backend/autostart", async (request) => {
    state.autoStart = request.body?.enabled === true;
    writeAutoStart(state.autoStart);
    if (state.autoStart) await ensureStarted();
    return { ok: true, autoStart: state.autoStart };
  });

  app.post("/api/audio/backend/stop", async () => {
    const pid = state.child?.pid ?? null;
    const stopped = await gracefulStop();
    if (!stopped && pid) {
      try {
        spawn("taskkill", ["/pid", String(pid), "/t", "/f"], { windowsHide: true });
      } catch {
        /* 可能已经退了 */
      }
    }
    state.child = null;
    state.startedAt = null;
    return { ok: true, stopped: stopped || Boolean(pid), pid };
  });

  /** 清单：透传它自己的 catalog，只挑我们前端要用的字段（132 条原样太长）。 */
  app.get("/api/audio/catalog", async (_request, reply) => {
    const payload = await getJson<{ version?: string; models?: Array<Record<string, unknown>> }>(`${base}/api/workbench/catalog`, 8000);
    if (!payload) {
      return reply.code(503).send({ error: "音频后端没在运行。", hint: "先启动音频后端再取清单。" });
    }
    const models = (payload.models ?? []).map((m) => ({
      id: String(m.id ?? ""),
      label: String(m.label ?? ""),
      family: String(m.family ?? ""),
      task: String(m.task ?? ""),
      modelTask: String(m.model_task ?? ""),
      installed: m.installed === true,
      installable: m.installable === true,
      incomplete: m.incomplete === true,
      minVramGb: typeof m.min_vram_gb === "number" ? m.min_vram_gb : null,
      sizeBytes: typeof m.size_bytes === "number" ? m.size_bytes : null,
      description: String(m.description ?? ""),
    }));
    return { version: payload.version ?? null, total: models.length, models };
  });

  // ---- 模型加载代理：音频工作台想「先加载再生成」（预热省第一次等待）时用。
  //    不点它也行：提交任务时 Aixora 会按需自动加载。加载是同步接口，大模型可能要等，超时给足 10 分钟。
  app.post<{ Body: { model?: unknown; options?: unknown } }>("/api/audio/load", async (request, reply) => {
    const model = typeof request.body?.model === "string" ? request.body.model.trim() : "";
    if (!model) return reply.code(400).send({ error: "要指明加载哪个模型。" });
    const health = await getJson(`${base}/api/workbench/health`);
    if (!health) {
      return reply.code(409).send({ error: "音频后端没在运行。", hint: "先启动音频后端再加载模型。" });
    }
    const opts =
      request.body?.options && typeof request.body.options === "object"
        ? (request.body.options as Record<string, unknown>)
        : {};
    try {
      const response = await fetch(`${base}/api/workbench/models/${encodeURIComponent(model)}/load`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ options: opts }),
        signal: AbortSignal.timeout(600_000),
      });
      const remote = (await response.json().catch(() => null)) as
        | { message?: string; server?: { text?: string; model?: string | null } }
        | null;
      if (!response.ok) {
        const detail =
          remote && typeof (remote as { detail?: unknown }).detail === "string"
            ? (remote as { detail: string }).detail
            : "模型加载失败。";
        return reply.code(response.status === 400 ? 400 : 502).send({ error: detail });
      }
      return {
        ok: true,
        message: remote?.message ?? "已加载。",
        serverModel: remote?.server?.model ?? null,
        serverText: remote?.server?.text ?? null,
      };
    } catch (error) {
      app.log.warn({ err: error }, "加载音频模型失败");
      return reply
        .code(502)
        .send({ error: "加载音频模型失败：音频后端没响应（加载大模型可能超过 10 分钟，或进程挂了）。" });
    }
  });

  app.post("/api/audio/unload", async (_request, reply) => {
    const health = await getJson(`${base}/api/workbench/health`);
    if (!health) return reply.code(409).send({ error: "音频后端没在运行。" });
    try {
      const response = await fetch(`${base}/api/workbench/unload`, {
        method: "POST",
        signal: AbortSignal.timeout(60_000),
      });
      const remote = (await response.json().catch(() => null)) as
        | { message?: string; server?: { text?: string; model?: string | null } }
        | null;
      return {
        ok: true,
        message: remote?.message ?? "已卸载。",
        serverModel: remote?.server?.model ?? null,
        serverText: remote?.server?.text ?? null,
      };
    } catch {
      return reply.code(502).send({ error: "卸载失败：音频后端没响应。" });
    }
  });

  // ---- 模型下载代理：下载由 Aixora 自己的下载器执行（断点续传 + 官方/镜像自动切），
  //    我们只转发指令与状态，模型中心据此显示进度条。
  app.get("/api/audio/downloads", async () => {
    const payload = await getJson<{ downloads?: Array<Record<string, unknown>> }>(
      `${base}/api/workbench/downloads`,
      5000,
    );
    const downloads = (payload?.downloads ?? []).map((entry) => ({
      id: String(entry.model ?? ""),
      model: String(entry.model ?? ""),
      label: String(entry.label ?? ""),
      status: String(entry.status ?? ""),
      message: String(entry.message ?? ""),
      received: typeof entry.bytes === "number" ? entry.bytes : 0,
      total: typeof entry.total_bytes === "number" ? entry.total_bytes : 0,
      route: String(entry.route ?? "") === "mirror" ? "hf-mirror" : String(entry.route ?? ""),
    }));
    return { online: payload !== null, downloads };
  });

  app.post<{ Body: { model?: unknown } }>("/api/audio/download/start", async (request, reply) => {
    const model = typeof request.body?.model === "string" ? request.body.model.trim() : "";
    if (!model) return reply.code(400).send({ error: "要指明下载哪个模型。" });
    const health = await getJson(`${base}/api/workbench/health`);
    if (!health) {
      return reply.code(409).send({ error: "音频后端没在运行。", hint: "下载由音频工作台自己执行，先启动它。" });
    }
    try {
      const response = await fetch(`${base}/api/workbench/downloads/${encodeURIComponent(model)}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token: "" }),
        signal: AbortSignal.timeout(30_000),
      });
      const remote = (await response.json().catch(() => null)) as Record<string, unknown> | null;
      if (!response.ok) {
        const detail =
          remote && typeof (remote as { detail?: unknown }).detail === "string"
            ? (remote as { detail: string }).detail
            : "启动下载失败。";
        return reply.code(502).send({ error: detail });
      }
      return { ok: true, download: remote };
    } catch {
      return reply.code(502).send({ error: "启动下载失败：音频后端没响应。" });
    }
  });

  app.post<{ Body: { model?: unknown; action?: unknown } }>("/api/audio/download/control", async (request, reply) => {
    const model = typeof request.body?.model === "string" ? request.body.model.trim() : "";
    const action =
      request.body?.action === "pause" || request.body?.action === "resume" || request.body?.action === "cancel"
        ? request.body.action
        : "";
    if (!model || !action) return reply.code(400).send({ error: "要指明模型与操作（pause / resume / cancel）。" });
    try {
      const response = await fetch(
        `${base}/api/workbench/downloads/${encodeURIComponent(model)}/${action}`,
        { method: "POST", signal: AbortSignal.timeout(30_000) },
      );
      const remote = (await response.json().catch(() => null)) as Record<string, unknown> | null;
      if (!response.ok) {
        const detail =
          remote && typeof (remote as { detail?: unknown }).detail === "string"
            ? (remote as { detail: string }).detail
            : "操作失败。";
        return reply.code(502).send({ error: detail });
      }
      return { ok: true, download: remote };
    } catch {
      return reply.code(502).send({ error: "操作失败：音频后端没响应。" });
    }
  });

  // 随应用自动拉起：等 Hub 起稳再拉，别抢启动时的 CPU/显存。
  if (state.autoStart && installed) {
    setTimeout(() => {
      void ensureStarted().then((result) => {
        if (!result.ok) app.log.warn({ error: result.error }, "自动启动音频后端失败");
      });
    }, 4000).unref?.();
  }

  // 新工作台要起之前先清一次孤儿后端：旧工作台非正常退出留下的 audiocpp_server 会占着 8088。
  if (installed) {
    setTimeout(() => {
      void sweepOrphanServers().catch(() => undefined);
    }, 3000).unref?.();
  }

  return { base, dir: audioDir, ensureOnline, sweepOrphanServers };
}
