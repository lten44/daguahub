import fs from "node:fs";
import path from "node:path";

/**
 * 便携字体：让 `<root>/fonts` 里有一份能用的中文字体，但**不随安装包分发**。
 *
 * 为什么这样：
 *  - simhei / 微软雅黑 是商业字体，打进安装包再分发属于再分发，许可上不干净。
 *  - 但便携用户换盘、换机之后，系统字体路径不一定还在（也常见用户删了系统字体）。
 *  - 折中：首次启动时从**本机已安装的**系统字体复制一份到 `<root>/fonts/`，
 *    只在本机自用，不进入任何发布产物。安装目录整份搬走后仍然能出字幕。
 *
 * 边界：只复制、不安装、不改注册表；复制失败不阻断启动（返回 note 让体检去说）。
 */

/** 候选字体名，按「中文字形完整 + 体积小」排序（simhei 5MB，msyh 19MB）。 */
export const PORTABLE_FONT_NAMES = ["simhei.ttf", "msyh.ttc", "msyhbd.ttc", "simsun.ttc"] as const;

/** 系统字体目录：Windows 给两个，macOS / Linux 各给常见位置。 */
export function systemFontDirs(platform: string = process.platform, env: NodeJS.ProcessEnv = process.env): string[] {
  if (platform === "win32") {
    const windir = env.WINDIR || "C:\\Windows";
    const local = env.LOCALAPPDATA ? path.join(env.LOCALAPPDATA, "Microsoft", "Windows", "Fonts") : "";
    return [path.join(windir, "Fonts"), local].filter(Boolean);
  }
  if (platform === "darwin") return ["/System/Library/Fonts", "/Library/Fonts", path.join(env.HOME || "", "Library/Fonts")];
  return ["/usr/share/fonts", "/usr/local/share/fonts", path.join(env.HOME || "", ".fonts")];
}

export interface PortableFontResult {
  /** 可用字体的绝对路径；没有则为 null。 */
  path: string | null;
  /** 本次是否发生了复制。 */
  copied: boolean;
  note: string;
}

export interface EnsurePortableFontOptions {
  /** 安装根（`<root>`），字体放 `<root>/fonts/`。 */
  root: string;
  platform?: string;
  env?: NodeJS.ProcessEnv;
  exists?: (target: string) => boolean;
  copy?: (from: string, to: string) => void;
  mkdir?: (dir: string) => void;
}

/** 幂等：已有字体直接返回；没有就从系统字体复制一份。 */
export function ensurePortableFont(options: EnsurePortableFontOptions): PortableFontResult {
  const { root } = options;
  const exists = options.exists ?? ((target: string) => fs.existsSync(target));
  const copy = options.copy ?? ((from: string, to: string) => fs.copyFileSync(from, to));
  const mkdir = options.mkdir ?? ((dir: string) => { fs.mkdirSync(dir, { recursive: true }); });
  const fontDir = path.join(root, "fonts");

  for (const name of PORTABLE_FONT_NAMES) {
    const target = path.join(fontDir, name);
    if (exists(target)) return { path: target, copied: false, note: `便携字体已就绪：${target}` };
  }

  for (const dir of systemFontDirs(options.platform ?? process.platform, options.env ?? process.env)) {
    for (const name of PORTABLE_FONT_NAMES) {
      const source = path.join(dir, name);
      if (!exists(source)) continue;
      try {
        mkdir(fontDir);
        copy(source, path.join(fontDir, name));
        return {
          path: path.join(fontDir, name),
          copied: true,
          note: `已从系统字体复制 ${name} 到 ${fontDir}（仅本机自用，不随安装包分发）`,
        };
      } catch (error) {
        return { path: null, copied: false, note: `复制系统字体失败：${error instanceof Error ? error.message : String(error)}` };
      }
    }
  }

  return {
    path: null,
    copied: false,
    note: `本机没有可复制的中文字体；出字幕前请把任意 ttf 放进 ${fontDir}，或设置 DAGUAHUB_FONT`,
  };
}
