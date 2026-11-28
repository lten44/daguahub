import { useEffect, useRef, useState } from "react";
import { Download } from "lucide-react";
import type { DirectorMediaJob } from "@daguahub/core";
import { ErrorText } from "./ui/ErrorText";

export function FilmDelivery({ film, enhancement, busy, mediaBusy, onEnhance, onAction }: {
  film: DirectorMediaJob; enhancement?: DirectorMediaJob; busy: boolean; mediaBusy: boolean;
  onEnhance: () => void; onAction: (action: "resume" | "retry" | "cancel") => void;
}) {
  const [version, setVersion] = useState<"native" | "enhanced">("native");
  const video = useRef<HTMLVideoElement>(null); const position = useRef(0);
  useEffect(() => { setVersion("native"); position.current = 0; }, [film.id]);
  if (!film.output) return null;
  const original = film.output;
  const ready = enhancement?.status === "ready" && enhancement.output;
  const shown = version === "enhanced" && ready ? ready : original;
  const chunks = enhancement?.enhancement?.chunks ?? [];
  const done = chunks.filter(chunk => chunk.phase === "ready").length;
  const supported = !!original.width && !!original.height && original.width * original.height <= 576 * 1024 &&
    Math.max(original.width, original.height) <= 1024 && original.fps === 24 && !!original.duration && original.duration <= 90;
  const select = (next: "native" | "enhanced") => { position.current = video.current?.currentTime ?? 0; video.current?.pause(); setVersion(next); };
  return <section className="director-card director-delivery" aria-label="成片与画质增强">
    <h4>成片 · {original.duration?.toFixed(3)} 秒 · {original.fps} fps</h4>
    <p className="director-note">前期使用原生视频。剪辑和声音完成后，可另存 2 倍高清成片；原始成片始终保留。</p>
    <div className="director-row" role="group" aria-label="成片版本">
      <button aria-pressed={version === "native"} onClick={() => select("native")}>原始成片 · {original.width}×{original.height}</button>
      <button aria-pressed={version === "enhanced"} disabled={!ready} onClick={() => select("enhanced")}>高清成片{ready && ` · ${ready.width}×${ready.height}`}</button>
    </div>
    <video key={shown.url} ref={video} className="director-film" controls preload="metadata" src={shown.url}
      aria-label={version === "enhanced" && ready ? "高清成片预览" : "原始成片预览"}
      onLoadedMetadata={event => { event.currentTarget.currentTime = Math.min(position.current, event.currentTarget.duration || 0); }} />
    <div className="director-row">
      <a className="director-download" href={original.url} download={original.filename}><Download size={14} />保存原始成片</a>
      {ready && <a className="director-download" href={ready.url} download={ready.filename}><Download size={14} />保存高清成片</a>}
    </div>
    {!enhancement && <>
      <button className="director-primary" disabled={busy || mediaBusy || !supported} onClick={onEnhance}>提升成片画质（2倍）</button>
      <p className="director-note">{supported ? `${original.width}×${original.height} → ${original.width! * 2}×${original.height! * 2}；保持剪辑时长与原成片声音。` :
        "当前支持 90 秒以内、24fps、最大 576×1024（横屏同面积、长边不超过1024）的成片。"}</p>
    </>}
    {enhancement && <div className="director-enhancement">
      <p role="status">{enhancement.status === "ready" ? "高清成片已完成，切换版本可对比查看。" : enhancement.status === "running" ?
        enhancement.cancelRequested ? "正在确认取消，原始成片保留…" : done === chunks.length && chunks.length ? "画面增强完成，正在合并并检查整片与声音…" :
          `正在提升成片画质 · 已完成 ${done} / ${chunks.length} 段` : enhancement.status === "canceled" ? "画质增强已取消，已完成部分保留。" : "画质增强尚未完成，已完成部分保留。"}</p>
      {enhancement.error && <ErrorText message={enhancement.error} className="director-error" urgent />}
      <div className="director-row">
        {enhancement.status === "failed" && <button disabled={busy} onClick={() => onAction("resume")}>{enhancement.cancelRequested ? "继续核对取消" : "继续原任务"}</button>}
        {(enhancement.status === "canceled" || enhancement.status === "failed" && !enhancement.cancelRequested) &&
          <button disabled={busy} onClick={() => onAction("retry")}>重试未完成部分</button>}
        {enhancement.status === "running" && <button disabled={busy || enhancement.cancelRequested} onClick={() => onAction("cancel")}>取消画质增强</button>}
      </div>
      {enhancement.status !== "ready" && <p className="director-note">可以切换页面；再次打开会读取原任务。高清成片将在整片检查通过后出现。</p>}
    </div>}
  </section>;
}
