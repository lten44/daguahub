import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { EditorBeats, EditorCapabilities, EditorClip, EditorDoc, EditorProjectRecord, EditorProjectSummary, EditorRenderJob, EditorTrack, EditorTransition, EditorTransitionType } from "@daguahub/core";
import { Film, Plus, Play, Pause, Scissors, RefreshCw, Save, Undo2, Redo2, Magnet, ZoomIn, SplitSquareHorizontal, Trash2, AudioLines, Music, Captions } from "lucide-react";
import { WorkspacePage } from "../WorkspacePage";
import { GeneratePanel } from "../ui/GeneratePanel";
import { Select } from "../ui/Select";
import "../styles/editor.css";
import {
  fetchEditorBeats,
  createEditorProject,
  deleteEditorProject,
  duplicateEditorProject,
  fetchEditorCapabilities,
  fetchEditorProject,
  fetchEditorProjects,
  fetchEditorRender,
  saveEditorProject,
  submitEditorRender,
} from "../api";
import { Timeline, type TimelineSelection } from "./timeline/Timeline";
import { canSplit, docDuration, removeClip, rippleDeleteRange, splitClip } from "./timeline/timelineMath";

const UNDO_LIMIT = 100;

/** Radix Select 不接受空串 value，用哨兵表示「无转场」。 */
const NO_TRANSITION = "none";
const TRANSITION_OPTIONS = [
  { value: NO_TRANSITION, label: "无（硬切）" },
  { value: "fade", label: "淡入淡出" },
  { value: "fadeblack", label: "经黑场" },
  { value: "fadewhite", label: "经白场" },
];
const TRANSITION_FRAMES = [6, 12, 24];

/**
 * 剪辑台 S3：时间线可编辑（移动 / 裁剪 / 拆分 / 吸附 / 区间删除 / 撤销重做 / 保存）。
 * 交互 → 状态 → 后端：
 *  - 拖拽/裁剪：Timeline 内部算出新 doc → onChange → 本组件 mutate（进 undo 栈、标脏）
 *  - 保存：PUT /api/editor/projects/:id（revision 乐观锁）
 *  - 渲染：POST /api/editor/render + 轮询
 */
