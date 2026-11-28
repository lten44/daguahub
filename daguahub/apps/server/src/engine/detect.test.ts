import { describe, it, expect } from "vitest";
import path from "node:path";
import { probeEngine } from "./detect.js";

const ROOT = path.resolve("E:/DAGUA/engine");

function fakeFs(files: string[], dirs: Record<string, string[]> = {}) {
  const set = new Set(files.map(file => path.normalize(file)));
  return {
    exists: (p: string) => set.has(path.normalize(p)),
    list: (p: string) => dirs[path.normalize(p)] ?? [],
  };
}

describe("FreeVideo 引擎探测", () => {
  it("什么都没装时 installed/ready 都是 false，话术说明不影响使用", () => {
    const result = probeEngine(ROOT, fakeFs([]).exists, fakeFs([]).list);
    expect(result.installed).toBe(false);
    expect(result.ready).toBe(false);
    expect(result.message).toContain("未安装引擎");
  });

  it("只有启动器时算 installed、不算 ready", () => {
    const fs = fakeFs([path.join(ROOT, "FreeVideo.exe")]);
    const result = probeEngine(ROOT, fs.exists, fs.list);
    expect(result.installed).toBe(true);
    expect(result.ready).toBe(false);
    expect(result.files.launcher).toContain("FreeVideo.exe");
    expect(result.message).toContain("只找到启动器");
  });

  it("ComfyUI 在、插件不在时提示把插件放进 custom_nodes", () => {
    const comfy = path.join(ROOT, "ComfyUI");
    const fs = fakeFs([comfy], { [path.join(comfy, "custom_nodes")]: ["ComfyUI-Manager"] });
    const result = probeEngine(ROOT, fs.exists, fs.list);
    expect(result.installed).toBe(true);
    expect(result.ready).toBe(false);
    expect(result.message).toContain("custom_nodes");
  });

  it("插件目录被重命名（FreeVideo-0.6.7）也能认出来", () => {
    const comfy = path.join(ROOT, "ComfyUI");
    const customNodes = path.join(comfy, "custom_nodes");
    const fs = fakeFs([comfy, path.join(comfy, "models")], { [customNodes]: ["freevideo-0.6.7"] });
    const result = probeEngine(ROOT, fs.exists, fs.list);
    expect(result.ready).toBe(true);
    expect(result.files.pluginDir).toBe(path.join(customNodes, "freevideo-0.6.7"));
    expect(result.files.modelsDir).toBe(path.join(comfy, "models"));
    expect(result.message).toContain("已就绪");
  });

  it("便携布局（ComfyUI_windows_portable/ComfyUI）也能找到", () => {
    const comfy = path.join(ROOT, "ComfyUI_windows_portable", "ComfyUI");
    const customNodes = path.join(comfy, "custom_nodes");
    const fs = fakeFs([comfy], { [customNodes]: ["FreeVideo"] });
    const result = probeEngine(ROOT, fs.exists, fs.list);
    expect(result.files.comfyDir).toBe(comfy);
    expect(result.ready).toBe(true);
  });
});
