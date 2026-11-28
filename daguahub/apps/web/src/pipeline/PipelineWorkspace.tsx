import { useEffect, useState } from "react";
import { ClipboardList, Plus, Trash2, Workflow } from "lucide-react";
import { WorkspacePage } from "../WorkspacePage";
import { Tabs, TabsList, TabsTrigger } from "../ui/Tabs";
import { BoardWorkspace } from "../studio/BoardWorkspace";
import { EpisodesWorkspace } from "../studio/EpisodesWorkspace";
import { StudioWorkspace } from "../studio/StudioWorkspace";
import { fetchEditorStages, importStoryboardToEditor, type PipelineGroup, type PipelineStageView } from "../api";
import "../styles/pipeline.css";

interface ShotRow {
  url: string;
  seconds: string;
}

/** 流水线内的分段：阶段总览 + 三个旧版视图（就地渲染，不再跳页）。 */
type PipelineView = "stages" | "episodes" | "board" | "studio";

const VIEWS: Array<{ value: PipelineView; label: string }> = [
  { value: "stages", label: "阶段总览" },
  { value: "episodes", label: "分集" },
  { value: "board", label: "分镜板" },
  { value: "studio", label: "短剧创作台" },
];

/** 创作流水线：按 8 个生产阶段展示 26 个技能阶段，并把分集/分镜板/创作台收进同一页分段。 */
export function PipelineWorkspace({ onClose, onOpenEditor, onOpenExtensions, onOpenSkills, onSendToDirector }: {
  onClose: () => void;
  onOpenEditor?: () => void;
  onOpenExtensions?: () => void;
  onOpenSkills?: () => void;
  onSendToDirector?: (text: string) => void;
}) {
  const [groups, setGroups] = useState<PipelineGroup[]>([]);
  const [stages, setStages] = useState<PipelineStageView[]>([]);
  const [error, setError] = useState("");
  const [rows, setRows] = useState<ShotRow[]>([{ url: "", seconds: "3" }]);
  const [name, setName] = useState("导入分镜");
  const [busy, setBusy] = useState(false);
  const [imported, setImported] = useState<{ id: string; count: number } | null>(null);
  const [view, setView] = useState<PipelineView>("stages");

  useEffect(() => {
    void fetchEditorStages()
      .then(data => { setGroups(data.groups); setStages(data.stages); })
      .catch(err => setError(err instanceof Error ? err.message : String(err)));
  }, []);

  const stageByKey = new Map(stages.map(stage => [stage.key, stage]));

  const updateRow = (index: number, patch: Partial<ShotRow>) => {
    setRows(current => current.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  };

  const doImport = async () => {
    const shots = rows
      .filter(row => row.url.trim())
      .map(row => ({ url: row.url.trim(), durationSeconds: Number(row.seconds) || 3 }));
    if (shots.length === 0) { setError("至少填一个带地址的镜头"); return; }
    setBusy(true);
    setError("");
    try {
      const result = await importStoryboardToEditor({ name: name.trim() || "导入分镜", shots });
      setImported({ id: result.project.id, count: result.importedClipCount });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <WorkspacePage
      title="创作流水线"
      subtitle={view === "stages" ? "按生产阶段组织的 27 个技能阶段 · 分镜导入剪辑" : "旧版视图已并入流水线 · 切回阶段总览继续"}
      onClose={onClose}
    >
      <Tabs value={view} onValueChange={value => setView(value as PipelineView)}>
        <TabsList label="流水线视图" className="pl-tabs">
          {VIEWS.map(item => <TabsTrigger key={item.value} value={item.value}>{item.label}</TabsTrigger>)}
        </TabsList>
      </Tabs>

      {view === "stages" && (
        <div className="pl-layout">
          <section className="pl-stages" aria-label="生产阶段">
            {error && <p className="pl-error">{error}</p>}
            {groups.map(group => (
              <article key={group.key} className="pl-group">
                <header>
                  <h2><Workflow size={16} aria-hidden="true" /> {group.label}</h2>
                  <p>{group.hint}</p>
                </header>
                {group.stages.length === 0
                  ? <p className="pl-muted">该阶段在剪辑台 / 分集视图中完成。</p>
                  : (
                    <ul>
                      {group.stages.map(key => {
                        const stage = stageByKey.get(key);
                        if (!stage) return null;
                        return (
                          <li key={key}>
                            <strong>{stage.label}</strong>
                            <small>默认技能：{stage.defaultSkill} · 可选 {stage.skills.length}</small>
                          </li>
                        );
                      })}
                    </ul>
                  )}
              </article>
            ))}
          </section>

          <aside className="pl-import" aria-label="分镜导入">
            <h2><ClipboardList size={16} aria-hidden="true" /> 分镜 → 剪辑工程</h2>
            <label className="pl-field">工程名<input value={name} onChange={event => setName(event.target.value)} aria-label="工程名" /></label>
            <ul className="pl-rows">
              {rows.map((row, index) => (
                <li key={index}>
                  <input value={row.url} onChange={event => updateRow(index, { url: event.target.value })} placeholder="视频/图片地址（/api/library/file?…）" aria-label={`镜头${index + 1}地址`} />
                  <input value={row.seconds} onChange={event => updateRow(index, { seconds: event.target.value })} aria-label={`镜头${index + 1}秒`} className="pl-seconds" />
                  <button type="button" onClick={() => setRows(current => current.filter((_, i) => i !== index))} aria-label={`删除镜头${index + 1}`}><Trash2 size={14} aria-hidden="true" /></button>
                </li>
              ))}
            </ul>
            <button type="button" className="pl-add" onClick={() => setRows(current => [...current, { url: "", seconds: "3" }])} aria-label="加一个镜头"><Plus size={14} aria-hidden="true" /> 加镜头</button>
            <button type="button" className="pl-import-btn" onClick={() => void doImport()} disabled={busy} aria-label="导入到剪辑工程">{busy ? "导入中…" : "导入到剪辑工程"}</button>
            {imported && (
              <p className="pl-done">
                已导入 {imported.count} 个片段。
                {onOpenEditor && <button type="button" onClick={onOpenEditor}>去剪辑台</button>}
                <span className="pipeline-legacy">
                  旧版视图：
                  <button type="button" onClick={() => setView("episodes")}>分集</button>
                  <button type="button" onClick={() => setView("board")}>分镜板</button>
                  <button type="button" onClick={() => setView("studio")}>短剧创作台</button>
                </span>
              </p>
            )}
          </aside>
        </div>
      )}

      {view === "episodes" && (
        <div className="pl-embed">
          <EpisodesWorkspace embedded onClose={() => setView("stages")} onSendToDirector={onSendToDirector} />
        </div>
      )}

      {view === "board" && (
        <div className="pl-embed">
          <BoardWorkspace embedded onClose={() => setView("stages")} onOpenSkills={onOpenSkills} />
        </div>
      )}

      {view === "studio" && (
        <div className="pl-embed">
          <StudioWorkspace
            embedded
            onClose={() => setView("stages")}
            onOpenExtensions={onOpenExtensions}
            onOpenSkills={onOpenSkills}
            onSendToDirector={onSendToDirector}
          />
        </div>
      )}
    </WorkspacePage>
  );
}
