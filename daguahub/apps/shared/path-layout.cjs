// 数据根下的目录布局 = 唯一事实来源。
//
// 为什么是一个 .cjs 而不是各写一遍：
//   服务端（apps/server/src/paths.ts）与 Electron 主进程（apps/desktop/main.cjs）是两个
//   独立进程，过去各自拼 <根>/library/catalog、<根>/models/audio 这些路径，改一处忘另一处
//   就出现「托盘快捷方式指向 A、服务端读 B」的历史事故。这里只放「名字与拼法」，
//   两个进程都从这张表取值；「根在哪里」仍由各自负责（server 认 repoRoot + 环境变量，
//   Electron 认安装目录的 data-root.txt）。
//
// 契约：只增不删。新增目录先在 LAYOUT 里加一行，再让调用方引用；
// 不允许在调用方再出现 path.join(root, "library", ...) 这种拼法。
"use strict";

const path = require("node:path");

/** library 下的固定子目录（顺序即首启动建目录的顺序）。 */
const LIBRARY_SUBDIRS = ["generated", "assets", "catalog", "trash", "exports"];

/** ComfyUI 的模型分类：空目录也要建，用户照 MODELS.md 往里丢文件就能被工作流找到。 */
const COMFY_MODEL_SUBDIRS = [
  "checkpoints",
  "diffusion_models",
  "text_encoders",
  "vae",
  "loras",
  "controlnet",
  "upscale_models",
  "clip_vision",
  "audio_models",
  "model_patches",
];

/**
 * 给一个「数据根」（安装版是安装目录；仓库模式是仓库根的上一级），算出它下面所有约定目录。
 * 纯函数，不碰文件系统、不读环境变量。
 */
function layoutUnderRoot(root) {
  const library = path.join(root, "library");
  return {
    root,
    data: path.join(root, "data"),
    library,
    catalog: path.join(library, "catalog"),
    generated: path.join(library, "generated"),
    assets: path.join(library, "assets"),
    trash: path.join(library, "trash"),
    exports: path.join(library, "exports"),
    models: path.join(root, "models", "ComfyUI"),
    audioModels: path.join(root, "models", "audio"),
  };
}

/** 取 library 的子目录；名字不在表里直接抛错，避免拼错后静默建出孤儿目录。 */
function librarySubdir(libraryDir, name) {
  if (!LIBRARY_SUBDIRS.includes(name)) {
    throw new Error(`未知的 library 子目录：${name}（可选：${LIBRARY_SUBDIRS.join(" / ")}）`);
  }
  return path.join(libraryDir, name);
}

/** 给一个目录当「根」，返回它下面的 ComfyUI 模型目录（探测候选位置时用，不建目录）。 */
function modelsUnder(root) {
  return path.join(root, "models", "ComfyUI");
}

/** 便携版 ComfyUI 的安装目录（在数据根下）。 */
function comfyPortable(root) {
  return path.join(root, "ComfyUI_windows_portable");
}

/** ComfyUI 自己那条 output 目录：用户手动双击 run_nvidia_gpu.bat 时它写这里。 */
function comfyOutput(root) {
  return path.join(comfyPortable(root), "ComfyUI", "output");
}

/** 便携包里 ComfyUI 主程序目录（comfyDir = 便携包根，如 .../ComfyUI_windows_portable）。 */
function comfyAppDir(comfyDir) {
  return path.join(comfyDir, "ComfyUI");
}

/** 便携包自带的 python 解释器。 */
function comfyPythonExe(comfyDir) {
  return path.join(comfyDir, "python_embeded", "python.exe");
}

/** 便携包主入口 main.py。 */
function comfyMainPy(comfyDir) {
  return path.join(comfyAppDir(comfyDir), "main.py");
}

/**
 * FreeVideo 引擎目录里 ComfyUI 主程序的候选位置（不建目录，只用来探测）：
 * 引擎根下直接有 ComfyUI，或者它是官方那种便携包结构。
 */
function engineComfyCandidates(engineRoot) {
  return [path.join(engineRoot, "ComfyUI"), comfyAppDir(comfyPortable(engineRoot))];
}

/** 引擎自带模型的候选位置：FreeVideo 自带 `<engine>/models`，或工作台约定的 `<engine>/models/ComfyUI`。 */
function engineModelsCandidates(engineRoot) {
  return [path.join(engineRoot, "models"), modelsUnder(engineRoot)];
}

/** 首启动要建出来的全部目录（含回收站的 projects 子目录与 ComfyUI 模型分类）。 */
function dataSkeleton(root) {
  const layout = layoutUnderRoot(root);
  return [
    layout.generated,
    layout.assets,
    layout.catalog,
    layout.trash,
    path.join(layout.trash, "projects"),
    layout.exports,
    layout.data,
    ...COMFY_MODEL_SUBDIRS.map((name) => path.join(layout.models, name)),
  ];
}

module.exports = { LIBRARY_SUBDIRS, COMFY_MODEL_SUBDIRS, layoutUnderRoot, librarySubdir, modelsUnder, comfyPortable, comfyOutput, comfyAppDir, comfyPythonExe, comfyMainPy, dataSkeleton, engineComfyCandidates, engineModelsCandidates };
