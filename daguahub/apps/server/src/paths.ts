import path from "node:path";
import pathLayout from "../../shared/path-layout.cjs";

/**
 * 数据根与目录布局的唯一事实来源（服务端）。
 *
 * 铁律 3：跨模块的路径/目录解析必须 export 一个函数共用。这里就是那个函数集合——
 * 任何模块要问「库在哪、素材中心在哪、模型在哪、音频模型在哪」，都从这里拿，
 * 不许再自己 path.join(root, "library", ...)。
 *
 * 布局表本身在 apps/shared/path-layout.cjs：Electron 主进程（main.cjs）直接 require 同一份，
 * 两个进程因此不会各自拼出一套路径。这里只负责「根怎么定」（环境变量优先，其次仓库约定）。
 *
 * 仓库约定（repoRoot = daguahub/）：
 *   <repoRoot>/data                    数据库与状态文件（DAGUAHUB_DATA）
 *   <repoRoot>/../library              看得见的资产根（DAGUAHUB_LIBRARY）
 *   <repoRoot>/../models/ComfyUI       ComfyUI 模型（DAGUAHUB_MODELS）
 *   <repoRoot>/../models/audio         音频模型（DAGUAHUB_AUDIO_MODELS）
 * 安装版由 Electron 把同样的名字写成环境变量，因此两条路径走的是同一套解析。
 */

/** 布局结构由共享表派生，不在这里手写第二份；resources 是服务端专有的追加项。 */
export type DataLayout = ReturnType<typeof pathLayout.layoutUnderRoot>;
export interface ResolvedDataLayout extends DataLayout {
  resources: string;
}
export type LibrarySubdir = Parameters<typeof pathLayout.librarySubdir>[1];

type Env = Record<string, string | undefined>;

/** 数据根：数据库/状态文件所在目录（安装版 = <数据根>/data；仓库模式 = daguahub/data）。 */
export function resolveDataRoot(repoRoot: string, env: Env = process.env): string {
  return env.DAGUAHUB_DATA?.trim() || path.join(repoRoot, "data");
}

/** 库根：成片、资产库、素材中心、回收站、导出都挂在它下面。 */
export function resolveLibraryDir(repoRoot: string, env: Env = process.env): string {
  return env.DAGUAHUB_LIBRARY?.trim() || pathLayout.layoutUnderRoot(path.resolve(repoRoot, "..")).library;
}

/** 素材中心（模型/音色/场景/动作四类素材文件）。 */
export function resolveCatalogDir(repoRoot: string, env: Env = process.env): string {
  return env.DAGUAHUB_CATALOG?.trim() || pathLayout.librarySubdir(resolveLibraryDir(repoRoot, env), "catalog");
}

/** 成片目录（ComfyUI 输出落点，也是「成片」快捷方式指向处）。 */
export function resolveGeneratedDir(repoRoot: string, env: Env = process.env): string {
  return env.COMFY_OUTPUT_DIR?.trim() || pathLayout.librarySubdir(resolveLibraryDir(repoRoot, env), "generated");
}

/** 资产库（上传与收藏）。 */
export function resolveAssetsDir(repoRoot: string, env: Env = process.env): string {
  return pathLayout.librarySubdir(resolveLibraryDir(repoRoot, env), "assets");
}

/** 回收站。 */
export function resolveTrashDir(repoRoot: string, env: Env = process.env): string {
  return pathLayout.librarySubdir(resolveLibraryDir(repoRoot, env), "trash");
}

/** ComfyUI 模型根（含 checkpoints / loras / diffusion_models 等分类）。 */
export function resolveModelsDir(repoRoot: string, env: Env = process.env): string {
  return env.DAGUAHUB_MODELS?.trim() || pathLayout.layoutUnderRoot(path.resolve(repoRoot, "..")).models;
}

/** 音频模型根（Aixora 的 AUDIOCPP_MODELS_ROOT）：与 ComfyUI 模型同级，不落在谁的安装目录里。 */
export function resolveAudioModelsDir(repoRoot: string, env: Env = process.env): string {
  return env.DAGUAHUB_AUDIO_MODELS?.trim() || path.join(path.dirname(resolveModelsDir(repoRoot, env)), "audio");
}

/** 资源包根（工作流 JSON 等随包资源）。 */
export function resolveResourcesDir(repoRoot: string, env: Env = process.env): string {
  return env.DAGUAHUB_RESOURCES?.trim() || path.resolve(repoRoot, "..", "resources");
}

/** 导出目录（成片另存 / 交付）。 */
export function resolveExportsDir(repoRoot: string, env: Env = process.env): string {
  return env.DAGUAHUB_EXPORTS?.trim() || pathLayout.librarySubdir(resolveLibraryDir(repoRoot, env), "exports");
}

/**
 * 资产镜像目录：<数据目录>/library。它**不是**库根（见 resolveLibraryDir），
 * 只是给系统文件管理器看的硬链接镜像视图。名字撞车是历史包袱，这里用一个专门的名字区分开。
 */
export function resolveLibraryMirrorDir(repoRoot: string, env: Env = process.env): string {
  return path.join(resolveDataRoot(repoRoot, env), "library");
}

/** 某个目录当根时的 ComfyUI 模型目录（探测外部便携包位置用）。 */
export function modelsDirUnder(root: string): string {
  return pathLayout.modelsUnder(root);
}

/** 便携版 ComfyUI 安装目录（数据根下）。 */
export function resolveComfyPortableDir(repoRoot: string): string {
  return pathLayout.comfyPortable(pathLayout.layoutUnderRoot(path.resolve(repoRoot, "..")).root);
}

/** FreeVideo 引擎目录（`<安装根>/engine`）：可选加速层，装不装都不影响主链路。 */
export function resolveEngineDir(repoRoot: string): string {
  return path.resolve(repoRoot, "..", "engine");
}

/** 便携版 ComfyUI 主程序目录（extra_model_paths.yaml 就在这里）。 */
export function resolveComfyAppDir(repoRoot: string): string {
  return pathLayout.comfyAppDir(pathLayout.comfyPortable(pathLayout.layoutUnderRoot(path.resolve(repoRoot, "..")).root));
}

/** ComfyUI 自己写的 output 目录：用户手动跑 run_nvidia_gpu.bat 时产物落在这里，要兜底搬回库里。 */
export function resolveComfyDefaultOutputDir(repoRoot: string): string {
  return pathLayout.comfyOutput(pathLayout.layoutUnderRoot(path.resolve(repoRoot, "..")).root);
}

/** 一次性拿全套：模块初始化时用，避免各自拼。 */
export function resolveDataLayout(repoRoot: string, env: Env = process.env): ResolvedDataLayout {
  const root = path.resolve(repoRoot, "..");
  return {
    ...pathLayout.layoutUnderRoot(root),
    data: resolveDataRoot(repoRoot, env),
    library: path.resolve(resolveLibraryDir(repoRoot, env)),
    catalog: resolveCatalogDir(repoRoot, env),
    generated: resolveGeneratedDir(repoRoot, env),
    assets: resolveAssetsDir(repoRoot, env),
    trash: resolveTrashDir(repoRoot, env),
    exports: resolveExportsDir(repoRoot, env),
    models: resolveModelsDir(repoRoot, env),
    audioModels: resolveAudioModelsDir(repoRoot, env),
    resources: resolveResourcesDir(repoRoot, env),
  };
}

/** 新建 library 子目录的唯一入口（名字写错直接抛错，不会静默建出孤儿目录）。 */
export { pathLayout };
export const librarySubdir = pathLayout.librarySubdir;
