import { describe, expect, it } from "vitest";
import { shouldProtectUnsaved, stripEdgeRuntimeFields, stripNodeRuntimeFields } from "./canvasPersist";

describe("stripNodeRuntimeFields", () => {
  it("剥掉 selected/measured/dragging，保留业务字段", () => {
    const nodes = [
      {
        id: "n1",
        position: { x: 1, y: 2 },
        data: { title: "镜头1" },
        selected: true,
        measured: { width: 10, height: 10 },
        dragging: true,
      },
    ] as never;
    const out = stripNodeRuntimeFields(nodes) as unknown as Record<string, unknown>[];
    expect(out[0]).toEqual({ id: "n1", position: { x: 1, y: 2 }, data: { title: "镜头1" } });
  });

  it("不改原数组、不改原对象", () => {
    const nodes = [{ id: "a", position: { x: 0, y: 0 }, data: {}, selected: true }] as never;
    const out = stripNodeRuntimeFields(nodes) as unknown as Record<string, unknown>[];
    expect((nodes as unknown as Record<string, unknown>[])[0].selected).toBe(true);
    expect(out[0].selected).toBeUndefined();
  });
});

describe("stripEdgeRuntimeFields", () => {
  it("只剥 selected", () => {
    const edges = [{ id: "e1", source: "a", target: "b", selected: true }] as never;
    expect(stripEdgeRuntimeFields(edges)).toEqual([{ id: "e1", source: "a", target: "b" }]);
  });
});

describe("shouldProtectUnsaved", () => {
  it("未加载完不拦", () => {
    expect(shouldProtectUnsaved(false, "saving")).toBe(false);
  });
  it("已保存不拦", () => {
    expect(shouldProtectUnsaved(true, "saved")).toBe(false);
  });
  it("加载完但没保存要拦", () => {
    expect(shouldProtectUnsaved(true, "idle")).toBe(true);
    expect(shouldProtectUnsaved(true, "saving")).toBe(true);
    expect(shouldProtectUnsaved(true, "error")).toBe(true);
  });
});
