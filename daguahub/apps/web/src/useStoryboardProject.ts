import { useEffect, useRef, useState } from "react";
import { createStoryboardProject, fetchStoryboardProject,
  fetchStoryboardProjects, saveStoryboardProject, type Storyboard,
  type StoryboardProject, type StoryboardProjectInfo } from "./api";
import { StoryboardDraft } from "./storyboardDraft";

export function useStoryboardProject() {
  const [storyboard, setStoryboard] = useState<Storyboard | null>(null);
  const [projects, setProjects] = useState<StoryboardProjectInfo[]>([]);
  const [projectId, setProjectId] = useState("");
  const [loading, setLoading] = useState(true);
  const [saveState, setSaveState] = useState<"saved" | "saving" | "error">("saved");
  const [error, setError] = useState("");
  const session = useRef(new StoryboardDraft(saveStoryboardProject));
  const latest = useRef(storyboard);
  latest.current = storyboard;

  const attach = (project: StoryboardProject) => {
    session.current.open(project);
    latest.current = project.storyboard;
    setStoryboard(project.storyboard);
    setProjectId(project.id);
    setProjects(items => [project, ...items.filter(item => item.id !== project.id)]);
    setSaveState("saved");
    localStorage.setItem("daguahub:storyboard-project", project.id);
  };

  const saveDraft = async (): Promise<boolean> => {
    if (!latest.current || !session.current.current) return true;
    session.current.edit(latest.current);
    setSaveState("saving");
    try {
      await session.current.save();
      setSaveState("saved");
      return true;
    } catch (reason) {
      setSaveState("error");
      setError(String(reason).includes("409")
        ? "另一窗口已更新此项目，当前编辑仍在；请点“另存项目”保留修改。"
        : "分镜保存失败，当前编辑仍保留；请重试保存，暂勿刷新页面。");
      return false;
    }
  };

  const openProject = async (id: string) => {
    setLoading(true);
    try {
      if (!(await saveDraft())) return false;
      attach(await fetchStoryboardProject(id));
      setError("");
      return true;
    } catch (reason) { setError(`打开分镜项目失败：${String(reason)}`); return false; }
    finally { setLoading(false); }
  };

  const createFrom = async (getBoard: () => Promise<Storyboard>) => {
    setLoading(true);
    try {
      if (!(await saveDraft())) return false;
      attach(await createStoryboardProject(await getBoard()));
      setError("");
      return true;
    } catch (reason) { setError(`新建分镜项目失败：${String(reason)}`); return false; }
    finally { setLoading(false); }
  };

  const saveAsProject = async () => {
    const board = latest.current;
    if (!board) return;
    setLoading(true);
    try {
      const project = await createStoryboardProject({ ...board, title: `${board.title || "分镜"} · 副本` });
      session.current = new StoryboardDraft(saveStoryboardProject);
      attach(project);
      setError("");
    } catch (reason) { setError(`另存失败，当前编辑仍保留：${String(reason)}`); }
    finally { setLoading(false); }
  };

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const items = await fetchStoryboardProjects();
        if (cancelled) return;
        setProjects(items);
        const savedId = localStorage.getItem("daguahub:storyboard-project");
        const selected = items.find(item => item.id === savedId) ?? items[0];
        if (selected) { const project = await fetchStoryboardProject(selected.id); if (!cancelled) attach(project); }
      } catch (reason) { if (!cancelled) setError(`读取分镜项目失败：${String(reason)}`); }
      finally { if (!cancelled) setLoading(false); }
    })();
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (!storyboard) return;
    session.current.edit(storyboard);
    if (!session.current.dirty) return;
    setSaveState("saving");
    const timer = window.setTimeout(() => { void saveDraft(); }, 500);
    return () => window.clearTimeout(timer);
  }, [storyboard]);

  useEffect(() => {
    const protect = (event: BeforeUnloadEvent) => {
      if (latest.current) session.current.edit(latest.current);
      if (session.current.dirty) event.preventDefault();
    };
    window.addEventListener("beforeunload", protect);
    return () => window.removeEventListener("beforeunload", protect);
  }, []);

  const replaceDraft = async (board: Storyboard): Promise<boolean> => {
    latest.current = board; setStoryboard(board); session.current.edit(board);
    return saveDraft();
  };
  const refreshProjects = async (deletedId?: string) => {
    const items = await fetchStoryboardProjects(); setProjects(items);
    if (deletedId === projectId) {
      session.current = new StoryboardDraft(saveStoryboardProject); latest.current = null;
      setStoryboard(null); setProjectId(""); localStorage.removeItem("daguahub:storyboard-project");
      setSaveState("saved");
      if (items[0]) attach(await fetchStoryboardProject(items[0].id));
    } else if (projectId && items.some(item => item.id === projectId)) {
      attach(await fetchStoryboardProject(projectId));
    }
  };
  return { storyboard, setStoryboard, projects, projectId, loading, saveState, error, setError, replaceDraft,
    saveDraft, openProject, createFrom, saveAsProject, refreshProjects };
}
