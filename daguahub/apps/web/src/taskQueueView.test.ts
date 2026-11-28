import { expect, it } from "vitest";
import type { TaskQueueItem } from "@daguahub/core";
import { formatTaskDuration, taskTime, visibleTasks } from "./taskQueueView";
const item: TaskQueueItem = { id: "r", source: "director", title: "项目", kind: "分镜", status: "running", projectId: "p", phase: "镜1", createdAt: 1000, completed: 0, total: 2 };
it("counts only relevant statuses/projects while canceled and paused tasks remain unfinished", () => {
  const items = [item, { ...item, id: "done", status: "completed" as const }, { ...item, id: "paused", status: "paused" as const }, { ...item, id: "cancel", status: "canceled" as const, projectId: "q" }];
  expect(visibleTasks(items, "active").map(item => item.id)).toEqual(["r"]);
  expect(visibleTasks(items, "unfinished", "p").map(item => item.id)).toEqual(["r", "paused"]);
  expect(visibleTasks(items, "completed")).toHaveLength(1);
});
it("keeps finished generation time fixed and distinguishes missing historical timing", () => {
  expect(taskTime(item, 4000)).toContain("3 秒");
  const done = { ...item, status: "completed" as const, durationMs: 37426 };
  expect(taskTime(done, 90000)).toBe(taskTime(done, 9999999));
  expect(taskTime({ ...done, durationMs: undefined }, 999999)).toBe("用时未记录");
  expect(taskTime({ ...item, status: "failed" }, 999999)).toBe("任务未完成");
  expect(formatTaskDuration(61000)).toBe("1 分 1 秒"); expect(formatTaskDuration(3660000)).toBe("1 小时 1 分");
});
it("keeps the four visible tabs mutually exclusive for every task state", () => {
  const statuses = ["running", "queued", "canceling", "paused", "blocked", "failed", "completed", "canceled"] as const;
  const items = statuses.map(status => ({ ...item, id: status, status }));
  const groups = ["active", "attention", "completed", "stopped"] as const;
  const ids = groups.flatMap(filter => visibleTasks(items, filter).map(item => item.id));
  expect(ids).toHaveLength(statuses.length); expect(new Set(ids).size).toBe(statuses.length);
  expect(visibleTasks(items, "completed").map(item => item.id)).toEqual(["completed"]);
  expect(visibleTasks(items, "attention").map(item => item.id)).toEqual(["paused", "blocked", "failed"]);
});
