import { describe, expect, it } from "vitest";
import { CanvasLoadGuard, CanvasSaveQueue } from "./canvasPersistence";

describe("CanvasLoadGuard", () => {
  it("只有当前 revision 加载完成的画布可保存", () => {
    const guard = new CanvasLoadGuard();
    const rev = guard.begin();
    expect(guard.canSave("main")).toBe(false);
    expect(guard.complete(rev, "main")).toBe(true);
    expect(guard.canSave("main")).toBe(true);
    expect(guard.canSave("other")).toBe(false);
  });

  it("新一轮 begin 立刻禁止写入，旧 revision 完成后被拒", () => {
    const guard = new CanvasLoadGuard();
    const first = guard.begin();
    guard.complete(first, "main");
    const second = guard.begin();
    expect(guard.canSave("main")).toBe(false);
    expect(guard.complete(first, "main")).toBe(false);
    expect(guard.canSave("main")).toBe(false);
    expect(guard.complete(second, "second")).toBe(true);
    expect(guard.canSave("second")).toBe(true);
    expect(guard.canSave("main")).toBe(false);
  });
});

describe("CanvasSaveQueue", () => {
  it("同一画布的写入串行执行", async () => {
    const queue = new CanvasSaveQueue();
    const order: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const first = queue.save("main", async () => {
      order.push("a-start");
      await gate;
      order.push("a-end");
    });
    const second = queue.save("main", async () => {
      order.push("b");
    });
    await Promise.resolve();
    expect(order).toEqual(["a-start"]);
    release();
    await Promise.all([first, second]);
    expect(order).toEqual(["a-start", "a-end", "b"]);
  });

  it("不同画布互不阻塞", async () => {
    const queue = new CanvasSaveQueue();
    const order: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const a = queue.save("a", async () => { await gate; order.push("a"); });
    const b = queue.save("b", async () => { order.push("b"); });
    await b;
    expect(order).toEqual(["b"]);
    release();
    await a;
    expect(order).toEqual(["b", "a"]);
  });

  it("前一次失败不会卡死后续写入", async () => {
    const queue = new CanvasSaveQueue();
    const bad = queue.save("main", async () => { throw new Error("boom"); });
    await expect(bad).rejects.toThrow("boom");
    await expect(queue.save("main", async () => undefined)).resolves.toBeUndefined();
  });
});
