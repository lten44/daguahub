import { describe, expect, it } from "vitest";
import type { Edge } from "@xyflow/react";
import type { CanvasNode } from "../types";
import { removeNodes } from "./canvasDelete";

const node = (id: string, extra: Record<string, unknown> = {}): CanvasNode =>
  ({ id, position: { x: 0, y: 0 }, data: {}, ...extra }) as unknown as CanvasNode;

describe("removeNodes", () => {
  it("空 id 列表原样返回", () => {
    const nodes = [node("a")];
    const edges: Edge[] = [];
    expect(removeNodes(nodes, edges, [])).toEqual({ nodes, edges });
  });

  it("删普通节点时清掉关联连线（入边与出边都删）", () => {
    const nodes = [node("a"), node("b"), node("c")];
    const edges = [
      { id: "ab", source: "a", target: "b" },
      { id: "bc", source: "b", target: "c" },
      { id: "ac", source: "a", target: "c" },
    ] as Edge[];
    const result = removeNodes(nodes, edges, ["b"]);
    expect(result.nodes.map((n) => n.id)).toEqual(["a", "c"]);
    expect(result.edges.map((e) => e.id)).toEqual(["ac"]);
  });

  it("删分组时子节点保留并转成绝对坐标、脱离 parentId/extent", () => {
    const nodes = [
      node("g", { type: "group", position: { x: 100, y: 50 }, data: { childCount: 1 } }),
      node("c1", {
        parentId: "g",
        extent: "parent",
        position: { x: 10, y: 20 },
        selected: true,
      }),
    ];
    const result = removeNodes(nodes, [], ["g"]);
    const child = result.nodes.find((n) => n.id === "c1") as unknown as Record<string, unknown>;
    expect(result.nodes.map((n) => n.id)).toEqual(["c1"]);
    expect(child.position).toEqual({ x: 110, y: 70 });
    expect(child.selected).toBe(false);
    expect("parentId" in child).toBe(false);
    expect("extent" in child).toBe(false);
  });

  it("存活分组重算子节点数量", () => {
    const nodes = [
      node("g", { type: "group", data: { childCount: 2 } }),
      node("c1", { parentId: "g" }),
      node("c2", { parentId: "g" }),
    ];
    const result = removeNodes(nodes, [], ["c1"]);
    const group = result.nodes.find((n) => n.id === "g") as unknown as Record<string, unknown>;
    expect((group.data as Record<string, unknown>).childCount).toBe(1);
  });

  it("删组内子节点不影响其它分组的计数隔离", () => {
    const nodes = [
      node("g1", { type: "group", data: { childCount: 1 } }),
      node("g2", { type: "group", data: { childCount: 1 } }),
      node("a", { parentId: "g1" }),
      node("b", { parentId: "g2" }),
    ];
    const result = removeNodes(nodes, [], ["a"]);
    const g1 = result.nodes.find((n) => n.id === "g1") as unknown as Record<string, unknown>;
    const g2 = result.nodes.find((n) => n.id === "g2") as unknown as Record<string, unknown>;
    expect((g1.data as Record<string, unknown>).childCount).toBe(0);
    expect((g2.data as Record<string, unknown>).childCount).toBe(1);
  });
});
