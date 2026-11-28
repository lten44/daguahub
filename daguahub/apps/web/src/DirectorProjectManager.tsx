import { useEffect, useRef, useState } from "react";
import { fetchStoryboardProject, fetchStoryboardProjects, saveStoryboardProject, type StoryboardProjectInfo } from "./api";
import { directorProjectApi, type ProjectDeletePreview, type TrashedProject } from "./directorProjectApi";
import { Modal } from "./ui/Modal";
import { ErrorText } from "./ui/ErrorText";
import "./directorProjects.css";

const size = (bytes: number) => bytes >= 1024 ** 3 ? `${(bytes / 1024 ** 3).toFixed(2)} GB` : `${(bytes / 1024 ** 2).toFixed(1)} MB`;
export function DirectorProjectManager({ currentId, onClose, onOpen, onChanged }: { currentId: string; onClose: () => void;
  onOpen: (id: string) => Promise<void>; onChanged: (deletedId?: string) => Promise<void> }) {
  const [projects, setProjects] = useState<StoryboardProjectInfo[]>([]), [trash, setTrash] = useState<TrashedProject[]>([]);
  const [tab, setTab] = useState<"projects" | "trash">("projects"), [search, setSearch] = useState("");
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), [message, setMessage] = useState("");
  const [preview, setPreview] = useState<ProjectDeletePreview | null>(null), [confirmed, setConfirmed] = useState(false);
  const [rename, setRename] = useState<{ id: string; title: string } | null>(null);
  const working = useRef(false);
  const refresh = async () => { const [items, deleted] = await Promise.all([fetchStoryboardProjects(), directorProjectApi.trash()]); setProjects(items); setTrash(deleted.items); };
  const task = async (work: () => Promise<void>) => {
    if (working.current) return; working.current = true; setBusy(true); setError(""); setMessage("");
    try { await work(); } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { working.current = false; setBusy(false); }
  };
  useEffect(() => { void task(refresh); }, []);
  return <Modal open onClose={onClose} label="导演台项目管理" className="dg-director-manager" canClose={!busy} autofocusKey={busy}>
    <section className="director-project-manager">
    <header><div><h3>项目管理</h3><p>整理项目与生成结果，删除前先核对影响范围。</p></div><button disabled={busy} onClick={onClose}>关闭管理</button></header>
    <nav aria-label="项目管理分类"><button disabled={busy} aria-pressed={tab === "projects"} onClick={() => { setTab("projects"); setPreview(null); }}>项目 {projects.length}</button><button disabled={busy} aria-pressed={tab === "trash"} onClick={() => { setTab("trash"); setPreview(null); }}>回收站 {trash.length}</button></nav>
    <div className="director-project-content" aria-busy={busy}>
      {error && <ErrorText message={error} className="director-error" urgent />}{message && <p className="director-callout" role="status">{message}</p>}
      {busy && <p role="status">正在核对与处理，请稍候…</p>}
      {preview ? <section className="director-project-confirm"><h3>删除“{preview.title}”</h3><p>移除项目、{preview.runs} 个制作版本及其任务记录；专属生成文件 {preview.files} 个，{size(preview.bytes)}，一起移入项目回收站，可恢复。</p>
        <p>手动上传的照片、参考视频和公共原片保留。</p>
        {!!preview.shared.length && <details open><summary>{preview.shared.length} 个共用文件将保留</summary>{preview.shared.map(file => <p key={file.name}>{file.name} · {file.usedBy.join("、")}</p>)}</details>}
        {!!preview.missing && <p>{preview.missing} 个已知文件已不存在，不再重复处理。</p>}
        {!!preview.unavailable && <p className="director-callout">有 {preview.unavailable} 条旧任务无法追溯Comfy原始输出；清理已知结果，其余历史原片无法保证全部找齐。</p>}
        {preview.blocked ? <p className="director-error" role="alert">{preview.reason}</p> : <label className="director-review"><input type="checkbox" checked={confirmed} disabled={busy} onChange={event => setConfirmed(event.target.checked)} />确认删除此项目并清理其专属生成文件</label>}
        <div className="director-row"><button disabled={busy} onClick={() => { setPreview(null); setConfirmed(false); }}>返回项目列表</button><button className="director-danger" disabled={busy || !confirmed || preview.blocked} onClick={() => void task(async () => {
          const result = await directorProjectApi.remove(preview); await onChanged(preview.id); setPreview(null); setConfirmed(false); await refresh();
          // 素材库页面可能同时开着，删除后让它立刻重读，避免看到已经进回收站的旧列表。
          window.dispatchEvent(new CustomEvent("daguahub:library-changed", { detail: { reason: "project-deleted" } }));
          setMessage(`已删除项目，${result.files} 个生成文件移入回收站；保留 ${result.shared} 个共用文件。`);
        })}>删除项目及 {preview.files} 个文件</button></div></section> : <>
        <input type="search" aria-label="搜索项目" data-autofocus placeholder="搜索项目名称" spellCheck={false} autoCorrect="off" autoCapitalize="off" enterKeyHint="search" value={search} disabled={busy} onChange={event => setSearch(event.target.value)} />
        {tab === "projects" ? projects.filter(item => item.title.toLowerCase().includes(search.toLowerCase())).map(item => <article key={item.id}>
          {rename?.id === item.id ? <div className="director-row"><input aria-label="新的项目名称" maxLength={500} required data-error="dg-rename-error" value={rename.title} disabled={busy} onChange={event => setRename({ ...rename, title: event.target.value })} /><span className="dg-field-error" id="dg-rename-error">项目名称不能为空。</span><button disabled={busy || !rename.title.trim()} onClick={() => void task(async () => {
            const saved = await fetchStoryboardProject(item.id); await saveStoryboardProject(item.id, saved.version, { ...saved.storyboard, title: rename.title.trim() }); setRename(null); await onChanged(); await refresh();
          })}>保存名称</button><button disabled={busy} onClick={() => setRename(null)}>取消</button></div> : <h4>{item.title}{item.id === currentId && <small>当前项目</small>}</h4>}
          <p>更新于 {new Date(item.updatedAt).toLocaleString("zh-CN")} · 版本 {item.version}</p>
          <div className="director-row"><button disabled={busy} onClick={() => void task(async () => { await onOpen(item.id); onClose(); })}>打开项目</button><button disabled={busy} onClick={() => setRename({ id: item.id, title: item.title })}>重命名</button><button className="director-danger" disabled={busy} onClick={() => void task(async () => { setPreview(await directorProjectApi.preview(item.id)); setConfirmed(false); })}>删除项目…</button></div>
        </article>) : <><p>项目和专属生成文件可一并恢复。移入回收站不会立即释放磁盘空间。</p>{trash.filter(item => item.title.toLowerCase().includes(search.toLowerCase())).map(item => <article key={item.id}><h4>{item.title}</h4><p>{new Date(item.deletedAt).toLocaleString("zh-CN")} · {item.files} 个文件 · {size(item.bytes)}</p><button disabled={busy} onClick={() => void task(async () => { await directorProjectApi.restore(item.id); await onChanged(); await refresh(); setMessage(`已恢复“${item.title}”及其生成文件。`); })}>恢复项目与文件</button></article>)}</>}
        {(tab === "projects" ? projects : trash).length === 0 && <p className="director-note">{tab === "projects" ? "暂无项目。关闭管理后可导入脚本或参考视频。" : "项目回收站为空。"}</p>}
      </>}
    </div>
  </section></Modal>;
}
