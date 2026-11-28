import { describe, it, expect } from "vitest";
import { buildDoctorReport, type DoctorSource } from "./doctor.js";

function source(patch: Partial<DoctorSource> = {}): DoctorSource {
  return {
    root: "E:/DAGUA",
    platform: "Windows_NT 10.0.19045 x64",
    node: "v22.0.0",
    dataDir: "E:/DAGUA/data",
    generatedDir: "E:/DAGUA/library/generated",
    modelsDir: "E:/DAGUA/models",
    comfyAppDir: "E:/DAGUA/engine/ComfyUI",
    fontFile: "C:/Windows/Fonts/simhei.ttf",
    ffmpeg: { bin: "E:/DAGUA/bin/ffmpeg.exe", ok: true, version: "7.1" },
    diskFreeGb: 120,
    gpu: { name: "NVIDIA GeForce RTX 4090", vramGb: 24 },
    writable: true,
    comfyAppExists: true,
    engineHostExists: false,
    engineHostPath: "E:/DAGUA/engine",
    ...patch,
  };
}

describe("环境体检", () => {
  it("全绿时 ready 为 true，引擎缺失只算 warn 不算阻断", () => {
    const report = buildDoctorReport(source(), 1000);
    expect(report.ready).toBe(true);
    expect(report.checkedAt).toBe(1000);
    expect(report.checks.find(c => c.id === "engine-host")?.status).toBe("warn");
  });

  it("ffmpeg 不可用是阻断项，并给出可照做的修法", () => {
    const report = buildDoctorReport(source({ ffmpeg: { bin: "ffmpeg", ok: false, error: "spawn ENOENT" } }));
    const item = report.checks.find(c => c.id === "ffmpeg");
    expect(item?.status).toBe("missing");
    expect(item?.detail).toContain("spawn ENOENT");
    expect(item?.fix).toContain("bin/");
    expect(report.ready).toBe(false);
  });

  it("数据目录不可写是阻断项", () => {
    const report = buildDoctorReport(source({ writable: false }));
    expect(report.checks.find(c => c.id === "root-writable")?.status).toBe("missing");
    expect(report.ready).toBe(false);
  });

  it("缺中文字体只算 warn（不影响无字幕出片）", () => {
    const report = buildDoctorReport(source({ fontFile: null }));
    expect(report.checks.find(c => c.id === "fonts")?.status).toBe("warn");
    expect(report.ready).toBe(true);
  });

  it("磁盘不足 20GB 给 warn 并写明当前只剩多少", () => {
    const report = buildDoctorReport(source({ diskFreeGb: 6.4 }));
    const item = report.checks.find(c => c.id === "disk");
    expect(item?.status).toBe("warn");
    expect(item?.detail).toContain("6.4 GB");
  });

  it("磁盘读不到（null）也不误判为充足", () => {
    const report = buildDoctorReport(source({ diskFreeGb: null }));
    expect(report.checks.find(c => c.id === "disk")?.status).toBe("warn");
    expect(report.checks.find(c => c.id === "disk")?.detail).toContain("读不到");
  });

  it("ffmpeg 版本号进 detail，用户能截图报障", () => {
    const report = buildDoctorReport(source());
    expect(report.checks.find(c => c.id === "ffmpeg")?.detail).toContain("7.1");
  });

  it("显卡条目给出装机档位，探不到显卡也只算 warn", () => {
    expect(buildDoctorReport(source()).checks.find(c => c.id === "gpu")?.detail).toContain("高阶档");
    const none = buildDoctorReport(source({ gpu: null }));
    expect(none.checks.find(c => c.id === "gpu")?.status).toBe("warn");
    expect(none.checks.find(c => c.id === "gpu")?.fix).toContain("仅云端档");
    expect(none.ready).toBe(true);
  });
});
