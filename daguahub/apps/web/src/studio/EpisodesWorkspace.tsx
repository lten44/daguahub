/**
 * 旧视图（阶段77 词汇表 · 影子工作区）：分集列表视图，跟 StudioWorkspace 共用 /api/studio/episodes。
 * 「集（episode）」在服务端属 studio 扩展而非 drama 域，所以它没有对应的词表概念。
 * 新能力不要再加到这里。
 */
import { useEffect, useState } from "react";
import { ChevronDown, ChevronRight, Clapperboard, Loader2, Play, Plus, Save, Scissors, Trash2 } from "lucide-react";
import { WorkspacePage } from "../WorkspacePage";
import { EmbedShell } from "./shell";
import {
  createStudioProject,
  fetchStudioEpisodes,
  fetchStudioProjects,
  importBoardText,
  runEpisodePipeline,
  saveStudioEpisodes,
  splitStudioEpisodes,
  type EpisodeDraft,
  type StudioEpisode,
  type StudioProject,
} from "../api";
import { useConfirm } from "../ui/ConfirmDialog";
import { Select } from "../ui/Select";

const EMPTY: EpisodeDraft = { title: "", synopsis: "", content: "" };

const toDraft = (episode: StudioEpisode): EpisodeDraft => ({
  title: episode.title,
  synopsis: episode.synopsis,
  content: episode.content,
});

const cell: React.CSSProperties = {
  width: "100%",
  border: "1px solid rgba(127,127,127,.28)",
  borderRadius: 6,
  padding: "6px 8px",
  fontSize: "0.75rem",
  background: "transparent",
  color: "inherit",
  fontFamily: "inherit",
  resize: "vertical",
};

const btn: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: 4,
  padding: "4px 9px",
  borderRadius: 6,
  border: "1px solid rgba(127,127,127,.3)",
  background: "transparent",
  color: "inherit",
  cursor: "pointer",
  fontSize: "0.75rem",
};

