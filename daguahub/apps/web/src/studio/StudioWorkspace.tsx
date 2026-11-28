/**
 * 旧视图（阶段77 词汇表 · 影子工作区）：画布之外的「工作室」面板。
 * 它与 drama 域的 /api/director 路由并行存在，名字里的 studio 不对应词表里的「短剧」。
 * 新能力不要再加到这里 —— 短剧编排走 apps/server/src/drama/ 与 drama 词汇。
 */
import { useEffect, useMemo, useRef, useState } from "react";
import {
  Bot, Check, ClipboardCopy, Download, Film, Lock as LockIcon, Loader2, Play, Unlock as UnlockIcon, Wand2,
} from "lucide-react";
import { WorkspacePage } from "../WorkspacePage";
import { EmbedShell } from "./shell";
import { fetchProviders, fetchSkillPrompt, fetchSkills, runSkill, type PublicProvider, type SkillStage, type SkillsResponse } from "../api";
import { useConfirm } from "../ui/ConfirmDialog";
import { CopyButton } from "../ui/CopyButton";
import { Select } from "../ui/Select";

/** Radix Select 不接受空串选项值，用哨兵表示「无项目」。 */
const NONE_PROJECT = "__none__";
import { AgentPanel } from "./AgentPanel";
import { fetchCharacters, type Character } from "../api";
import {
  createStudioProject,
  deleteStudioProject,
  fetchStudioOutputs,
  fetchStudioProjects,
  fetchStudioSettings,
  renameStudioProject,
  saveStudioOutput,
  setStageLock,
  saveStudioSettings,
  type StudioProject,
} from "../api";

const LS_KEY = "dagua.studio.outputs.v1";

function loadOutputs(): Record<string, string> {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? (parsed as Record<string, string>) : {};
  } catch {
    return {};
  }
}

/** 短剧流水线：按导演大师的阶段流（选题→大纲→角色场景道具→出图→剧本→分镜→视频提示词）逐阶段用技能产出文本。 */
const DIRECTOR_STAGES = new Set(["scriptWrite", "scriptRevise", "boardSplit", "boardAdd", "boardRevise", "outline"]);

