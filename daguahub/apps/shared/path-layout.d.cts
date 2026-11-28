export interface Layout {
  root: string;
  data: string;
  library: string;
  catalog: string;
  generated: string;
  assets: string;
  trash: string;
  exports: string;
  models: string;
  audioModels: string;
}

export type LibrarySubdir = "generated" | "assets" | "catalog" | "trash" | "exports";

declare const pathLayout: {
  LIBRARY_SUBDIRS: readonly LibrarySubdir[];
  COMFY_MODEL_SUBDIRS: readonly string[];
  layoutUnderRoot(root: string): Layout;
  librarySubdir(libraryDir: string, name: LibrarySubdir): string;
  modelsUnder(root: string): string;
  comfyPortable(root: string): string;
  comfyOutput(root: string): string;
  comfyAppDir(comfyDir: string): string;
  comfyPythonExe(comfyDir: string): string;
  comfyMainPy(comfyDir: string): string;
  dataSkeleton(root: string): string[];
  /** 引擎目录里 ComfyUI 主程序的候选位置（不建目录）。 */
  engineComfyCandidates(engineRoot: string): string[];
  /** 引擎自带模型的候选位置（不建目录）。 */
  engineModelsCandidates(engineRoot: string): string[];
};

export = pathLayout;
