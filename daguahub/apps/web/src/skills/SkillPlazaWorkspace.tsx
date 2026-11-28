import { useEffect, useMemo, useRef, useState } from "react";
import { BookOpen, FileUp, RefreshCw, Search, Trash2 } from "lucide-react";
import { WorkspacePage } from "../WorkspacePage";
import { useConfirm } from "../ui/ConfirmDialog";
import "./skillPlaza.css";
import {
  deleteSkillPack,
  fetchSkillBody,
  fetchSkillPacks,
  fetchSkills,
  importSkillPack,
  type PackInfo,
  type SkillsResponse,
} from "../api";

/**
 * 技能广场（对齐 director_master 的 SkillPlaza）：
 * 左侧按阶段列出全部技能，右侧看这套写法到底是什么（提示词正文），
 * 外加技能包管理（导入/删除 .pack）。
 *
 * 以前这些只在创作台阶段头的下拉里露一个名字，用户看不到「这套写法会怎么问模型」，
 * 也不知道自己装没装技能包。这里把只读的那一半摊开。
 */
type Detail = { id: string; label?: string; stage?: string; stageLabel?: string; source: string; prompt: string };

export function SkillPlazaWorkspace({ onClose, backLabel, onOpenExtensions }: { onClose: () => void; backLabel?: string; onOpenExtensions?: () => void }) {
  const confirm = useConfirm();
  const fileRef = useRef<HTMLInputElement>(null);

  const [data, setData] = useState<SkillsResponse | null>(null);
  const [packs, setPacks] = useState<PackInfo[]>([]);
  const [query, setQuery] = useState("");
  const [activeId, setActiveId] = useState("");
  const [detail, setDetail] = useState<Detail | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const load = async (keep?: string) => {
    try {
      const [skills, packList] = await Promise.all([fetchSkills(), fetchSkillPacks()]);
      setData(skills);
      setPacks(packList);
      const first = keep || activeId || skills.stages[0]?.skills[0]?.id || skills.extraSkills[0]?.id || "";
      setActiveId(first);
    } catch (cause) {
      setError((cause as Error).message);
    }
  };

  useEffect(() => {
    void load();
    // 只跑一次；activeId 的后续变化由下面的 effect 负责
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!activeId) { setDetail(null); return; }
    let alive = true;
    setLoadingDetail(true);
    void fetchSkillBody(activeId)
      .then(body => { if (alive) setDetail(body as Detail); })
      .catch(cause => { if (alive) setError((cause as Error).message); })
      .finally(() => { if (alive) setLoadingDetail(false); });
    return () => { alive = false; };
  }, [activeId]);

  const needle = query.trim().toLowerCase();
  const match = (id: string, label: string) =>
    !needle || id.toLowerCase().includes(needle) || label.toLowerCase().includes(needle);

  const groups = useMemo(() => {
    if (!data) return [];
    const builtin = data.stages
      .map(stage => ({ key: stage.key, label: stage.label, items: stage.skills.filter(skill => match(skill.id, skill.label)) }))
      .filter(group => group.items.length > 0);
    const extra = data.extraSkills.filter(skill => match(skill.id, skill.label)).map(skill => ({ ...skill, isDefault: false }));
    if (extra.length) builtin.push({ key: "__pack", label: "包技能（未挂阶段）", items: extra });
    return builtin;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, needle]);

  const importPack = async (file: File) => {
    setBusy(true); setError(""); setMessage("");
    try {
      const base64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(file);
      });
      const result = await importSkillPack(file.name.replace(/\.pack$/i, ""), base64);
      setPacks(result.packs);
      setMessage(`已导入「${result.name}」，含 ${result.count} 个技能`);
      await load(activeId);
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const removePack = async (name: string) => {
    const ok = await confirm({ title: "删除技能包", body: `删除「${name}」后，包里的技能立刻不可用，且无法撤销。`, confirmText: "删除", danger: true });
    if (!ok) return;
    setBusy(true); setError(""); setMessage("");
    try {
      const result = await deleteSkillPack(name);
      setPacks(result.packs);
      setMessage(`已删除「${name}」`);
      const stillThere = data
        ? [...data.stages.flatMap(stage => stage.skills.map(skill => skill.id)), ...data.extraSkills.map(skill => skill.id)].includes(activeId)
        : true;
      await load(stillThere ? activeId : "");
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <WorkspacePage
      title="技能广场"
      subtitle="每个阶段有几种写法，服务端按技能换这一整套系统提示词。这里看得到原文，也能管理加密技能包。"
      onClose={onClose}
      backLabel={backLabel}
    >
      {/* 阶段63：技能与扩展合并入口。技能广场是默认页，提供商管理一键互切，
          免得一个「技能广场」在两个面板里各有一套实现。 */}
      {onOpenExtensions && (
        <div className="dg-panel-switch">
          <span aria-hidden="true">技能与扩展 · 当前在技能广场</span>
          <button type="button" onClick={onOpenExtensions}>模型提供商 ↗</button>
        </div>
      )}
      <div className="skill-plaza">
        <aside className="skill-plaza-side" aria-label="技能分组">
          <label className="skill-plaza-search">
            <Search size={14} aria-hidden="true" />
            <input
              type="search"
              value={query}
              onChange={event => setQuery(event.target.value)}
              placeholder="搜索技能名或 id"
              aria-label="搜索技能"
            />
          </label>

          {!data && <p className="skill-plaza-hint">正在载入技能…</p>}
          {data && groups.length === 0 && <p className="skill-plaza-hint">没有匹配「{query}」的技能。</p>}

          <div className="skill-plaza-groups">
            {groups.map(group => (
              <div className="skill-plaza-group" key={group.key}>
                <span className="skill-plaza-group-title">{group.label}</span>
                {group.items.map(skill => (
                  <button
                    key={skill.id}
                    type="button"
                    className={`skill-plaza-item${activeId === skill.id ? " is-active" : ""}`}
                    aria-current={activeId === skill.id ? "true" : undefined}
                    title={skill.id}
                    onClick={() => setActiveId(skill.id)}
                  >
                    <span className="skill-plaza-item-name">{skill.label}</span>
                    <span className="skill-plaza-badges">
                      {"isDefault" in skill && skill.isDefault && <em className="skill-plaza-badge is-default">默认</em>}
                      {skill.source === "pack" && <em className="skill-plaza-badge is-pack">包</em>}
                    </span>
                  </button>
                ))}
              </div>
            ))}
          </div>
        </aside>

        <div className="skill-plaza-main">
          <section className="skill-plaza-card" aria-label="技能详情">
            {!detail && !loadingDetail && <p className="skill-plaza-hint">从左侧选一个技能。</p>}
            {detail && (
              <>
                <header className="skill-plaza-detail-head">
                  <div>
                    <h2>{detail.label || detail.id}</h2>
                    <p>
                      <code>{detail.id}</code>
                      {detail.stageLabel ? <> · {detail.stageLabel}</> : detail.stage ? <> · {detail.stage}</> : null}
                      <span className={`skill-plaza-badge${detail.source === "pack" ? " is-pack" : ""}`}>{detail.source === "pack" ? "加密包" : "内置"}</span>
                    </p>
                  </div>
                  <span className="skill-plaza-len">{loadingDetail ? "载入中…" : `${detail.prompt.length} 字`}</span>
                </header>
                <pre className="skill-plaza-prompt" tabIndex={0} role="region" aria-label="技能提示词正文">{detail.prompt}</pre>
              </>
            )}
          </section>

          <section className="skill-plaza-card" aria-label="技能包管理">
            <header className="skill-plaza-detail-head">
              <div>
                <h2>技能包</h2>
                <p>加密的 .pack 会把技能一起带进来；导入需要服务端配好 DAGUA_SKILL_KEY。</p>
              </div>
              <div className="skill-plaza-pack-actions">
                <input
                  ref={fileRef}
                  type="file"
                  accept=".pack"
                  hidden
                  onChange={event => { const file = event.target.files?.[0]; if (file) void importPack(file); }}
                />
                <button type="button" onClick={() => fileRef.current?.click()} disabled={busy}>
                  <FileUp size={14} /> 导入 .pack
                </button>
                <button type="button" onClick={() => void load(activeId)} disabled={busy} title="重新读取技能与技能包">
                  <RefreshCw size={14} /> 刷新
                </button>
              </div>
            </header>

            {packs.length === 0 ? (
              <p className="skill-plaza-hint">还没有安装技能包，全部技能都来自内置提示词。</p>
            ) : (
              <ul className="skill-plaza-packs">
                {packs.map(pack => (
                  <li key={pack.name}>
                    <BookOpen size={14} aria-hidden="true" />
                    <span className="skill-plaza-pack-name">{pack.name}</span>
                    <span className="skill-plaza-pack-count">{pack.error ? `读取失败：${pack.error}` : `${pack.count} 个技能`}</span>
                    <button type="button" className="skill-plaza-pack-del" aria-label={`删除 ${pack.name}`} onClick={() => void removePack(pack.name)} disabled={busy}>
                      <Trash2 size={14} />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {message && <p className="skill-plaza-ok" role="status">{message}</p>}
          {error && <p className="skill-plaza-error" role="alert">{error}</p>}
        </div>
      </div>
    </WorkspacePage>
  );
}