export function StudioWorkspace({ onClose, onOpenExtensions, onOpenSkills, onSendToDirector, embedded = false, seedInput }: { onClose: () => void; onOpenExtensions?: () => void; onOpenSkills?: () => void; onSendToDirector?: (text: string) => void; embedded?: boolean; seedInput?: string }) {
  const Shell = embedded ? EmbedShell : WorkspacePage;
  const confirmAction = useConfirm();
  const [data, setData] = useState<SkillsResponse | null>(null);
  const [providers, setProviders] = useState<PublicProvider[]>([]);
  const [providerId, setProviderId] = useState("");
  const [temperature, setTemperature] = useState(0.8);
  const [activeStage, setActiveStage] = useState("");
  // Agent 侧栏默认收起 —— 这一块本来就是两列（输入 / 产出），再挤一列会把
  // 两个 textarea 都压窄。用户点了才展开。
  const [agentOpen, setAgentOpen] = useState(false);
  const [skillId, setSkillId] = useState("");
  const [prompt, setPrompt] = useState("");
  const [input, setInput] = useState(seedInput ?? '');
  useEffect(() => {
    if (seedInput) setInput(seedInput);
  }, [seedInput]);
  const [output, setOutput] = useState("");
  const [outputs, setOutputs] = useState<Record<string, string>>(() => loadOutputs());
  // 阶段锁：只存布尔，正文仍在 outputs 里。锁住后编辑器只读、技能不许跑、Agent 写回被服务端拒绝。
  useEffect(() => {
    fetchCharacters()
      .then(res => setCharacters(res.characters))
      .catch(() => setCharacters([]));
  }, []);

  const [locks, setLocks] = useState<Record<string, boolean>>({});
  // 项目名支持双击就地编辑（替掉原来的 window.prompt 弹窗）。
  const [titleDraft, setTitleDraft] = useState<string | null>(null);
  // @ 提及：角色名直接落进输入框，省得每次翻角色库抄名字。
  // 查的是 /api/characters（与分镜板的角色下拉同一份），不是画布节点。
  const [characters, setCharacters] = useState<Character[]>([]);
  const [mentionQuery, setMentionQuery] = useState<string | null>(null);
  const [mentionIndex, setMentionIndex] = useState(0);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const [projects, setProjects] = useState<StudioProject[]>([]);
  const [projectId, setProjectId] = useState("");
  const [busy, setBusy] = useState(false);
  const [loadingPrompt, setLoadingPrompt] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const [skills, prov] = await Promise.all([fetchSkills(), fetchProviders()]);
        if (cancelled) return;
        setData(skills);
        const llm = prov.providers.filter(item => item.kind !== "comfyui");
        setProviders(llm);
        if (llm.length) setProviderId(llm[0].id);
        const first = skills.stages[0];
        if (first) {
          setActiveStage(first.key);
          setSkillId(first.defaultSkill);
        }
        // 载入项目库；为空则自动建一个
        try {
          const projectRes = await fetchStudioProjects();
          let list = projectRes.projects;
          if (list.length === 0) {
            const created = await createStudioProject("未命名短剧");
            list = [created.project];
          }
          if (cancelled) return;
          setProjects(list);
          const pid = list[0].id;
          setProjectId(pid);
          const out = await fetchStudioOutputs(pid);
          if (cancelled) return;
          setOutputs(out.outputs);
    setLocks(out.locks ?? {});
          setOutput(out.outputs[first?.key ?? ""] ?? "");
          try {
            const { settings } = await fetchStudioSettings(pid);
            if (!cancelled) {
              if (settings.providerId) setProviderId(settings.providerId);
              setTemperature(settings.temperature);
            }
          } catch {
            /* 设置不可用时用默认 */
          }
        } catch {
          /* 项目库不可用时退回 localStorage */
        }
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const stages: SkillStage[] = data?.stages ?? [];
  const stage = useMemo(() => stages.find(item => item.key === activeStage), [stages, activeStage]);

  // 阶段切换 → 用默认技能并带出已存输出
  useEffect(() => {
    if (!stage) return;
    setSkillId(stage.defaultSkill);
    setOutput(outputs[stage.key] ?? "");
    setError("");
  }, [stage]);

  // 技能切换 → 取提示词正文做预览
  useEffect(() => {
    if (!skillId) {
      setPrompt("");
      return;
    }
    let cancelled = false;
    setLoadingPrompt(true);
    void fetchSkillPrompt(skillId)
      .then(body => {
        if (!cancelled) setPrompt(body.prompt ?? "");
      })
      .catch(err => {
        if (!cancelled) setPrompt("");
        setError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (!cancelled) setLoadingPrompt(false);
      });
    return () => {
      cancelled = true;
    };
  }, [skillId]);

  const mentionMatches = useMemo(() => {
    if (mentionQuery === null) return [];
    const q = mentionQuery.trim().toLowerCase();
    return characters.filter(item => !q || item.name.toLowerCase().includes(q)).slice(0, 6);
  }, [mentionQuery, characters]);

  // 只在光标前最后一段没有空白的「@xxx」上认提及，避免把邮箱之类当成选择器。
  const syncMention = (el: HTMLTextAreaElement) => {
    const caret = el.selectionStart ?? el.value.length;
    const upto = el.value.slice(0, caret);
    const at = upto.lastIndexOf("@");
    if (at < 0 || /[\s\n]/.test(upto.slice(at + 1))) {
      setMentionQuery(null);
      return;
    }
    setMentionQuery(upto.slice(at + 1));
    setMentionIndex(0);
  };

  const pickMention = (name: string) => {
    const el = inputRef.current;
    if (!el) {
      setInput(prev => `${prev}@${name} `);
      setMentionQuery(null);
      return;
    }
    const caret = el.selectionStart ?? el.value.length;
    const upto = el.value.slice(0, caret);
    const at = upto.lastIndexOf("@");
    const next = at >= 0 ? `${el.value.slice(0, at)}@${name} ${el.value.slice(caret)}` : `${el.value}@${name} `;
    setInput(next);
    setMentionQuery(null);
    requestAnimationFrame(() => {
      const pos = (at >= 0 ? at : el.value.length) + name.length + 2;
      el.focus();
      el.setSelectionRange(pos, pos);
    });
  };

  // 锁：乐观更新，失败回滚。服务端才是权威（人和 Agent 都按它拦）。
  async function toggleStageLock() {
    if (!projectId || !stage) return;
    const next = !locks[stage.key];
    setLocks(prev => ({ ...prev, [stage.key]: next }));
    try {
      await setStageLock(projectId, stage.key, next);
    } catch {
      setLocks(prev => ({ ...prev, [stage.key]: !next }));
      setError(next ? "锁定失败，稍后重试。" : "解锁失败，稍后重试。");
    }
  }

  function persistStage(stageKey: string, value: string) {
    const next = { ...outputs, [stageKey]: value };
    setOutputs(next);
    try {
      localStorage.setItem(LS_KEY, JSON.stringify(next));
    } catch {
      /* ignore quota */
    }
    // 锁住的阶段本地也不写库：服务端虽然会 409，但没必要发这一趟。
    if (projectId && !locks[stageKey]) void saveStudioOutput(projectId, stageKey, value).catch(() => undefined);
  }

  async function loadProject(id: string) {
    setProjectId(id);
    try {
      const res = await fetchStudioOutputs(id);
      setOutputs(res.outputs);
      setLocks(res.locks ?? {});
      setOutput(res.outputs[activeStage] ?? "");
    } catch {
      const ls = loadOutputs();
      setOutputs(ls);
      setOutput(ls[activeStage] ?? "");
    }
    try {
      const { settings } = await fetchStudioSettings(id);
      if (settings.providerId) setProviderId(settings.providerId);
      setTemperature(settings.temperature);
    } catch {
      /* 设置读取失败沿用当前值 */
    }
  }

  function persistSettings(patch: { providerId?: string; temperature?: number }) {
    if (!projectId) return;
    void saveStudioSettings(projectId, patch).catch(() => undefined);
  }

  function changeProvider(id: string) {
    setProviderId(id);
    persistSettings({ providerId: id });
  }

  function changeTemperature(raw: string) {
    const value = Number(raw);
    const next = Number.isFinite(value) ? Math.min(2, Math.max(0, value)) : 0.8;
    setTemperature(next);
    persistSettings({ temperature: next });
  }

  async function newProject() {
    const created = await createStudioProject("未命名短剧");
    setProjects(prev => [created.project, ...prev]);
    setOutputs({});
    setOutput("");
    await loadProject(created.project.id);
  }

  function startRenameProject() {
    const current = projects.find(p => p.id === projectId);
    if (!current) return;
    setTitleDraft(current.title);
  }

  // 回车或失焦都提交；Esc 放弃。空串视为放弃，不清成空名。
  async function commitRenameProject() {
    const current = projects.find(p => p.id === projectId);
    const draft = titleDraft;
    setTitleDraft(null);
    if (!current || draft === null) return;
    const next = draft.trim();
    if (!next || next === current.title) return;
    try {
      const res = await renameStudioProject(projectId, next);
      setProjects(prev => prev.map(p => (p.id === projectId ? res.project : p)));
    } catch {
      setError("改名失败，稍后重试。");
    }
  }

  // 保留一个显式入口给「重命名」按钮，行为与双击一致。
  const renameProject = startRenameProject;

  async function removeProject() {
    const current = projects.find(p => p.id === projectId);
    if (!current) return;
    if (
      !(await confirmAction({
        title: `删除项目「${current.title}」？`,
        body: "这个项目下每个阶段的产出（大纲、角色、分镜、剧集）都会一起删掉，删完无法恢复。",
        confirmText: "删除",
        danger: true,
      }))
    ) {
      return;
    }
    await deleteStudioProject(projectId);
    const rest = projects.filter(p => p.id !== projectId);
    if (rest.length === 0) {
      const created = await createStudioProject("未命名短剧");
      setProjects([created.project]);
      setOutputs({});
      setOutput("");
      await loadProject(created.project.id);
    } else {
      setProjects(rest);
      await loadProject(rest[0].id);
    }
  }

  async function handleRun() {
    if (!stage || !skillId || !input.trim()) return;
    setBusy(true);
    setError("");
    try {
      const result = await runSkill(skillId, input, providerId || undefined, temperature);
      setOutput(result.output);
      persistStage(stage.key, result.output);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  function download() {
    if (!stage || !output) return;
    const blob = new Blob([output], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${stage.key}-${skillId}.md`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const stageLocked = Boolean(stage && locks[stage.key]);
  const doneCount = stages.filter(item => (outputs[item.key] ?? "").trim()).length;
  const noProvider = providers.length === 0;

  const GROUPS: { title: string; match: RegExp }[] = [
    { title: "选题 · 大纲", match: /^(topic|outline)/ },
    { title: "角色", match: /^character/ },
    { title: "场景", match: /^scene/ },
    { title: "道具", match: /^prop/ },
    { title: "站位 · 资产图", match: /^(standing|assetImage|sceneAngle|refLayout)/ },
    { title: "剧本", match: /^script/ },
    { title: "分镜 · 视频", match: /^(board|shotVideo|episodeVideo|framePrompt)/ },
  ];
  const groupOf = (key: string) => GROUPS.find(group => group.match.test(key))?.title ?? "其他";
  const railRows = stages.map((item, index) => ({
    item,
    index,
    group: groupOf(item.key),
    headerBefore: index === 0 || groupOf(item.key) !== groupOf(stages[index - 1].key),
  }));


  return (
    <Shell title="短剧流水线" subtitle="选题 → 大纲 → 角色场景道具 → 出图 → 剧本 → 分镜 → 视频提示词" onClose={onClose}>
      <div className="dg-studio">
        {/* 阶段导轨 */}
        <aside className="dg-studio-rail">
          <div className="dg-rail-head">
            <span className="dg-rail-title">阶段</span>
            <span className="dg-rail-count">{doneCount}/{stages.length}</span>
          </div>
          {/* 原生 <progress> 而不是 div + 内层 i 手画宽度：隐式 role="progressbar"
              会把「已完成 3 个阶段，共 27 个」念给读屏，手画的宽度只是一段装饰。 */}
          <progress
            className="dg-rail-bar"
            value={doneCount}
            max={stages.length}
            aria-label="阶段完成进度"
          />
          {railRows.map(({ item, index, group, headerBefore }) => {
            const done = (outputs[item.key] ?? "").trim().length > 0;
            const active = item.key === activeStage;
            return (
              <div key={item.key}>
                {headerBefore && <div className="dg-rail-group">{group}</div>}
                <button
                  type="button"
                  onClick={() => setActiveStage(item.key)}
                  className={`dg-stage-item ${active ? "is-active" : ""}`}
                  title={item.label}
                >
                  <span className="dg-stage-num">{String(index + 1).padStart(2, "0")}</span>
                  <span className="dg-stage-label">{item.label}</span>
                  {done && <Check size={14} style={{ color: "#22c55e", flex: "none" }} />}
                </button>
              </div>
            );
          })}
        </aside>

        {/* 当前阶段工作区 */}
        <section className="dg-studio-main">
          <div className="dg-studio-topbar">
            <span className="dg-topbar-label">项目</span>
            {titleDraft !== null ? (
              <input
                className="dg-project-rename"
                aria-label="项目名称"
                autoFocus
                value={titleDraft}
                onChange={event => setTitleDraft(event.target.value)}
                onBlur={() => void commitRenameProject()}
                onKeyDown={event => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    void commitRenameProject();
                  } else if (event.key === "Escape") {
                    event.preventDefault();
                    setTitleDraft(null);
                  }
                }}
                title="回车保存，Esc 取消"
              />
            ) : (
              <span
                className="studio-project-pick"
                onDoubleClick={startRenameProject}
                title="双击可以就地改项目名"
              >
                <Select
                  ariaLabel="项目"
                  className="is-wide"
                  value={projectId || NONE_PROJECT}
                  options={
                    projects.length === 0
                      ? [{ value: NONE_PROJECT, label: "（无项目）" }]
                      : projects.map(item => ({
                          value: item.id,
                          label: `${item.title}（${item.stageCount} 阶段）`,
                        }))
                  }
                  onValueChange={next => {
                    if (next === NONE_PROJECT) return;
                    void loadProject(next);
                  }}
                />
              </span>
            )}
            <button type="button" onClick={() => void newProject()}>新建</button>
            <button type="button" onClick={() => void renameProject()} disabled={!projectId}>重命名</button>
            <button type="button" onClick={() => void removeProject()} disabled={!projectId}>删除</button>
            <span className="dg-spacer" />
            <span className="dg-hint">已完成 {doneCount} / {stages.length} 个阶段</span>
          </div>

          {!data && <p className="dg-hint">正在载入技能…</p>}
          {data && stage && (
            <>
              <header className="dg-stage-head">
                <div className="dg-stage-title">
                  <h2>{stage.label}</h2>
                  <p>{skillId}</p>
                </div>
                <div className="dg-stage-tools">
                  <button
                    type="button"
                    className={stageLocked ? "dg-stage-lock is-locked" : "dg-stage-lock"}
                    aria-pressed={stageLocked}
                    onClick={() => void toggleStageLock()}
                    disabled={!projectId}
                    title={
                      stageLocked
                        ? "这个阶段已锁定：编辑器只读、Agent 也写不进来。点一下解锁"
                        : "锁定这个阶段，避免生成或 Agent 覆盖你已经定稿的文字"
                    }
                  >
                    {stageLocked ? <LockIcon size={14} /> : <UnlockIcon size={14} />}
                    {stageLocked ? "已锁定" : "锁定"}
                  </button>
                  <button
                    type="button"
                    className={agentOpen ? "dg-stage-agent is-active" : "dg-stage-agent"}
                    aria-pressed={agentOpen}
                    onClick={() => setAgentOpen(open => !open)}
                    title="打开 Agent 助手：让它按当前阶段改这一栏的产出，你确认后才写进来"
                  >
                    <Bot size={14} /> Agent
                  </button>
                  <label>技能
                    <Select
                      ariaLabel="技能"
                      value={skillId}
                      options={stage.skills.map(skill => ({
                        value: skill.id,
                        label: skill.isDefault ? `${skill.label}（默认）` : skill.label,
                      }))}
                      onValueChange={setSkillId}
                    />
                  </label>
                  <label>文本模型
                    {noProvider ? (
                      <button type="button" onClick={onOpenExtensions} data-variant="ghost">
                        未配置，去添加
                      </button>
                    ) : (
                      <Select
                        ariaLabel="模型提供方"
                        value={providerId}
                        options={providers.map(item => ({
                          value: item.id,
                          label: `${item.name} · ${item.model || item.kind}`,
                        }))}
                        onValueChange={changeProvider}
                      />
                    )}
                  </label>
                  <label>温度
                    <input
                      className="dg-temp-input"
                      type="number"
                      min={0}
                      max={2}
                      step={0.1}
                      value={temperature}
                      onChange={event => changeTemperature(event.target.value)}
                      title="项目级默认温度，随项目保存"
                    />
                  </label>
                </div>
              </header>

              <div className={agentOpen ? "dg-studio-split is-agent-open" : "dg-studio-split"}>
                <div className="dg-studio-content">
                  <details className="dg-prompt">
                <summary>
                  技能提示词正文{loadingPrompt ? "（载入中…）" : `（${prompt.length} 字）`}
                </summary>
                <pre tabIndex={0} role="region" aria-label="技能提示词正文">{prompt}</pre>
              </details>

              <div className="dg-work-grid">
                <div className="dg-card">
                  <label htmlFor="dg-studio-input">输入 <small>题材 / 上一阶段结果</small></label>
                  <div className="dg-input-wrap">
                    <textarea
                      className="dg-input"
                      id="dg-studio-input"
                      ref={inputRef}
                      value={input}
                      onChange={event => {
                        setInput(event.target.value);
                        syncMention(event.currentTarget);
                      }}
                      onClick={event => syncMention(event.currentTarget)}
                      onBlur={() => setMentionQuery(null)}
                      onKeyDown={event => {
                        if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
                          void handleRun();
                          return;
                        }
                        if (mentionQuery === null || mentionMatches.length === 0) return;
                        if (event.key === "ArrowDown") {
                          event.preventDefault();
                          setMentionIndex(i => (i + 1) % mentionMatches.length);
                        } else if (event.key === "ArrowUp") {
                          event.preventDefault();
                          setMentionIndex(i => (i - 1 + mentionMatches.length) % mentionMatches.length);
                        } else if (event.key === "Enter" || event.key === "Tab") {
                          event.preventDefault();
                          pickMention(mentionMatches[Math.min(mentionIndex, mentionMatches.length - 1)].name);
                        } else if (event.key === "Escape") {
                          event.preventDefault();
                          setMentionQuery(null);
                        }
                      }}
                      placeholder="例如：扫黑除恶题材，主角是退休刑警；打 @ 可以直接提角色。"
                      aria-autocomplete="list"
                      aria-expanded={mentionQuery !== null && mentionMatches.length > 0}
                      aria-controls="dg-mention-list"
                    />
                    {mentionQuery !== null && mentionMatches.length > 0 && (
                      <ul className="dg-mention" id="dg-mention-list" role="listbox" aria-label="提及角色">
                        {mentionMatches.map((item, i) => {
                          const active = i === Math.min(mentionIndex, mentionMatches.length - 1);
                          return (
                            <li key={item.id} role="option" aria-selected={active}>
                              <button
                                type="button"
                                className={active ? "dg-mention-item is-active" : "dg-mention-item"}
                                onMouseDown={event => {
                                  event.preventDefault();
                                  pickMention(item.name);
                                }}
                              >
                                <span className="dg-mention-name">{item.name}</span>
                                {item.note && <span className="dg-mention-desc">{item.note.slice(0, 28)}</span>}
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </div>
                  <div className="dg-card-foot">
                    <span>{input.trim().length} 字</span>
                    <span className="dg-spacer" />
                    <span>Ctrl/⌘ + Enter 运行</span>
                  </div>
                </div>

                <div className="dg-card">
                  <label htmlFor="dg-studio-output"><Wand2 size={14} /> 阶段产出 <small>保存后自动记住</small></label>
                  <textarea
                    className={stageLocked ? "dg-output is-locked" : "dg-output"}
                    id="dg-studio-output"
                    value={output}
                    readOnly={stageLocked}
                    aria-readonly={stageLocked}
                    onChange={event => {
                      if (stageLocked) return;
                      setOutput(event.target.value);
                      persistStage(stage.key, event.target.value);
                    }}
                    placeholder={
                      stageLocked
                        ? "这个阶段已锁定，正文只读。解锁后才能改。"
                        : "运行技能后结果会出现在这里；也可以直接粘贴 / 手动编辑。"
                    }
                  />
                  <div className="dg-card-foot">
                    <span>{output.trim().length} 字</span>
                    <span className="dg-spacer" />
                    <CopyButton text={output} disabled={!output}>
                      <ClipboardCopy size={14} /> 复制
                    </CopyButton>
                    <button type="button" onClick={download} disabled={!output}>
                      <Download size={14} /> 导出 .md
                    </button>
                  </div>
                </div>
              </div>

              {error && <p className="dg-error">{error}</p>}

              <div className="dg-actions">
                <button
                  type="button"
                  className="dg-btn-primary"
                  onClick={() => void handleRun()}
                  disabled={busy || !input.trim() || noProvider || stageLocked}
                  title={stageLocked ? "这个阶段已锁定。解锁后再运行，免得覆盖定稿" : undefined}
                >
                  {busy ? <Loader2 size={14} className="spin" /> : <Play size={14} />} 运行技能
                </button>
                <CopyButton text={prompt} disabled={!prompt}>
                  <ClipboardCopy size={14} /> 仅复制提示词
                </CopyButton>
                {onSendToDirector && DIRECTOR_STAGES.has(stage.key) && (
                  <button
                    type="button"
                    onClick={() => onSendToDirector(output)}
                    disabled={!output}
                    title="把这一阶段的产出作为脚本送进导演台，再分段导入为分镜"
                  >
                    <Film size={14} /> 送入导演台
                  </button>
                )}
                {noProvider && <span className="dg-hint">配置一个文本模型后即可运行</span>}
              </div>
                </div>
                {agentOpen && (
                  <AgentPanel
                    embedded
                    projectId={projectId}
                    stageKey={stage.key}
                    stageOutput={output}
                    skillId={skillId}
                    onSkillChange={setSkillId}
                    onOpenSkills={onOpenSkills}
                    onClose={() => setAgentOpen(false)}
                    onStageApplied={(key, text) => {
                      // 服务端已经把正文写进 studio_stage_outputs，但编辑器里还是旧值。
                      // 只刷当前阶段的，否则会把用户在别的阶段没保存的编辑冲掉。
                      if (key !== stage.key) return;
                      setOutput(text);
                      setOutputs(prev => ({ ...prev, [key]: text }));
                    }}
                  />
                )}
              </div>
            </>
          )}
        </section>
      </div>
    </Shell>
  );
}
