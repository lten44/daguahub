export type TaskQueueStatus = "running" | "queued" | "paused" | "blocked" | "canceling" | "completed" | "failed" | "canceled";
export type TaskQueueAction = "pause" | "cancel" | "resume" | "retry" | "restart" | "dismiss";
export interface TaskQueueStep {
  title: string; status: TaskQueueStatus | "pending"; reused?: boolean; durationMs?: number;
}
export interface TaskQueueItem {
  id: string; source: "director" | "media" | "generation";
  projectId?: string; runId?: string; purpose?: "references" | "images" | "film";
  title: string; kind: string; status: TaskQueueStatus; phase: string;
  createdAt: number; finishedAt?: number; durationMs?: number; durationKind?: "wall" | "generation";
  completed: number; total: number; error?: string; resultUrl?: string; steps?: TaskQueueStep[];
  actions?: TaskQueueAction[];
}
export interface TaskQueueSnapshot { items: TaskQueueItem[]; active: number; unfinished: number; completed: number; updatedAt: number; historyLimit: number }
