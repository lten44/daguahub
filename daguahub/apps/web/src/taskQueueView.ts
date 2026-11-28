import type { TaskQueueItem } from "@daguahub/core";

export type QueueFilter = "all" | "active" | "unfinished" | "attention" | "completed" | "stopped";
export const taskActive = (item: TaskQueueItem) => ["running", "queued", "canceling"].includes(item.status);
export const taskStatus = { running: "生成中", queued: "排队中", paused: "未完成 · 已暂停", blocked: "未完成 · 待处理", canceling: "未完成 · 取消确认中", completed: "已完成", failed: "未完成 · 失败", canceled: "未完成 · 已取消" };
export function visibleTasks(items: TaskQueueItem[], filter: QueueFilter, projectId?: string): TaskQueueItem[] {
  return items.filter(item => (!projectId || item.projectId === projectId) &&
    (filter === "all" || filter === "active" && taskActive(item) || filter === "unfinished" && item.status !== "completed" ||
      filter === "attention" && ["paused", "blocked", "failed"].includes(item.status) || filter === "stopped" && item.status === "canceled" || filter === "completed" && item.status === "completed"));
}
export function formatTaskDuration(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  if (seconds < 60) return `${seconds} 秒`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)} 分 ${seconds % 60} 秒`;
  return `${Math.floor(seconds / 3600)} 小时 ${Math.floor(seconds % 3600 / 60)} 分`;
}
export function taskTime(item: TaskQueueItem, now: number): string {
  if (item.status === "completed") return item.durationMs === undefined ? "用时未记录" : `${item.durationKind === "generation" ? "已知生成用时合计" : "任务总用时"} ${formatTaskDuration(item.durationMs)}`;
  return taskActive(item) ? `已用 ${formatTaskDuration(now - item.createdAt)}（含等待）` : "任务未完成";
}