export function EditorWorkspace({ onClose }: { onClose: () => void }) {
  const [projects, setProjects] = useState<EditorProjectSummary[]>([]);
  const [project, setProject] = useState<EditorProjectRecord | null>(null);
  const [doc, setDoc] = useState<EditorDoc | null>(null);
  const [revision, setRevision] = useState(0);
  const [caps, setCaps] = useState<EditorCapabilities | null>(null);
  const [playhead, setPlayhead] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [selection, setSelection] = useState<TimelineSelection | null>(null);
  const [beats, setBeats] = useState<EditorBeats | null>(null);
  const [beatBusy, setBeatBusy] = useState(false);
  const [beatError, setBeatError] = useState("");
  const [zoom, setZoom] = useState(4);
  const [snap, setSnap] = useState(true);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const undoRef = useRef<EditorDoc[]>([]);
  const redoRef = useRef<EditorDoc[]>([]);
  const docRef = useRef<EditorDoc | null>(null);
  const [, setHistoryTick] = useState(0);
  const bumpHistory = useCallback(() => setHistoryTick(value => value + 1), []);
  const [renderJob, setRenderJob] = useState<EditorRenderJob | null>(null);
  const [genOpen, setGenOpen] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    docRef.current = doc;
  }, [doc]);

  const fps = doc?.fps ?? 24;
  const videoTrack = useMemo(() => doc?.tracks.find(track => track.kind === "video"), [doc]);
  const videoClips = useMemo(() => videoTrack?.clips.slice().sort((a, b) => a.start - b.start) ?? [], [videoTrack]);
  const durationFrames = useMemo(() => (doc ? docDuration(doc) : 0), [doc]);
  const currentClip = useMemo(
    () => videoClips.find(clip => playhead >= clip.start && playhead < clip.start + clip.frames),
    [videoClips, playhead],
  );

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const [{ projects: list }, capabilities] = await Promise.all([fetchEditorProjects(), fetchEditorCapabilities()]);
      setProjects(list);
      setCaps(capabilities);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const loadProject = useCallback((next: EditorProjectRecord) => {
    setProject(next);
    setDoc(next.doc);
    docRef.current = next.doc;
    setRevision(next.revision);
    setPlayhead(0);
    setSelection(null);
    undoRef.current = [];
    redoRef.current = [];
    bumpHistory();
    setDirty(false);
    setRenderJob(null);
  }, [bumpHistory]);

  const openProject = async (id: string) => {
    setError("");
    try {
      const { project: next } = await fetchEditorProject(id);
      loadProject(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const createProject = async () => {
    setError("");
    try {
      const { project: next } = await createEditorProject({ name: `未命名剪辑 ${projects.length + 1}` });
      loadProject(next);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const mutate = useCallback((next: EditorDoc) => {
    if (docRef.current) {
      undoRef.current = [...undoRef.current.slice(-(UNDO_LIMIT - 1)), docRef.current];
      redoRef.current = [];
    }
    docRef.current = next;
    setDoc(next);
    setDirty(true);
    bumpHistory();
  }, [bumpHistory]);

  const undo = useCallback(() => {
    const prevDoc = undoRef.current[undoRef.current.length - 1];
    if (!prevDoc) return;
    undoRef.current = undoRef.current.slice(0, -1);
    if (docRef.current) redoRef.current = [...redoRef.current, docRef.current];
    docRef.current = prevDoc;
    setDoc(prevDoc);
    setDirty(true);
    bumpHistory();
  }, [bumpHistory]);

  const redo = useCallback(() => {
    const nextDoc = redoRef.current[redoRef.current.length - 1];
    if (!nextDoc) return;
    redoRef.current = redoRef.current.slice(0, -1);
    if (docRef.current) undoRef.current = [...undoRef.current, docRef.current];
    docRef.current = nextDoc;
    setDoc(nextDoc);
    setDirty(true);
    bumpHistory();
  }, [bumpHistory]);

  const save = useCallback(async () => {
    if (!project || !doc || saving) return;
    setSaving(true);
    setError("");
    try {
      const { project: saved } = await saveEditorProject(project.id, { doc, revision });
      setProject(saved);
      setRevision(saved.revision);
      setDoc(saved.doc);
      docRef.current = saved.doc;
      setDirty(false);
      await refresh();
    } catch (err) {
      setError(`保存失败：${err instanceof Error ? err.message : String(err)}（可能已被别处修改，请复制一份再改）`);
    } finally {
      setSaving(false);
    }
  }, [project, doc, revision, saving, refresh]);

  const doSplit = useCallback(() => {
    if (!doc || selection?.kind !== "clip") return;
    if (!canSplit(doc, selection.trackId, selection.clipId, playhead)) {
      setError("播放头不在该片段内部，无法拆分");
      return;
    }
    mutate(splitClip(doc, selection.trackId, selection.clipId, playhead));
  }, [doc, selection, playhead, mutate]);

  const doDelete = useCallback(() => {
    if (!doc || !selection) return;
    if (selection.kind === "clip") mutate(removeClip(doc, selection.trackId, selection.clipId));
    else mutate(rippleDeleteRange(doc, selection.trackId, selection.start, selection.frames));
    setSelection(null);
  }, [doc, selection, mutate]);

  const addAudioTrack = useCallback(() => {
    if (!doc) return;
    const used = new Set(doc.tracks.map(track => track.id));
    let index = 2;
    while (used.has(`a${index}`)) index += 1;
    const track: EditorTrack = { id: `a${index}`, kind: "audio", clips: [] };
    mutate({ ...doc, tracks: [...doc.tracks, track] });
  }, [doc, mutate]);

  // 加字幕：没有字幕轨就建一条，在播放头处放一段 2 秒的字幕，选中它直接改文字。
  const addSubtitleClip = useCallback(() => {
    if (!doc) return;
    const existing = doc.tracks.find(track => track.kind === "subtitle");
    const trackId = existing?.id ?? "s1";
    const used = new Set(doc.tracks.flatMap(track => track.clips.map(clip => clip.id)));
    let serial = used.size + 1;
    while (used.has(`c${serial}`)) serial += 1;
    const clip: EditorClip = { id: `c${serial}`, source: { kind: "generated" }, in: 0, frames: doc.fps * 2, start: playhead, text: "字幕内容" };
    const tracks = existing
      ? doc.tracks.map(track => (track.id === trackId ? { ...track, clips: [...track.clips, clip] } : track))
      : [...doc.tracks, { id: trackId, kind: "subtitle" as const, clips: [clip] }];
    mutate({ ...doc, tracks });
    setSelection({ kind: "clip", trackId, clipId: clip.id });
  }, [doc, mutate, playhead]);

  // 改文字：只动选中片段，进 undo 栈（和拖拽同一套）。
  const setClipText = useCallback((trackId: string, clipId: string, text: string) => {
    if (!doc) return;
    mutate({
      ...doc,
      tracks: doc.tracks.map(track =>
        track.id === trackId ? { ...track, clips: track.clips.map(clip => (clip.id === clipId ? { ...clip, text } : clip)) } : track,
      ),
    });
  }, [doc, mutate]);

  // 改转场：挂在片段入点（表示与「前一段」之间怎么过渡），进 undo 栈。
  const setClipTransition = useCallback((trackId: string, clipId: string, transition: EditorTransition | undefined) => {
    if (!doc) return;
    mutate({
      ...doc,
      tracks: doc.tracks.map(track =>
        track.id === trackId ? { ...track, clips: track.clips.map(clip => (clip.id === clipId ? { ...clip, transition } : clip)) } : track,
      ),
    });
  }, [doc, mutate]);

  // 拍点分析：拿选中片段（或任一音频片段）的源文件，让服务端量 BPM 并铺网格。
  const analyzeBeats = useCallback(async () => {
    if (!doc) return;
    const selected = selection?.kind === "clip"
      ? doc.tracks.find(track => track.id === selection.trackId)?.clips.find(clip => clip.id === selection.clipId)
      : undefined;
    const source = selected?.source.url
      ?? doc.tracks.filter(track => track.kind === "audio").flatMap(track => track.clips).find(clip => clip.source.url)?.source.url;
    if (!source) {
      setBeatError("先选中一段有声音的片段，或在音轨上放一段音乐");
      return;
    }
    setBeatBusy(true);
    setBeatError("");
    try {
      const result = await fetchEditorBeats(source);
      setBeats(result);
      if (!result.bpm) setBeatError(result.note ?? "量不出稳定节拍");
    } catch (err) {
      setBeatError(err instanceof Error ? err.message : String(err));
    } finally {
      setBeatBusy(false);
    }
  }, [doc, selection]);

  // 播放循环
  useEffect(() => {
    if (!playing || !doc) return;
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const delta = (now - last) / 1000;
      last = now;
      setPlayhead(value => Math.min(value + delta * fps, durationFrames));
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, doc, fps, durationFrames]);

  useEffect(() => {
    if (playhead >= durationFrames && playing) setPlaying(false);
  }, [playhead, durationFrames, playing]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !currentClip?.source.url) return;
    const offset = (currentClip.in + (playhead - currentClip.start)) / fps;
    if (Math.abs(video.currentTime - offset) > 0.35) video.currentTime = Math.max(0, offset);
  }, [currentClip, playhead, fps]);

  // 快捷键
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;
      if (event.key === "Delete" || event.key === "Backspace") { event.preventDefault(); doDelete(); }
      else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z") { event.preventDefault(); if (event.shiftKey) redo(); else undo(); }
      else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "y") { event.preventDefault(); redo(); }
      else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") { event.preventDefault(); void save(); }
      else if (event.key === " ") { event.preventDefault(); setPlaying(value => !value); }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [doDelete, redo, undo, save]);

  const render = async () => {
    if (!project) return;
    setError("");
    try {
      const { job } = await submitEditorRender({ projectId: project.id });
      setRenderJob(job);
      const poll = async (tries: number) => {
        const { job: latest } = await fetchEditorRender(job.id);
        setRenderJob(latest);
        if ((latest.status === "queued" || latest.status === "running") && tries < 300) setTimeout(() => void poll(tries + 1), 1000);
      };
      void poll(0);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const removeProject = async (id: string) => {
    await deleteEditorProject(id);
    if (project?.id === id) { setProject(null); setDoc(null); docRef.current = null; }
    await refresh();
  };

  const copyProject = async (id: string) => {
    const { project: next } = await duplicateEditorProject(id);
    loadProject(next);
    await refresh();
  };

  const selectedClip: EditorClip | undefined = useMemo(() => {
    if (selection?.kind !== "clip" || !doc) return undefined;
    return doc.tracks.find(track => track.id === selection.trackId)?.clips.find(clip => clip.id === selection.clipId);
  }, [doc, selection]);

  const selectedTrackKind = useMemo(() => {
    if (selection?.kind !== "clip" || !doc) return null;
    return doc.tracks.find(track => track.id === selection.trackId)?.kind ?? null;
  }, [doc, selection]);

  return (
    <WorkspacePage title="剪辑台" subtitle="时间线 · 裁剪 · 拆分 · 吸附 · 出片" onClose={onClose}>
      <div className="ed-layout">
        <aside className="ed-projects" aria-label="剪辑工程">
          <header>
            <h2><Film size={16} aria-hidden="true" /> 工程</h2>
            <button type="button" onClick={() => void createProject()} aria-label="新建剪辑工程"><Plus size={16} aria-hidden="true" /></button>
          </header>
          <button type="button" className="ed-refresh" onClick={() => void refresh()} aria-label="刷新工程列表"><RefreshCw size={14} aria-hidden="true" /> 刷新</button>
          {loading && <p className="ed-muted">载入中…</p>}
          {!loading && projects.length === 0 && <p className="ed-muted">还没有剪辑工程。点右上「+」新建一个。</p>}
          <ul>
            {projects.map(item => (
              <li key={item.id} className={project?.id === item.id ? "is-active" : ""}>
                <button type="button" className="ed-project" onClick={() => void openProject(item.id)}>
                  <strong>{item.name}</strong>
                  <small>{(item.durationFrames / 24).toFixed(1)}s · {item.clipCount} 片段</small>
                </button>
                <span className="ed-project-tools">
                  <button type="button" title="复制" aria-label={`复制${item.name}`} onClick={() => void copyProject(item.id)}>⧉</button>
                  <button type="button" title="删除" aria-label={`删除${item.name}`} onClick={() => void removeProject(item.id)}>✕</button>
                </span>
              </li>
            ))}
          </ul>
        </aside>

        <section className="ed-stage" aria-label="预览">
          {error && <p className="ed-error">{error}</p>}
          {!doc && <p className="ed-muted ed-empty">左边选一个工程，或新建一个。</p>}
          {doc && (
            <>
              <div className="ed-screen">
                {currentClip?.source.url ? (
                  <video ref={videoRef} src={currentClip.source.url} muted playsInline preload="auto" />
                ) : (
                  <div className="ed-screen-empty"><Scissors size={28} aria-hidden="true" /><span>{videoClips.length ? "播放头不在任何片段上" : "视频轨还没有片段"}</span></div>
                )}
              </div>
              <div className="ed-transport">
                <button type="button" onClick={() => setPlaying(p => !p)} aria-label={playing ? "暂停" : "播放"}>
                  {playing ? <Pause size={16} aria-hidden="true" /> : <Play size={16} aria-hidden="true" />}
                </button>
                <span className="ed-time">{formatTime(playhead / fps)} / {formatTime(durationFrames / fps)}</span>
                <input
                  type="range"
                  min={0}
                  max={Math.max(1, durationFrames)}
                  value={Math.round(playhead)}
                  aria-label="播放头"
                  onChange={event => { setPlaying(false); setPlayhead(Number(event.target.value)); }}
                />
                <button type="button" className="ed-gen-toggle" onClick={() => setGenOpen(open => !open)} aria-label="生成片段">{genOpen ? "收起生成" : "生成片段"}</button>
                <button type="button" className="ed-render" onClick={() => void render()} disabled={!videoClips.length}>出片</button>
              </div>
              {genOpen && (
                <GeneratePanel
                  fps={fps}
                  onProduced={(source, frames) => {
                    const target = doc.tracks.find(track => track.kind === "video") ?? doc.tracks[0];
                    if (!target) return;
                    const start = target.clips.reduce((max, clip) => Math.max(max, clip.start + clip.frames), 0);
                    mutate({
                      ...doc,
                      tracks: doc.tracks.map(track => track.id === target.id
                        ? { ...track, clips: [...track.clips, { id: `c${Date.now()}`, source, in: 0, frames, start }] }
                        : track),
                    });
                  }}
                  onClose={() => setGenOpen(false)}
                />
              )}
              {renderJob && (
                <p className="ed-render-state">
                  渲染 {renderJob.status}{typeof renderJob.progress === "number" ? ` ${Math.round(renderJob.progress * 100)}%` : ""}
                  {renderJob.url && <> · <a href={renderJob.url} target="_blank" rel="noreferrer">打开成片</a></>}
                  {renderJob.error && <span className="ed-error"> {renderJob.error}</span>}
                </p>
              )}
            </>
          )}
        </section>

        <aside className="ed-inspector" aria-label="属性与能力">
          <h2>信息</h2>
          {caps && (
            <dl className="ed-caps">
              <dt>本机档位</dt><dd>{caps.tier}{caps.vramMiB ? ` · ${(caps.vramMiB / 1024).toFixed(1)}GB` : ""}</dd>
              <dt>单段上限</dt><dd>{caps.maxSeconds}s · {caps.fps}fps</dd>
              <dt>轨道上限</dt><dd>{caps.maxTracks}</dd>
            </dl>
          )}
          <h2>选中片段</h2>
          {selectedClip ? (
            <dl className="ed-clip-info">
              <dt>ID</dt><dd>{selectedClip.id}</dd>
              <dt>来源</dt><dd>{selectedClip.source.kind}</dd>
              <dt>入点</dt><dd>{selectedClip.in}f</dd>
              <dt>长度</dt><dd>{selectedClip.frames}f（{(selectedClip.frames / fps).toFixed(2)}s）</dd>
              <dt>起点</dt><dd>{selectedClip.start}f</dd>
            </dl>
          ) : null}
          {(selectedTrackKind === "subtitle" || selectedTrackKind === "text") && selectedClip && selection?.kind === "clip" && (
            <label className="ed-text-edit">
              <span>文字（出片时烧进画面）</span>
              <textarea
                value={selectedClip.text ?? ""}
                rows={3}
                aria-label="字幕文字"
                onChange={event => setClipText(selection.trackId, selection.clipId, event.target.value)}
              />
            </label>
          )}
          {selectedTrackKind === "video" && selectedClip && selection?.kind === "clip" && (
            <div className="ed-clip-fx">
              <label className="ed-fx-row">
                <span>与上一段的转场</span>
                <Select
                  ariaLabel="转场类型"
                  value={selectedClip.transition?.type ?? NO_TRANSITION}
                  options={TRANSITION_OPTIONS}
                  onValueChange={value => setClipTransition(
                    selection.trackId,
                    selection.clipId,
                    value === NO_TRANSITION
                      ? undefined
                      : { type: value as EditorTransitionType, frames: selectedClip.transition?.frames ?? 12 },
                  )}
                />
              </label>
              {selectedClip.transition && (
                <label className="ed-fx-row">
                  <span>转场时长</span>
                  <Select
                    ariaLabel="转场时长"
                    value={String(selectedClip.transition.frames)}
                    options={TRANSITION_FRAMES.map(frames => ({ value: String(frames), label: `${frames} 帧（${(frames / fps).toFixed(2)}s）` }))}
                    onValueChange={value => setClipTransition(selection.trackId, selection.clipId, { type: selectedClip.transition!.type, frames: Number(value) })}
                  />
                </label>
              )}
              <p className="ed-muted">转场从本段开头开始，与前一段重叠；成片总长会缩短。</p>
            </div>
          )}
          {!selectedClip && (selection?.kind === "range" ? (
            <dl className="ed-clip-info">
              <dt>选区</dt><dd>{selection.frames}f（{(selection.frames / fps).toFixed(2)}s）</dd>
              <dt>起点</dt><dd>{selection.start}f</dd>
              <dt>轨道</dt><dd>{selection.trackId}</dd>
            </dl>
          ) : <p className="ed-muted">点时间线上的片段或拖出选区查看属性。</p>)}
        </aside>
      </div>

      {doc && (
        <div className="ed-timeline">
          <div className="ed-toolbar">
            <button type="button" onClick={doSplit} aria-label="在播放头拆分选中片段"><SplitSquareHorizontal size={16} aria-hidden="true" /> 拆分</button>
            <button type="button" onClick={doDelete} disabled={!selection} aria-label="删除选中片段或选区"><Trash2 size={16} aria-hidden="true" /> 删除</button>
            <button type="button" onClick={addAudioTrack} aria-label="新增音轨"><AudioLines size={16} aria-hidden="true" /> 加音轨</button>
            <button type="button" onClick={addSubtitleClip} aria-label="在播放头加一段字幕"><Captions size={16} aria-hidden="true" /> 加字幕</button>
            <button type="button" className={beats?.bpm ? "is-on" : ""} onClick={() => void analyzeBeats()} disabled={beatBusy} aria-label="分析拍点">
              <Music size={16} aria-hidden="true" /> {beatBusy ? "分析中…" : beats?.bpm ? `${beats.bpm} BPM` : "分析拍点"}
            </button>
            {beatError && <span className="ed-beat-note" role="status">{beatError}</span>}
            <span className="ed-toolbar-gap" />
            <button type="button" onClick={undo} disabled={!undoRef.current.length} aria-label="撤销"><Undo2 size={16} aria-hidden="true" /></button>
            <button type="button" onClick={redo} disabled={!redoRef.current.length} aria-label="重做"><Redo2 size={16} aria-hidden="true" /></button>
            <button type="button" className={snap ? "is-on" : ""} onClick={() => setSnap(value => !value)} aria-label="吸附开关"><Magnet size={16} aria-hidden="true" /> 吸附</button>
            <label className="ed-zoom"><ZoomIn size={16} aria-hidden="true" /><input type="range" min={1} max={24} value={zoom} aria-label="时间线缩放" onChange={event => setZoom(Number(event.target.value))} /></label>
            <button type="button" className={dirty ? "ed-save is-dirty" : "ed-save"} onClick={() => void save()} disabled={saving || !dirty} aria-label="保存工程">
              <Save size={16} aria-hidden="true" /> {saving ? "保存中…" : dirty ? "保存*" : "已保存"}
            </button>
          </div>
          <Timeline doc={doc} playhead={playhead} selection={selection} zoom={zoom} snap={snap} beats={beats} onChange={mutate} onSelect={setSelection} onSeek={setPlayhead} />
        </div>
      )}
    </WorkspacePage>
  );
}

function formatTime(seconds: number): string {
  const s = Math.max(0, seconds);
  const m = Math.floor(s / 60);
  const rest = s - m * 60;
  return `${m}:${rest.toFixed(1).padStart(4, "0")}`;
}
