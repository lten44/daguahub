import { useCallback, useRef, useState } from "react";
import type { AssetCard } from "@daguahub/core";
import { fetchAssetFill, fetchJob, registerAssetView, submitGeneration, type AssetFillPlanItem } from "../api";

const POLL_MS = 1500;
const TIMEOUT_MS = 10 * 60 * 1000;

/** 按素材类型给一个最贴近用途的出图尺寸（人物竖构图、场景横构图、道具方图）。 */
export function fillFrameFor(kind: AssetCard["kind"]): { width: number; height: number } {
  if (kind === "character") return { width: 832, height: 1216 };
  if (kind === "scene") return { width: 1216, height: 832 };
  return { width: 1024, height: 1024 };
}

/** 有锚点图走图生图（保留同一张脸/同一栋建筑），没有就走文生图。 */
export function fillModelFor(planItem: AssetFillPlanItem): { modelId: string; mode: "t2i" | "i2i" } {
  return planItem.referenceUrl ? { modelId: "qwen21-edit", mode: "i2i" } : { modelId: "qwen21-pro", mode: "t2i" };
}

export interface AssetFillProgress {
  status: "idle" | "running" | "done" | "failed";
  total: number;
  done: number;
  currentSlot?: string;
  error: string;
}

/**
 * 一键补齐：按 fill 计划逐个槽位串行投递生成任务（并发 1，避免一次挤爆显存），
 * 每个任务出来的第一张图直接登记回对应槽位。中途失败保留已完成的槽位。
 */
export function useAssetFill(onChanged: (card: AssetCard) => void) {
  const [progress, setProgress] = useState<AssetFillProgress>({ status: "idle", total: 0, done: 0, error: "" });
  const runningRef = useRef(false);

  const waitJob = useCallback(async (jobId: string) => {
    const startedAt = Date.now();
    for (;;) {
      const job = await fetchJob(jobId);
      if (job.status === "succeeded") return job;
      if (job.status === "failed" || job.status === "canceled") {
        throw new Error(job.error || "生成任务未完成");
      }
      if (Date.now() - startedAt > TIMEOUT_MS) throw new Error("生成超时，可稍后在任务队列里查看");
      await new Promise(resolve => window.setTimeout(resolve, POLL_MS));
    }
  }, []);

  const run = useCallback(
    async (card: AssetCard) => {
      if (runningRef.current) return;
      runningRef.current = true;
      setProgress({ status: "running", total: 0, done: 0, error: "" });
      try {
        const { plan } = await fetchAssetFill(card.id);
        if (plan.length === 0) {
          setProgress({ status: "done", total: 0, done: 0, error: "" });
          return;
        }
        const frame = fillFrameFor(card.kind);
        setProgress({ status: "running", total: plan.length, done: 0, error: "" });
        let done = 0;
        let latest = card;
        for (const item of plan) {
          setProgress(prev => ({ ...prev, currentSlot: item.label }));
          const model = fillModelFor(item);
          const job = await submitGeneration({
            outputName: `${card.name}-${item.slotKey}`,
            prompt: item.prompt,
            modelId: model.modelId,
            mode: model.mode,
            width: frame.width,
            height: frame.height,
            n: 1,
            ...(item.referenceUrl ? { referenceImageUrls: [item.referenceUrl] } : {}),
          });
          const finished = await waitJob(job.id);
          const output = finished.outputs.find(entry => entry.kind === "image") ?? finished.outputs[0];
          if (!output?.url) throw new Error(`「${item.label}」没有返回图片`);
          const { card: next } = await registerAssetView(card.id, {
            slotKey: item.slotKey,
            url: output.url,
            jobId: finished.id,
            prompt: item.prompt,
          });
          latest = next;
          onChanged(next);
          done += 1;
          setProgress({ status: "running", total: plan.length, done, error: "" });
        }
        setProgress({ status: "done", total: plan.length, done, error: "" });
        onChanged(latest);
      } catch (err) {
        setProgress(prev => ({ ...prev, status: "failed", error: err instanceof Error ? err.message : String(err) }));
      } finally {
        runningRef.current = false;
      }
    },
    [onChanged, waitJob],
  );

  const reset = useCallback(() => setProgress({ status: "idle", total: 0, done: 0, error: "" }), []);

  return { progress, run, reset };
}
