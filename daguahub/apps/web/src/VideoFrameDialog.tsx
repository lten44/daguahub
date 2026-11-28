import { useRef, useState } from "react";
import { imageBlob } from "./mediaReuse";
import { Modal } from "./ui/Modal";
import { ErrorText } from "./ui/ErrorText";

export function VideoFrameDialog({ url, currentTime, onClose, onApply }: {
  url: string; currentTime?: number; onClose: () => void;
  onApply: (blob: Blob, time: number, width: number, height: number) => Promise<void>;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const [duration, setDuration] = useState(0); const [time, setTime] = useState(currentTime ?? 0);
  const [target, setTarget] = useState((currentTime ?? 0).toFixed(3));
  const [ready, setReady] = useState(false);
  const [seeking, setSeeking] = useState(false); const [busy, setBusy] = useState(false); const [saved, setSaved] = useState(""); const [error, setError] = useState("");
  const seek = (target: number) => {
    setError(""); setSaved(""); const player = video.current;
    if (!player || !Number.isFinite(target) || target < 0 || target >= duration) { setError("请选择视频时长以内的时间。"); return; }
    player.pause(); setTarget(target.toFixed(3)); if (Math.abs(player.currentTime - target) > .00001) { setSeeking(true); player.currentTime = target; }
  };
  const capture = async () => {
    setError(""); setSaved(""); setBusy(true);
    try {
      const player = video.current; if (!player || player.readyState < 2 || player.seeking || !player.videoWidth) throw new Error("画面尚未解码完成，请稍后重试。");
      player.pause(); const actual = player.currentTime;
      const canvas = document.createElement("canvas"); canvas.width = player.videoWidth; canvas.height = player.videoHeight;
      const context = canvas.getContext("2d"); if (!context) throw new Error("浏览器无法提取画面。"); context.drawImage(player, 0, 0);
      await onApply(await imageBlob(canvas), actual, canvas.width, canvas.height);
      setTime(actual); setSaved(`已保存 ${actual.toFixed(3)} 秒处的画面并加入画布。`);
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(false); }
  };
  return <Modal open onClose={onClose} label="从视频取图" className="media-reuse-modal" canClose={!busy}>
    <section className="media-reuse-dialog">
      <header><h3>从视频取图</h3><button disabled={busy} onClick={onClose} data-autofocus>关闭</button></header>
      <p>从原播放器 {currentTime?.toFixed(3) ?? "0.000"} 秒处打开。可以在预览中继续定位；保留原视频，另存所见画面。</p>
      <video ref={video} controls preload="auto" crossOrigin="anonymous" src={url} aria-label="取图视频预览"
        onLoadedMetadata={event => {
          const player = event.currentTarget; setDuration(player.duration);
          const start = Math.max(0, Math.min(currentTime ?? 0, player.duration - .001));
          setTime(0); setTarget(start.toFixed(3));
          if (start > 0) { setSeeking(true); player.currentTime = start; }
        }}
        onLoadedData={() => setReady(true)} onSeeked={() => setSeeking(false)} onTimeUpdate={event => setTime(event.currentTarget.currentTime)} onError={() => { setReady(false); setError("视频加载或解码失败，请检查原素材。"); }} />
      <div className="media-reuse-fields">
        <button disabled={busy || !duration} onClick={() => seek(0)}>首帧</button>
        <button disabled={busy || !duration} onClick={() => seek(Math.max(0, duration - .001))}>尾帧</button>
        <button disabled={busy || !duration} onClick={() => { video.current?.pause(); setTarget((video.current?.currentTime ?? 0).toFixed(3)); setSaved(""); }}>当前播放帧</button>
        <label>指定秒数<input aria-label="取图秒数" type="number" min={0} max={duration} step={.001} disabled={busy} value={target} onChange={event => setTarget(event.target.value)} /></label>
        <button disabled={busy || !duration} onClick={() => seek(target.trim() ? Number(target) : NaN)}>定位</button>
      </div>
      <p>预览当前 {time.toFixed(3)} 秒 / 视频 {duration.toFixed(3)} 秒。填写秒数后请点击“定位”，保存的是预览画面。精度以视频实际帧为准。</p>
      {error && <ErrorText message={error} urgent />}{saved && <p role="status">{saved}</p>}
      <button className="media-reuse-primary" disabled={busy || seeking || !duration || !ready} onClick={() => void capture()}>{busy ? "正在保存…" : "保存这一帧到画布"}</button>
    </section>
  </Modal>;
}