/** 分集：把剧本按「第N集 / EP01」拆成多集，逐集编辑、保存，可送入导演台。 */
export function EpisodesWorkspace({ onClose, onSendToDirector, embedded = false }: { onClose: () => void; onSendToDirector?: (text: string) => void; embedded?: boolean }) {
  const Shell = embedded ? EmbedShell : WorkspacePage;
  const confirmAction = useConfirm();
  const [projects, setProjects] = useState<StudioProject[]>([]);
  const [projectId, setProjectId] = useState("");
  const [episodes, setEpisodes] = useState<EpisodeDraft[]>([]);
  const [savedEpisodes, setSavedEpisodes] = useState<StudioEpisode[]>([]);
  const [pipelineStages, setPipelineStages] = useState<string[]>(["outline", "scriptWrite", "boardSplit"]);
  const [pipelineOut, setPipelineOut] = useState<Record<string, Record<string, string>>>({});
  const [runningIndex, setRunningIndex] = useState<number | null>(null);
  const [showPipelineOut, setShowPipelineOut] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [openIndex, setOpenIndex] = useState(0);
  const [splitText, setSplitText] = useState("");
  const [showSplit, setShowSplit] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetchStudioProjects();
        let list = res.projects;
        if (list.length === 0) {
          const created = await createStudioProject("未命名短剧");
          list = [created.project];
        }
        if (cancelled) return;
        setProjects(list);
        setProjectId(list[0].id);
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!projectId) return;
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetchStudioEpisodes(projectId);
        if (cancelled) return;
        setEpisodes(res.episodes.map(toDraft));
        setSavedEpisodes(res.episodes);
        setPipelineOut({});
        setDirty(false);
        setOpenIndex(0);
        setError("");
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  const patch = (index: number, key: keyof EpisodeDraft, value: string) => {
    setEpisodes(prev => prev.map((item, i) => (i === index ? { ...item, [key]: value } : item)));
    setDirty(true);
  };

  const addEpisode = () => {
    setEpisodes(prev => [...prev, { ...EMPTY, title: `第${prev.length + 1}集` }]);
    setOpenIndex(episodes.length);
    setDirty(true);
  };

  const removeEpisode = (index: number) => {
    setEpisodes(prev => prev.filter((_, i) => i !== index));
    setDirty(true);
  };

  const save = async () => {
    if (!projectId) return false;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const res = await saveStudioEpisodes(projectId, episodes);
      setEpisodes(res.episodes.map(toDraft));
      setSavedEpisodes(res.episodes);
      setDirty(false);
      setNotice(`已保存 ${res.episodes.length} 集`);
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const doSplit = async () => {
    if (!splitText.trim()) {
      setNotice("先粘贴整段剧本文本");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const res = await splitStudioEpisodes(projectId, splitText);
      setEpisodes(res.episodes.map(item => ({ title: item.title, synopsis: item.synopsis, content: item.content })));
      setSavedEpisodes([]);
      setPipelineOut({});
      setDirty(true);
      setShowSplit(false);
      setSplitText("");
      setOpenIndex(0);
      setNotice(`已拆出 ${res.episodes.length} 集，记得保存`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const runPipeline = async (index: number) => {
    const ep = savedEpisodes[index];
    if (!ep) {
      setNotice("请先保存分集，再跑流水线");
      return;
    }
    if (dirty) {
      setNotice("有未保存改动，先保存再跑流水线");
      return;
    }
    if (pipelineStages.length === 0) {
      setNotice("至少勾选一个流水线阶段");
      return;
    }
    setRunningIndex(index);
    setError("");
    setNotice("");
    try {
      const res = await runEpisodePipeline(projectId, ep.id, pipelineStages);
      setPipelineOut(prev => ({ ...prev, [ep.id]: res.outputs }));
      setShowPipelineOut(true);
      if (res.ok) setNotice(`第 ${index + 1} 集流水线完成：${res.ranStages.map(item => item.label).join(" → ")}`);
      else setNotice(`第 ${index + 1} 集在「${res.failedLabel ?? res.failedStage}」中断：${res.error ?? ""}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setRunningIndex(null);
    }
  };

  const totalChars = episodes.reduce((sum, item) => sum + item.content.length, 0);

  return (
    <Shell title="分集" subtitle="剧本按集拆分 · 逐集编辑 · 送入导演台" onClose={onClose}>
      <div style={{ display: "flex", flexDirection: "column", height: "100%", minHeight: 0, gap: 10 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", paddingBottom: 10, borderBottom: "1px solid rgba(127,127,127,.18)" }}>
          <strong style={{ fontSize: "0.8125rem" }}>项目</strong>
          <Select
            ariaLabel="项目"
            className="is-wide"
            value={projectId}
            options={projects.map(item => ({ value: item.id, label: item.title }))}
            onValueChange={next => {
              void (async () => {
                if (dirty) {
                  const ok = await confirmAction({
                    title: "当前分集还没保存",
                    body: "切换项目会丢掉这一版未保存的分集内容。",
                    confirmText: "切换",
                    danger: true,
                  });
                  if (!ok) return;
                }
                setProjectId(next);
              })();
            }}
          />
          <button type="button" style={btn} onClick={addEpisode}><Plus size={14} />加一集</button>
          <button type="button" style={btn} onClick={() => setShowSplit(value => !value)}><Scissors size={14} />按剧本拆分</button>
          <button type="button" style={{ ...btn, fontWeight: 600 }} onClick={() => void save()} disabled={busy || !dirty}>
            <Save size={14} />{busy ? "保存中…" : dirty ? "保存" : "已保存"}
          </button>
          <span style={{ fontSize: "0.75rem", opacity: 0.7 }}>流水线阶段</span>
          {[
            { key: "outline", label: "大纲" },
            { key: "scriptWrite", label: "剧本" },
            { key: "boardSplit", label: "分镜" },
          ].map(stage => (
            <label key={stage.key} style={{ fontSize: "0.75rem", display: "inline-flex", alignItems: "center", gap: 3 }}>
              <input
                type="checkbox"
                checked={pipelineStages.includes(stage.key)}
                onChange={event =>
                  setPipelineStages(prev => (event.target.checked ? [...prev, stage.key] : prev.filter(key => key !== stage.key)))
                }
              />
              {stage.label}
            </label>
          ))}
          <button type="button" style={btn} onClick={() => setShowPipelineOut(value => !value)}>
            {showPipelineOut ? "隐藏" : "查看"}产出
          </button>
          <span style={{ marginLeft: "auto", fontSize: "0.75rem", opacity: 0.65 }}>共 {episodes.length} 集 · {totalChars} 字</span>
        </div>

        {showSplit && (
          <div style={{ display: "flex", flexDirection: "column", gap: 6, padding: 10, border: "1px dashed rgba(127,127,127,.35)", borderRadius: 8 }}>
            <textarea
              value={splitText}
              onChange={event => setSplitText(event.target.value)}
              placeholder={"粘贴整段剧本，按「第1集 / 第2集」「EP01」「Episode 1」等标记自动拆分；无标记则整篇作为第 1 集。会覆盖当前分集。"}
              style={{ ...cell, minHeight: 100 }}
            />
            <div style={{ display: "flex", gap: 8 }}>
              <button type="button" style={btn} onClick={() => void doSplit()} disabled={busy}>解析并替换</button>
              <button type="button" style={btn} onClick={() => setShowSplit(false)}>取消</button>
            </div>
          </div>
        )}

        {error && <div style={{ color: "#d9534f", fontSize: "0.75rem" }}>{error}</div>}
        {notice && <div style={{ color: "#2e9e6b", fontSize: "0.75rem" }}>{notice}</div>}

        <div style={{ flex: 1, minHeight: 0, overflow: "auto", display: "flex", flexDirection: "column", gap: 8 }}>
          {episodes.length === 0 ? (
            <div className="dg-card" style={{ padding: 20, display: "flex", flexDirection: "column", gap: 10 }}>
              <strong style={{ fontSize: "0.875rem" }}>还没有分集</strong>
              <p className="dg-hint" style={{ margin: 0 }}>
                有完整剧本时点「按剧本拆分」，会自动识别「第 1 集 / EP01」这类标题拆成多集；
                也可以「加一集」手写。分集建好后，每一集都能单独跑「大纲 → 剧本 → 分镜」。
              </p>
              <div className="dg-actions" style={{ marginTop: 0 }}>
                <button type="button" className="dg-btn-primary" onClick={addEpisode}>
                  <Plus size={14} />加一集
                </button>
                <button type="button" onClick={() => void doSplit()} disabled={busy}>
                  <Scissors size={14} />{busy ? "拆分中…" : "按剧本拆分"}
                </button>
              </div>
            </div>
          ) : (
            episodes.map((episode, index) => {
              const open = openIndex === index;
              return (
                <div key={index} style={{ border: "1px solid rgba(127,127,127,.22)", borderRadius: 8 }}>
                  <div
                    style={{ display: "flex", alignItems: "center", gap: 8, padding: "8px 10px", cursor: "pointer" }}
                    onClick={() => setOpenIndex(open ? -1 : index)}
                  >
                    {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                    <span style={{ fontSize: "0.75rem", opacity: 0.6 }}>第 {index + 1} 集</span>
                    <input
                      value={episode.title}
                      onClick={event => event.stopPropagation()}
                      onChange={event => patch(index, "title", event.target.value)}
                      style={{ ...cell, flex: 1, padding: "3px 6px" }}
                    />
                    <span style={{ fontSize: "0.6875rem", opacity: 0.55 }}>{episode.content.length} 字</span>
                    <button type="button" title="删除本集" style={{ ...btn, padding: "3px 5px" }} onClick={event => { event.stopPropagation(); removeEpisode(index); }}>
                      <Trash2 size={12} />
                    </button>
                    <button
                      type="button"
                      title="跑流水线（大纲→剧本→分镜）"
                      style={{ ...btn, padding: "3px 6px" }}
                      disabled={runningIndex === index}
                      onClick={event => { event.stopPropagation(); void runPipeline(index); }}
                    >
                      {runningIndex === index ? <Loader2 size={12} /> : <Play size={12} />}跑流水线
                    </button>
                    <button
                      type="button"
                      title="送入导演台"
                      style={{ ...btn, padding: "3px 6px" }}
                      onClick={event => { event.stopPropagation(); onSendToDirector?.(episode.content); }}
                    >
                      <Clapperboard size={12} />送入导演台
                    </button>
                  </div>
                  {open && (
                    <div style={{ display: "flex", flexDirection: "column", gap: 6, padding: "0 10px 10px" }}>
                      <input
                        value={episode.synopsis}
                        onChange={event => patch(index, "synopsis", event.target.value)}
                        placeholder="本集梗概"
                        style={{ ...cell, padding: "5px 7px" }}
                      />
                      <textarea
                        value={episode.content}
                        onChange={event => patch(index, "content", event.target.value)}
                        placeholder="本集正文 / 分场"
                        style={{ ...cell, minHeight: 140 }}
                      />
                      {showPipelineOut && savedEpisodes[index] && pipelineOut[savedEpisodes[index].id] && (
                        <div style={{ display: "flex", flexDirection: "column", gap: 6, borderTop: "1px dashed rgba(127,127,127,.3)", paddingTop: 8 }}>
                          <strong style={{ fontSize: "0.75rem", opacity: 0.8 }}>流水线产出</strong>
                          {pipelineOut[savedEpisodes[index].id].boardSplit && (
                            <button
                              type="button"
                              style={{ ...btn, padding: "3px 8px", alignSelf: "flex-start" }}
                              onClick={async () => {
                                try {
                                  const r = await importBoardText(projectId, savedEpisodes[index].id, pipelineOut[savedEpisodes[index].id].boardSplit);
                                  setNotice(`已回填 ${r.imported} 个镜头到第 ${index + 1} 集分镜板`);
                                } catch (err) {
                                  setError(err instanceof Error ? err.message : String(err));
                                }
                              }}
                            >
                              <Clapperboard size={12} />回填分镜板
                            </button>
                          )}
                          {Object.entries(pipelineOut[savedEpisodes[index].id]).map(([stageKey, content]) => (
                            <div key={stageKey} style={{ display: "flex", flexDirection: "column", gap: 3 }}>
                              <span style={{ fontSize: "0.6875rem", opacity: 0.6 }}>{stageKey}</span>
                              <textarea readOnly value={content} style={{ ...cell, minHeight: 90, opacity: 0.9 }} />
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </Shell>
  );
}
