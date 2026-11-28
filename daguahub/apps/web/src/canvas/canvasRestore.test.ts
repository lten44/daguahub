import { describe, expect, it } from "vitest";
import { DEFAULT_EDGE_STYLE, maxNodeId, restoreCanvasEdges, restoreCanvasNodes } from "./canvasRestore";
import type { CanvasNode } from "../types";
import type { Edge } from "@xyflow/react";

const node = (over: Partial<Record<string, unknown>> = {}, extra: Partial<CanvasNode> = {}): CanvasNode =>
  ({ id: "n1", position: { x: 0, y: 0 }, data: { ...over }, ...extra }) as unknown as CanvasNode;

describe("restoreCanvasNodes", () => {
  it("清空选中态并保留其它字段", () => {
    const [restored] = restoreCanvasNodes([node({ title: "图片" }, { selected: true })]);
    expect(restored.selected).toBe(false);
    expect((restored.data as Record<string, unknown>).title).toBe("图片");
  });

  it("锁定节点强制不可拖", () => {
    const [restored] = restoreCanvasNodes([node({ locked: true }, { draggable: true })]);
    expect(restored.draggable).toBe(false);
  });

  it("没有 jobId 的 running/queued 回落 idle，有 jobId 的保持", () => {
    const [a, b, c] = restoreCanvasNodes([
      node({ status: "running" }),
      node({ status: "queued", jobId: "job-1" }),
      node({ status: "succeeded" }),
    ]);
    expect((a.data as Record<string, unknown>).status).toBe("idle");
    expect((b.data as Record<string, unknown>).status).toBe("queued");
    expect((c.data as Record<string, unknown>).status).toBe("succeeded");
  });
});

describe("restoreCanvasEdges", () => {
  it("统一 type、清空选中并补默认描边", () => {
    const [restored] = restoreCanvasEdges([
      { id: "e1", source: "a", target: "b", selected: true, type: "default" } as Edge,
    ]);
    expect(restored.type).toBe("canvas");
    expect(restored.selected).toBe(false);
    expect(restored.style).toEqual(DEFAULT_EDGE_STYLE);
  });

  it("已有 style 不被覆盖", () => {
    const custom = { stroke: "#fff", strokeWidth: 2 };
    const [restored] = restoreCanvasEdges([{ id: "e2", source: "a", target: "b", style: custom } as Edge]);
    expect(restored.style).toEqual(custom);
  });
});

describe("maxNodeId", () => {
  it("取最大的数字尾部", () => {
    expect(maxNodeId([{ id: "node-1" }, { id: "node-12" }, { id: "node-7" }])).toBe(12);
  });

  it("非数字 id 忽略，空列表回 1", () => {
    expect(maxNodeId([{ id: "abc" }, { id: "node-3" }])).toBe(3);
    expect(maxNodeId([])).toBe(1);
  });
});
