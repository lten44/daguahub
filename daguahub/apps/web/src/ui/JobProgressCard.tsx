export interface JobProgressLike {
  status: string;
  progress?: number;
  note?: string;
  error?: string;
}

/** 统一的生成进度条：剪辑台与其他面板共用，避免各写一套。 */
export function JobProgressCard({ job, label }: { job: JobProgressLike; label?: string }) {
  const raw = job.progress;
  const percent = typeof raw === "number" ? Math.max(0, Math.min(100, Math.round(raw > 1 ? raw : raw * 100))) : null;
  const failed = job.status === "failed" || job.status === "error";
  return (
    <div className="jp-card" role="status" aria-live="polite">
      <div className="jp-head">
        <span className="jp-label">{label ?? "生成"}</span>
        <span className="jp-status">{failed ? "失败" : job.status === "succeeded" ? "完成" : job.status}</span>
      </div>
      {percent !== null && (
        <div className="jp-bar" aria-label={`进度 ${percent}%`}>
          <i style={{ width: `${percent}%` }} />
        </div>
      )}
      {job.note && <p className="jp-note">{job.note}</p>}
      {job.error && <p className="jp-error">{job.error}</p>}
    </div>
  );
}
