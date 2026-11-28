import { describe, expect, it } from "vitest";
import type { Edge } from "@xyflow/react";
import type { CanvasNode } from "../types";
import {
  duplicateNodeFrom,
  reuseParamsFrom,
  showAllHidden,
  splitEdgeAt,
  toggleNodeHidden,
  toggleNodeLock,
  ungroupNodes,
} from "./canvasNodeOps";

const node = (id: string, extra: Record<string, unknown> = {}): CanvasNode =>
  ({ id, position: { x: 0, y: 0 }, data: {}, ...extra }) as unknown as CanvasNode;

describe("canvasNodeOps", () => {
  it("解组：删分组、成员绝对坐标、全选、脱离父子关系", () => {
    const nodes = [
      node("g", { type: "group", position: { x: 40, y: 10 } }),
      node("c", { parentId: "g", extent: "parent", position: { x: 5, y: 6 } }),
    ];
    const result = ungroupNodes(nodes, "g");
    const child = result[0] as unknown as Record<string, unknown>;
    expect(result).toHaveLength(1);
    expect(child.position).toEqual({ x: 45, y: 16 });
    expect(child.selected).toBe(true);
    expect("parentId" in child).toBe(false);
  });

  it("解组不存在的分组时原样返回", () => {
    const nodes = [node("a")];
    expect(ungroupNodes(nodes, "nope")).toBe(nodes);
  });

  it("副本：新 id、偏移 32、data 深拷贝不共享引用", () => {
    const source = node("node-1", { position: { x: 10, y: 20 }, data: { title: "原" } });
    const clone = duplicateNodeFrom([source], "node-1", 7) as unknown as Record<string, unknown>;
    expect(clone.id).toBe("node-7");
    expect(clone.position).toEqual({ x: 42, y: 52 });
    expect(clone.selected).toBe(false);
    expect(clone.data).not.toBe(source.data);
    expect((clone.data as Record<string, unknown>).title).toBe("原");
  });

  it("副本支持自定义偏移（右键菜单 48px）", () => {
    const source = node("node-1", { position: { x: 0, y: 0 } });
    const clone = duplicateNodeFrom([source], "node-1", 3, 48) as unknown as Record<string, unknown>;
    expect(clone.position).toEqual({ x: 48, y: 48 });
  });

  it("复用参数：保留提示词、清掉运行时字段", () => {
    const source = node("node-1", {
      type: "generation",
      position: { x: 0, y: 0 },
      data: { prompt: "一只猫", jobId: "job-1", status: "running", outputs: [{ url: "x" }], runToken: "t" },
    });
    const clone = reuseParamsFrom([source], "node-1", 9) as unknown as Record<string, unknown>;
    const data = clone.data as Record<string, unknown>;
    expect(clone.id).toBe("node-9");
    expect(clone.type).toBe("generation");
    expect(clone.position).toEqual({ x: 56, y: 56 });
    expect(data.prompt).toBe("一只猫");
    expect(data.status).toBe("idle");
    expect(data.outputs).toEqual([]);
    expect(data.jobId).toBeUndefined();
    expect(data.runToken).toBeUndefined();
  });

  it("副本源不存在返回 null", () => {
    expect(duplicateNodeFrom([], "x", 1)).toBeNull();
    expect(reuseParamsFrom([], "x", 1)).toBeNull();
  });

  it("锁定同时关掉 draggable，再切回来恢复", () => {
    const locked = toggleNodeLock([node("a")], "a");
    expect((locked[0] as unknown as Record<string, unknown>).draggable).toBe(false);
    expect((locked[0].data as Record<string, unknown>).locked).toBe(true);
    const unlocked = toggleNodeLock(locked, "a");
    expect((unlocked[0] as unknown as Record<string, unknown>).draggable).toBe(true);
  });

  it("隐藏/显示全部", () => {
    const hidden = toggleNodeHidden([node("a"), node("b")], "a");
    expect(hidden[0].hidden).toBe(true);
    expect(hidden[1].hidden).toBeUndefined();
    expect(showAllHidden(hidden).every((n) => n.hidden === false)).toBe(true);
  });

  it("连线中插入节点：一条边拆成两条，其它边不动", () => {
    const edges = [
      { id: "e1", source: "a", target: "b" },
      { id: "e2", source: "b", target: "c" },
    ] as Edge[];
    const result = splitEdgeAt(edges, "e1", "node-9", 1000);
    expect(result.map((e) => e.id)).toEqual([
      "edge-a-node-9-1000",
      "edge-node-9-b-1001",
      "e2",
    ]);
    expect(result[0].target).toBe("node-9");
    expect(result[1].source).toBe("node-9");
  });
});
