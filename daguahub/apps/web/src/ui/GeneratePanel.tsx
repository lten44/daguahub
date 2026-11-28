import { useEffect, useRef, useState } from "react";
import type { JobSnapshot } from "@daguahub/core";
import { Sparkles, X } from "lucide-react";
import { fetchJob, submitGeneration } from "../api";
import { JobProgressCard } from "./JobProgressCard";

export interface GeneratedSource {
  kind: "generated";
  id: string;
  url: string;
}

/**
 * 生成片段：一句话 → 提交现有 /api/generate → 轮询 JobSnapshot → 把产物交回调用方。
 * 复用本地/云端同一条任务链与 vramGuard，不自建任务系统。
 */
export function GeneratePanel({
  fps,
  defaultModelId = "h3-t2v",
  onProduced,
  onClose,
}: {
  fps: number;
  defaultModelId?: string;
  onProduced: (source: GeneratedSource, frames: number) => void;
  onClose: () => void;
}) {
  const [prompt, setPrompt] = useState("");
  const [modelId, setModelId] = useState(defaultModelId);
  const [seconds, setSeconds] = useState(5);
  const [job, setJob] = useState<JobSnapshot | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const timer = useRef<number | null>(null);

  useEffect(() => () => { if (timer.current) window.clearTimeout(timer.current); }, []);

  const poll = (id: string) => {
    timer.current = window.setTimeout(async () => {
      try {
        const latest = await fetchJob(id);
        setJob(latest);
        if (latest.status === "succeeded") {
          const output = latest.outputs.find(item => item.kind === "video") ?? latest.outputs[0];
          if (output?.url) onProduced({ kind: "generated", id: latest.id, url: output.url }, Math.max(1, Math.round(seconds * fps)));
          setBusy(false);
          return;
        }
        if (latest.status === "failed") {
          setBusy(false);
          return;
        }
        poll(id);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
        setBusy(false);
      }
    }, 1500);
  };

  const generate = async () => {
    if (!prompt.trim() || busy) return;
    setBusy(true);
    setError("");
    setJob(null);
    try {
      const started = await submitGeneration({
        prompt: prompt.trim(),
        modelId,
        mode: "t2v",
        width: 1344,
        height: 768,
        duration: seconds,
      });
      setJob(started);
      poll(started.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  };

  return (
    <div className="gp-panel" aria-label="生成片段">
      <header className="gp-head">
        <strong><Sparkles size={16} aria-hidden="true" /> 生成片段</strong>
        <button type="button" onClick={onClose} aria-label="关闭生成面板"><X size={16} aria-hidden="true" /></button>
      </header>
      <textarea
        value={prompt}
        onChange={event => setPrompt(event.target.value)}
        placeholder="描述这一段画面，例如：雨夜霓虹街头，女主回头，特写"
        aria-label="生成提示词"
        rows={3}
      />
      <div className="gp-row">
        <label>模型 <input value={modelId} onChange={event => setModelId(event.target.value)} aria-label="模型 id" /></label>
        <label>时长 <input type="number" min={2} max={15} value={seconds} aria-label="时长秒" onChange={event => setSeconds(Number(event.target.value) || 5)} /> 秒</label>
        <button type="button" onClick={() => void generate()} disabled={busy || !prompt.trim()} aria-label="开始生成">{busy ? "生成中…" : "生成"}</button>
      </div>
      {error && <p className="gp-error">{error}</p>}
      {job && <JobProgressCard job={job} label="片段生成" />}
    </div>
  );
}
