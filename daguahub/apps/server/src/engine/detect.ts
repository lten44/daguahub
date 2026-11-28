import fs from "node:fs";
import path from "node:path";
import pathLayout from "../../../shared/path-layout.cjs";

/**
 * FreeVideo 引擎探测（纯函数层）。
 *
 * 结论先说：FreeVideo **不是**一个能单独起 HTTP 的推理服务，它本身是 ComfyUI 的
 * custom_nodes 插件（`web/` 由 ComfyUI 加载，后端是 VDN-H3 的 ComfyUI 节点）。
 * 所以「接入引擎」在这套架构里等于「让 ComfyUI 带上这个插件，然后照旧用 /api/generate」——
 * 不需要再造一套推理协议，也不该把它的 336 个原生 JS 页面塞进工作台。
 *
 * 这里只做三件事：找到它在哪、判断插件在不在、给前端一句人话状态。
 */

export interface EngineFiles {
  /** `<root>/engine` 是否存在。 */
  engineRoot: boolean;
  /** 便携启动器（FreeVideo.exe / freevideo.ps1 / start.cmd）。 */
  launcher: string | null;
  /** ComfyUI 主目录（引擎自带的，或复用用户已有的）。 */
  comfyDir: string | null;
  /** FreeVideo 插件目录（ComfyUI/custom_nodes/FreeVideo 一类）。 */
  pluginDir: string | null;
  /** 引擎自带模型目录（有就说明权重已下载）。 */
  modelsDir: string | null;
}

export interface EngineProbeResult {
  installed: boolean;
  /** 能直接开工：有 ComfyUI + 插件。 */
  ready: boolean;
  files: EngineFiles;
  message: string;
}

const LAUNCHER_NAMES = ["FreeVideo.exe", "freevideo.ps1", "freevideo.cmd", "start.cmd"];
const PLUGIN_NAMES = ["FreeVideo", "freevideo"];

function firstExisting(candidates: string[], exists: (p: string) => boolean): string | null {
  for (const candidate of candidates) {
    if (exists(candidate)) return candidate;
  }
  return null;
}

export function probeEngine(
  engineRoot: string,
  exists: (p: string) => boolean = fs.existsSync,
  list: (p: string) => string[] = dir => {
    try {
      return fs.readdirSync(dir);
    } catch {
      return [];
    }
  },
): EngineProbeResult {
  const comfyDir = firstExisting(pathLayout.engineComfyCandidates(engineRoot), exists);
  const files: EngineFiles = {
    engineRoot: exists(engineRoot),
    launcher: firstExisting(LAUNCHER_NAMES.map(name => path.join(engineRoot, name)), exists),
    comfyDir,
    pluginDir: null,
    modelsDir: firstExisting(
      [...pathLayout.engineModelsCandidates(engineRoot), ...(comfyDir ? [path.join(comfyDir, "models")] : [])],
      exists,
    ),
  };

  if (files.comfyDir) {
    const customNodes = path.join(files.comfyDir, "custom_nodes");
    const found = firstExisting(PLUGIN_NAMES.map(name => path.join(customNodes, name)), exists);
    if (found) files.pluginDir = found;
    else {
      // 插件目录可能被重命名（例如 FreeVideo-0.6.7），按前缀再找一次。
      const hit = list(customNodes).find(name => /^freevideo/i.test(name));
      if (hit) files.pluginDir = path.join(customNodes, hit);
    }
  }

  const installed = Boolean(files.launcher || files.comfyDir);
  const ready = Boolean(files.comfyDir && files.pluginDir);
  const message = ready
    ? "引擎已就绪：走它自己的 ComfyUI 出片，模型与权重都在引擎目录里"
    : !installed
      ? "未安装引擎：当前用工作台自带的本机 ComfyUI 与云端模型，功能不受影响"
      : files.comfyDir
        ? "找到 ComfyUI 但没找到 FreeVideo 插件，按官方方式把插件放进 custom_nodes 即可"
        : "只找到启动器、没找到 ComfyUI 目录：先跑一次启动器让它把环境装完";
  return { installed, ready, files, message };
}
