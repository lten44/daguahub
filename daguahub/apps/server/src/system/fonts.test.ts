import { describe, it, expect } from "vitest";
import { PORTABLE_FONT_NAMES, ensurePortableFont, systemFontDirs } from "./fonts.js";

/** 假文件系统：只登记存在的路径，记录复制动作。 */
function fakeFs(present: string[]) {
  const set = new Set(present.map(p => p.replace(/\\/g, "/")));
  const copied: Array<[string, string]> = [];
  const made: string[] = [];
  return {
    copied,
    made,
    exists: (target: string) => set.has(target.replace(/\\/g, "/")),
    copy: (from: string, to: string) => {
      copied.push([from.replace(/\\/g, "/"), to.replace(/\\/g, "/")]);
      set.add(to.replace(/\\/g, "/"));
    },
    mkdir: (dir: string) => { made.push(dir.replace(/\\/g, "/")); },
  };
}

const WIN_ENV = { WINDIR: "C:\\Windows", LOCALAPPDATA: "C:\\Users\\me\\AppData\\Local" } as NodeJS.ProcessEnv;

describe("便携字体", () => {
  it("Windows 给出系统字体目录（含用户字体目录）", () => {
    const dirs = systemFontDirs("win32", WIN_ENV).map(dir => dir.replace(/\\/g, "/"));
    expect(dirs[0]).toBe("C:/Windows/Fonts");
    expect(dirs[1]).toContain("Windows/Fonts");
    expect(systemFontDirs("linux", {} as NodeJS.ProcessEnv)[0]).toBe("/usr/share/fonts");
  });

  it("便携目录已有字体时直接返回，不再复制", () => {
    const fsMock = fakeFs(["E:/DAGUA/fonts/simhei.ttf"]);
    const result = ensurePortableFont({ root: "E:/DAGUA", platform: "win32", env: WIN_ENV, ...fsMock });
    expect(result.copied).toBe(false);
    expect(result.path).toContain("simhei.ttf");
    expect(fsMock.copied).toEqual([]);
  });

  it("便携目录没有时从系统字体复制一份", () => {
    const fsMock = fakeFs(["C:/Windows/Fonts/simhei.ttf"]);
    const result = ensurePortableFont({ root: "E:/DAGUA", platform: "win32", env: WIN_ENV, ...fsMock });
    expect(result.copied).toBe(true);
    expect(result.path?.replace(/\\/g, "/")).toBe("E:/DAGUA/fonts/simhei.ttf");
    expect(result.note).toContain("不随安装包分发");
    expect(fsMock.made[0]?.replace(/\\/g, "/")).toBe("E:/DAGUA/fonts");
  });

  it("系统里一个候选字体都没有时返回 null，不抛错", () => {
    const fsMock = fakeFs([]);
    const result = ensurePortableFont({ root: "E:/DAGUA", platform: "win32", env: WIN_ENV, ...fsMock });
    expect(result.path).toBeNull();
    expect(result.copied).toBe(false);
    expect(result.note).toContain("DAGUAHUB_FONT");
  });

  it("复制失败也只返回说明，不影响启动", () => {
    const fsMock = fakeFs(["C:/Windows/Fonts/simhei.ttf"]);
    const result = ensurePortableFont({
      root: "E:/DAGUA",
      platform: "win32",
      env: WIN_ENV,
      exists: fsMock.exists,
      mkdir: fsMock.mkdir,
      copy: () => { throw new Error("EPERM"); },
    });
    expect(result.path).toBeNull();
    expect(result.note).toContain("EPERM");
  });

  it("候选表按体积从小到大（simhei 优先）", () => {
    expect(PORTABLE_FONT_NAMES[0]).toBe("simhei.ttf");
  });
});
