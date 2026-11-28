import { useCallback, useEffect, useState } from "react";
import { Clapperboard, Download, Loader2, Music, RefreshCw, Trash2, Upload, Video } from "lucide-react";
import { WorkspacePage } from "../WorkspacePage";
import {
  deleteStudioAudio,
  fetchCutPlan,
  fetchStudioAudio,
  fetchStudioEpisodes,
  fetchStudioProjects,
  renderCut,
  updateStudioAudio,
  uploadStudioAudio,
  type CutPlan,
  type CutResult,
  type StudioAudioTrack,
  type StudioEpisode,
  type StudioProject,
} from "../api";
import { readFileAsBase64 } from "../api";
import { EmbedShell } from "./shell";
import { Select } from "../ui/Select";

/** Radix Select 不接受空串选项值，用哨兵表示「不分集」。 */
const NONE_EPISODE = "__none__";

/**
 * 成片台：把分镜板上已经生成出来的镜头按顺序拼成一条 mp4。
 * 图片按镜头时长定长，视频保留自身长度；统一缩放到画幅再拼接。
 */
export function CutPanel({ embedded = false, onClose }: { embedded?: boolean; onClose: () => void }) {
  const Shell = embedded ? EmbedShell : WorkspacePage;
  const [projects, setProjects] = useState<StudioProject[]>([]);
  const [projectId, setProjectId] = useState("");
  const [episodes, setEpisodes] = useState<StudioEpisode[]>([]);
  const [episodeId, setEpisodeId] = useState("");
  const [plan, setPlan] = useState<CutPlan | null>(null);
  const [result, setResult] = useState<CutResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [withAudio, setWithAudio] = useState(true);
  const [videoBust, setVideoBust] = useState(() => Date.now());
  const [videoError, setVideoError] = useState("");
  const [tracks, setTracks] = useState<StudioAudioTrack[]>([]);
  const [audioBusy, setAudioBusy] = useState(false);

  const loadTracks = useCallback(async (pid: string) => {
    if (!pid) return;
    try {
      const res = await fetchStudioAudio(pid);
      setTracks(res.tracks);
    } catch {
      setTracks([]);
    }
  }, []);

  useEffect(() => {
    void loadTracks(projectId);
  }, [projectId, loadTracks]);

  const addTrack = async (kind: "bgm" | "sfx", file: File) => {
    if (!projectId) return;
    setAudioBusy(true);
    setError("");
    try {
      const dataBase64 = await readFileAsBase64(file);
      await uploadStudioAudio(projectId, {
        kind,
        name: file.name,
        dataBase64,
        mime: file.type || "audio/mpeg",
        loop: kind === "bgm",
      });
      await loadTracks(projectId);
      setNotice(`已加入${kind === "bgm" ? "背景音乐" : "音效"}「${file.name}」`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setAudioBusy(false);
    }
  };

  const patchTrack = async (track: StudioAudioTrack, patch: Partial<StudioAudioTrack>) => {
    setTracks(list => list.map(item => (item.id === track.id ? { ...item, ...patch } : item)));
    try {
      await updateStudioAudio(track.projectId, track.id, patch);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  };

  const removeTrack = async (track: StudioAudioTrack) => {
    setAudioBusy(true);
    try {
      await deleteStudioAudio(track.projectId, track.id);
      await loadTracks(track.projectId);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setAudioBusy(false);
    }
  };

  useEffect(() => {
    fetchStudioProjects()
      .then(res => {
        setProjects(res.projects);
        if (res.projects.length > 0) setProjectId(res.projects[0].id);
      })
      .catch(cause => setError(cause instanceof Error ? cause.message : String(cause)));
  }, []);

  const loadPlan = useCallback(async (pid: string, eid: string) => {
    if (!pid) return;
    setLoading(true);
    setError("");
    try {
      const next = await fetchCutPlan(pid, eid || undefined);
      setPlan(next);
      if (next.existing) setResult(current => current ?? { ok: true, file: next.existing.split("/").pop() ?? "", url: next.existing, clips: next.ready, bytes: 0, seconds: next.seconds, width: 0, height: 0, fps: 0 });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!projectId) return;
    setResult(null);
    setEpisodeId("");
    fetchStudioEpisodes(projectId)
      .then(res => setEpisodes(res.episodes))
      .catch(() => setEpisodes([]));
    void loadPlan(projectId, "");
  }, [projectId, loadPlan]);

  useEffect(() => {
    if (!projectId) return;
    void loadPlan(projectId, episodeId);
  }, [episodeId, projectId, loadPlan]);

  const build = async () => {
    if (!projectId) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const made = await renderCut(projectId, episodeId || undefined, undefined, withAudio);
      setResult(made);
      setVideoBust(Date.now());
      setVideoError("");
      const voiceLine = made.voiced ? ` · 配音 ${made.voiced} 句` : "";
      const trackLine = made.mixedTracks ? ` · 混入 ${made.mixedTracks} 条音轨` : "";
      setNotice(`成片已出：${made.clips} 个镜头 · ${made.seconds}s${voiceLine}${trackLine} · ${(made.bytes / 1024 / 1024).toFixed(2)}MB`);
      if (made.warnings?.length) setError(made.warnings.join("；"));
      await loadPlan(projectId, episodeId);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Shell title="成片台" subtitle="把分镜已生成的镜头按顺序拼成一条成片（本地 ffmpeg）" onClose={onClose}>
      <div className="dg-studio-topbar">
        <label className="dg-inline">
          <span>项目</span>
          <Select
            ariaLabel="项目"
            value={projectId}
            options={projects.map(project => ({ value: project.id, label: project.title }))}
            onValueChange={setProjectId}
          />
        </label>
        <label className="dg-inline">
          <span>分集</span>
          <Select
            ariaLabel="分集"
            // Radix 不允许空串选项值，「不分集」用哨兵代替，回写时空串还原。
            value={episodeId || NONE_EPISODE}
            options={[
              { value: NONE_EPISODE, label: "（不分集）" },
              ...episodes.map(episode => ({
                value: episode.id,
                label: `第${episode.index + 1}集 ${episode.title}`,
              })),
            ]}
            onValueChange={next => setEpisodeId(next === NONE_EPISODE ? "" : next)}
          />
        </label>
        <label className="dg-inline dg-check">
          <input type="checkbox" checked={withAudio} onChange={e => setWithAudio(e.target.checked)} />
          <span>带台词配音</span>
        </label>
        <button type="button" onClick={() => void loadPlan(projectId, episodeId)} disabled={loading}>
          {loading ? <Loader2 size={14} /> : <RefreshCw size={14} />}刷新清单
        </button>
        <button type="button" className="dg-btn-primary" onClick={() => void build()} disabled={busy || !plan || plan.ready === 0}>
          {busy ? <Loader2 size={14} /> : <Clapperboard size={14} />}合成成片
        </button>
        {plan && (
          <span className="dg-hint">
            可用 {plan.ready} / {plan.total} 镜 · 约 {plan.seconds}s
            {plan.missing > 0 && ` · ${plan.missing} 镜还没生成`}
          </span>
        )}
      </div>

      {error && <p className="dg-error">{error}</p>}
      {notice && <p className="dg-hint is-ok">{notice}</p>}

      <div className="dg-work-grid">
        <article className="dg-card">
          <h2><Video size={14} /> 镜头素材</h2>
          <div className="dg-cut-list">
            {(plan?.clips ?? []).length === 0 && <p className="dg-hint">这些镜头还没有生成任何图或视频，先去分镜板逐镜生成。</p>}
            {(plan?.clips ?? []).map(clip => (
              <div className="dg-cut-item" key={clip.shotId}>
                <span className="dg-cut-index">{clip.index + 1}</span>
                <span className="dg-cut-size">{clip.shotSize || "—"}</span>
                <span className={`dg-cut-kind is-${clip.kind}`}>{clip.kind === "image" ? "图" : "视频"}</span>
                <span className="dg-cut-name" title={clip.filename}>{clip.filename}</span>
                <span className="dg-cut-sec">{clip.seconds}s</span>
              </div>
            ))}
          </div>
        </article>

        <article className="dg-card">
          <h2><Clapperboard size={14} /> 成片预览</h2>
          {result?.url ? (
            <>
              <video
                className="dg-cut-video"
                src={`${result.url}?v=${videoBust}`}
                controls
                preload="metadata"
                playsInline
                onError={() => setVideoError("浏览器读不了这条视频。检查服务是否还在运行，或点「下载成片」用本地播放器打开。")}
              />
              {videoError && <p className="dg-error">{videoError}</p>}
              <div className="dg-card-foot">
                <a className="dg-link" href={result.url} download>
                  <Download size={14} /> 下载成片
                </a>
                <span className="dg-hint">
                  {result.file}
                  {result.width ? ` · ${result.width}×${result.height} · ${result.fps}fps` : ""}
                </span>
              </div>
            </>
          ) : (
            <p className="dg-hint">还没有成片。确认清单里有素材后点「合成成片」，图片会按镜头时长定长，视频保留原长。</p>
          )}
        </article>
      </div>

      <article className="dg-card" style={{ marginTop: "var(--dg-gap)" }}>
        <h2><Music size={14} /> 音轨 · 背景音乐与音效</h2>
        <p className="dg-hint">
          台词由分镜每镜单独合成后贴进画面；这里的 BGM 与音效在成片阶段混进去，合成时按增益、起点、淡入淡出叠加，配乐会随人声自动让路。
        </p>
        <div className="dg-picker-row">
          <label className="dg-file-picker">
            <Music size={14} /> 选背景音乐
            <input
              type="file"
              accept="audio/*"
              disabled={audioBusy || !projectId}
              onChange={event => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (file) void addTrack("bgm", file);
              }}
            />
          </label>
          <label className="dg-file-picker">
            <Upload size={14} /> 选音效
            <input
              type="file"
              accept="audio/*"
              disabled={audioBusy || !projectId}
              onChange={event => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (file) void addTrack("sfx", file);
              }}
            />
          </label>
          {audioBusy && <span className="dg-hint"><Loader2 size={14} /> 处理中…</span>}
          <span className="dg-hint">mp3 / wav / m4a / flac，单个 ≤ 40MB</span>
        </div>

        <div className="dg-cut-list">
          {tracks.length === 0 && <p className="dg-hint">还没有音轨。加一条背景音乐，成片就不会只有干巴巴的台词。</p>}
          {tracks.map(track => (
            <div className="dg-cut-item dg-audio-row" key={track.id}>
              <span className={`dg-cut-kind is-${track.kind}`}>{track.kind === "bgm" ? "BGM" : "音效"}</span>
              <span className="dg-cut-name" title={track.name}>{track.name}</span>
              <label className="dg-inline dg-audio-field">
                <span>增益 dB</span>
                <input
                  type="number"
                  step={1}
                  min={-40}
                  max={12}
                  value={track.gainDb}
                  onChange={event => void patchTrack(track, { gainDb: Number(event.target.value) })}
                />
              </label>
              <label className="dg-inline dg-audio-field">
                <span>起点 s</span>
                <input
                  type="number"
                  step={0.5}
                  min={0}
                  value={track.startSec}
                  onChange={event => void patchTrack(track, { startSec: Number(event.target.value) })}
                />
              </label>
              <label className="dg-inline dg-audio-field">
                <span>淡入 s</span>
                <input
                  type="number"
                  step={0.5}
                  min={0}
                  max={30}
                  value={track.fadeIn}
                  onChange={event => void patchTrack(track, { fadeIn: Number(event.target.value) })}
                />
              </label>
              <label className="dg-inline dg-audio-field">
                <span>淡出 s</span>
                <input
                  type="number"
                  step={0.5}
                  min={0}
                  max={30}
                  value={track.fadeOut}
                  onChange={event => void patchTrack(track, { fadeOut: Number(event.target.value) })}
                />
              </label>
              <label className="dg-inline dg-check">
                <input type="checkbox" checked={track.loop} onChange={event => void patchTrack(track, { loop: event.target.checked })} />
                <span>循环</span>
              </label>
              <audio src={track.url} controls preload="none" />
              <button type="button" onClick={() => void removeTrack(track)} disabled={audioBusy} title="删除这条音轨">
                <Trash2 size={14} />
              </button>
            </div>
          ))}
        </div>
      </article>
    </Shell>
  );
}

/** 内嵌到创作台时不自带页面外壳。 */
