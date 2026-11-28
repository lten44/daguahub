/**
 * 旧视图（阶段77 词汇表 · 影子工作区）：导演台视图，是本轮唯一真正对应 drama 概念的影子面。
 * 用户的界面名仍叫「导演台」，但代码里的新逻辑走 drama/ 目录（registerDirector 一族）；
 * 词表里的「短剧（drama）」= 服务端的 director 域，不是这个组件。
 */
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Clapperboard, ArrowLeft, Play, Pause, Square, Plus, Loader2, ImageOff, Bot } from "lucide-react";
import { h3ProfileChoices, directorImagePlan, directorImageModels, directorReferenceWorkflows, directorStylePresets, inspectDirectorShot, directorRulesForShot, directorGuidanceSource, type AudioCue, type CastMember, type DirectorConfig, type DirectorRun, type DirectorMediaJob, type ReferenceTarget } from "@daguahub/core";
import { analyzeStoryboardVideo, analyzeStoryboardVision, fetchReferenceStoryboard, fetchStoryboardProject, createStoryboardProject, saveStoryboardProject, uploadAsset, importStoryboardFrame, type Storyboard, type StoryboardShot } from "./api";
import { prepareFrameLinkage } from "./directorFrameLinkage";
import { DirectorAssetChoice } from "./DirectorAssetChoice";
import { FilmDelivery } from "./FilmDelivery";
import { TaskQueue } from "./TaskQueue";
import { DirectorProjectManager } from "./DirectorProjectManager";
import { useStoryboardProject } from "./useStoryboardProject";
import { ErrorText } from "./ui/ErrorText";
import { Select } from "./ui/Select";

/** Radix Select 不接受空串选项值：各下拉的「不指定 / 暂无」用哨兵表示，回写时空串或 undefined 还原。 */
const NONE_SCENE = "__none_scene__";
const NONE_VOICE = "__none_voice__";
const NONE_SPEAKER = "__none_speaker__";
const NONE_PROJECT = "__none_project__";
const NONE_CHECKPOINT = "__none_checkpoint__";
const NONE_PROFILE = "__none_profile__";
const NONE_RUN = "__none_run__";
import { defaultDirector, directorApi } from "./directorApi";
import { AgentPanel } from "./studio/AgentPanel";
import { patchDirectorDesign, attachReferences, currentAudioCues, imagesOutdated, missingReferences, needsReferencePlan, imageRunForShot, usableReferenceRuns, filmShotOutdated, filmAffectedDownstream, directorRunRecovery } from "./directorGuide";
import "./director.css";
import "./directorFlow.css";

const states = { running: "制作中", paused: "已暂停", blocked: "需处理", canceling: "正在确认取消", canceled: "已取消", ready: "镜头已完成" };
const kinds = { dialogue: "角色对白", sfx: "动作音效", ambience: "环境声", music: "配乐" };
const tabs = ["项目与角色", "分镜制作", "视频与成片"] as const;
const Field = ({ title, children }: { title: string; children: ReactNode }) => <label className="director-field"><span>{title}</span>{children}</label>;

/** 导演台里的图全是用户素材或生成结果 —— 文件被删、输出被清都会坏。
 *  九处各写一遍 broken 逻辑太长，收成一个组件；占位沿用固定的浅灰，
 *  因为导演台底色恒深。 */
function Thumb({ url, alt, iconSize = 14, style, width, height }: {
  url: string;
  alt: string;
  iconSize?: number;
  style?: CSSProperties;
  width?: number;
  height?: number;
}) {
  const [broken, setBroken] = useState(false);
  if (broken) {
    // 占位要把原图的框撑住。没给尺寸的（分镜绑定那排）交给 CSS 给最小尺寸。
    const box: CSSProperties = {
      width: width ? `${width}px` : undefined,
      height: height ? `${height}px` : undefined,
      ...style,
    };
    return (
      <span className="director-thumb-broken" style={box} title="图片不可用">
        <ImageOff size={iconSize} />
      </span>
    );
  }
  return <img src={url} alt={alt} width={width} height={height} style={style} onError={() => setBroken(true)} />;
}

export function DirectorWorkspace({ onClose, onImport, onCreateCanvas, saveGuard, initialScript, onOpenSkills, embedded = false }: { onClose: () => void;
  onImport: (shots: StoryboardShot[], board: Storyboard) => void;
  onCreateCanvas: (shots: StoryboardShot[], board: Storyboard) => Promise<void>;
  saveGuard: { current: (() => Promise<boolean>) | null };
  initialScript?: string;
  onOpenSkills?: () => void;
  // 阶段 S37：制作台把各环节并进同一页的分段里，内嵌时不再各带一层整页标题与返回按钮。
  embedded?: boolean;
}) {
  const project = useStoryboardProject();
  const { storyboard, setStoryboard, projectId, loading, error, setError, saveDraft } = project;
  const [tab, setTab] = useState<typeof tabs[number]>("分镜制作");
  const [managerOpen, setManagerOpen] = useState(false);
  const [script, setScript] = useState(initialScript ?? ""); const [scriptOpen, setScriptOpen] = useState(Boolean(initialScript));
  const [active, setActive] = useState(0); const [selected, setSelected] = useState<number[]>([]);
  // Agent 侧栏默认收起 —— 导演台本来就两列（编辑器 + 成片），再挤一列
  // 会把两列都压窄，用户没主动要就不占地方。
  const [agentOpen, setAgentOpen] = useState(false);
  const [runs, setRuns] = useState<DirectorRun[]>([]); const [runId, setRunId] = useState("");
  const [media, setMedia] = useState<DirectorMediaJob[]>([]);
  const [voices, setVoices] = useState<{ id: string; name: string; language: string; gender: string }[]>([]);
  const [indexTts, setIndexTts] = useState<{ available: boolean; port: number; python: string; dir: string } | null>(null);
  const [h3Models, setH3Models] = useState<{ name: string; sizeGB: number; fit: string; family: string }[]>([]);
  const [syncPreview, setSyncPreview] = useState<{ source: string; board: Storyboard } | null>(null);
  const [busy, setBusy] = useState(false); const pending = useRef(false);
  const [autoNote, setAutoNote] = useState("");
  const [backendReady, setBackendReady] = useState<boolean | null>(null);
  const dialog = useRef<HTMLDivElement>(null); const closeRef = useRef<() => void>(() => {});
  const queueNavigation = useRef<{ projectId: string; runId?: string; purpose?: "references" | "images" | "film" } | null>(null);
  const config = storyboard?.director ?? defaultDirector;
  const shot = storyboard?.shots[active];
  const projectRuns = runs.filter(item => item.projectId === projectId);
  const purpose = tab === "项目与角色" ? "references" : tab === "分镜制作" ? "images" : "film";
  const phaseRuns = projectRuns.filter(item => (item.purpose ?? "film") === purpose);
  const run = phaseRuns.find(item => item.id === runId) ?? phaseRuns[0];
  const recovery = run ? directorRunRecovery(run) : undefined;
  const referenceRun = projectRuns.find(item => item.purpose === "references");
  const imageRun = projectRuns.find(item => item.purpose === "images");
  const filmRun = projectRuns.find(item => !item.purpose || item.purpose === "film");
  const missing = missingReferences(config, storyboard?.shots.filter(item => selected.includes(item.index)));
  const needsPlan = !!storyboard && needsReferencePlan(storyboard, config);
  const outdatedImages = !!storyboard && selected.some(index => imagesOutdated(storyboard, config, imageRunForShot(projectRuns, index), [index]));
  const picturesApproved = selected.length > 0 && selected.every(index => { const take = imageRunForShot(projectRuns, index); return take?.status === "ready" && take.reviewed.includes(index); });
  const availableReferences = usableReferenceRuns(config, projectRuns);
  const missingReferenceChoices = usableReferenceRuns(config, projectRuns, true);
  const unfinished = projectRuns.find(item => ["running", "paused", "blocked", "canceling"].includes(item.status));
  const audio = media.find(item => item.runId === run?.id && item.kind === "audio" && item.status === "ready");
  const film = media.find(item => item.runId === run?.id && item.kind === "export" && item.status === "ready");
  const enhancement = media.find(item => item.kind === "enhance" && item.enhancement?.sourceId === film?.id);
  const mediaBusy = media.some(item => item.status === "running");
  const promptChecks = (storyboard?.shots ?? []).filter(item => selected.includes(item.index)).flatMap(item =>
    inspectDirectorShot(item).map(issue => ({ ...issue, shot: item.index })))
    .sort((a, b) => Number(b.level === "error") - Number(a.level === "error"));
  const promptBlocked = promptChecks.some(issue => issue.level === "error");
  const imageErrors = (storyboard?.shots ?? []).filter(item => selected.includes(item.index)).map(item => directorImagePlan(config, item).error).filter(Boolean);
  const incomplete = storyboard?.shots.filter(item => selected.includes(item.index)).some(item => item.duration < 1 || item.duration > 15 ||
    !(item.promptImage || item.action)?.trim() || !(item.promptVideo || item.action)?.trim() || !item.promptImage?.trim() && item.action?.startsWith("自动切镜结果"));

  const task = async (work: () => Promise<void>) => {
    if (pending.current) return;
    pending.current = true; setBusy(true); setError("");
    try { await work(); } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { pending.current = false; setBusy(false); }
  };
  closeRef.current = () => { void task(async () => { if (await saveDraft()) onClose(); }); };
  saveGuard.current = async () => !pending.current && await saveDraft();
  useEffect(() => () => { saveGuard.current = null; }, [saveGuard]);
  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    dialog.current?.focus();
    const keyboard = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !dialog.current?.querySelector(".task-queue-popover,.director-project-manager")) { event.preventDefault(); closeRef.current(); }
    };
    window.addEventListener("keydown", keyboard, true);
    return () => { window.removeEventListener("keydown", keyboard, true); previous?.focus(); };
  }, []);
  useEffect(() => { setActive(0); setSelected(storyboard?.shots.map(item => item.index) ?? []); setRuns([]); setMedia([]); setSyncPreview(null);
    const target = queueNavigation.current;
    if (target?.projectId === projectId) { setRunId(target.runId ?? ""); setTab(target.purpose === "references" ? "项目与角色" : target.purpose === "images" ? "分镜制作" : "视频与成片"); queueNavigation.current = null; }
    else setRunId("");
  }, [projectId]);
  useEffect(() => { void directorApi.voices().then(data => { setVoices(data.voices); setIndexTts(data.indexTts ?? null); }).catch(reason => setError(String(reason))); }, []);
  useEffect(() => { void directorApi.h3Models().then(data => setH3Models(data.models)).catch(() => undefined); }, []);
  useEffect(() => { let canceled = false;
    void directorApi.readiness().then(ready => { if (!canceled) setBackendReady(ready); }).catch(reason => { if (!canceled) { setBackendReady(false); setError(`后台版本读取失败，请重试打开导演台：${String(reason)}`); } });
    return () => { canceled = true; };
  }, []);
  useEffect(() => {
    let canceled = false; let timer: number;
    if (!projectId) { setRuns([]); return; }
    const poll = async () => {
      try {
        const response = await directorApi.runs(projectId);
        if (canceled) return; setRuns(response.runs);
        const current = response.runs.find(item => item.id === runId && (item.purpose ?? "film") === purpose) ?? response.runs.find(item => (item.purpose ?? "film") === purpose);
        const next = current ? await directorApi.media(current.id) : { jobs: [] };
        if (!canceled) setMedia(next.jobs);
      } catch (reason) { if (!canceled) { setRuns([]); setMedia([]); setError(`制作状态读取失败，未确认完成：${String(reason)}`); } }
      finally { if (!canceled) timer = window.setTimeout(() => { void poll(); }, 1500); }
    };
    void poll(); return () => { canceled = true; window.clearTimeout(timer); };
  }, [projectId, runId, purpose]);
  const patch = (change: Partial<DirectorConfig>) => setStoryboard(current => current ? patchDirectorDesign(current, current.director ?? defaultDirector, change) : current);
  const patchShot = (change: Partial<StoryboardShot>) => setStoryboard(current => current ? { ...current, shots: current.shots.map((item, i) => i === active ? { ...item, ...change } : item) } : current);
  const updateCast = (id: string, change: Partial<CastMember>) => patch({ cast: config.cast.map(item => item.id === id ? { ...item, ...change } : item) });
  const patchShotAt = (index: number, change: Partial<StoryboardShot>) => setStoryboard(current => current ? { ...current, shots: current.shots.map(item => item.index === index ? { ...item, ...change } : item) } : current);
  // 导演台的项目是整份 storyboard draft（改完点「保存」才落库），服务端没有
  // 单镜的行可写 —— Agent 因此走 host 模式：文本填进编辑器，保存由用户决定。
  const agentShotContext = shot
    ? { shotId: String(shot.index), shotIndex: shot.index, currentPrompt: shot.promptVideo }
    : undefined;
  const useReferences = (choices: DirectorRun[], goNext = false) => task(async () => {
    if (!storyboard) return;
    let next = storyboard;
    for (const choice of choices) next = attachReferences(next, next.director ?? config, choice);
    if (await project.replaceDraft(next) && goNext) setTab("分镜制作");
  });
  const referenceChoice = (target: ReferenceTarget) => { const candidate = availableReferences.find(item => item.steps.some(step => step.reference?.kind === target.kind && step.reference.id === target.id));
    return candidate ? { ...candidate, steps: candidate.steps.filter(step => step.reference?.kind === target.kind && step.reference.id === target.id) } : undefined; };
  const syncShots = (indices: number[]) => task(async () => {
    if (!storyboard) return;
    const source = JSON.stringify(storyboard);
    const board = await directorApi.syncShots(storyboard, indices);
    setSyncPreview({ source, board });
  });
  const linkFrames = (indices: number[]) => task(async () => {
    if (!storyboard) return;
    const requested = storyboard;
    const linked = await prepareFrameLinkage(requested, indices, {
      analyze: analyzeStoryboardVision, sync: directorApi.syncShots, importFrame: importStoryboardFrame,
    });
    setSyncPreview({ source: JSON.stringify(requested), board: linked }); setTab("分镜制作");
  });
  const referenceModelControl = <Field title="角色 / 场景参考图模型"><Select ariaLabel="角色 / 场景参考图模型" value={config.imageWorkflow} disabled={busy || loading || !!unfinished} options={directorReferenceWorkflows.map(item => ({ value: item.id, label: item.name }))} onValueChange={value => { const choice = directorReferenceWorkflows.find(item => item.id === value); if (choice) patch({ imageWorkflow: choice.id }); }} /></Field>;
  const updateCue = (id: string, change: Partial<AudioCue>) => patch({ cues: config.cues.map(item => item.id === id ? { ...item, ...change } : item) });
  const upload = (accept: string, done: (url: string) => void, label = "上传素材") => <label className="director-upload">{label}<input type="file" accept={accept} aria-label={label} disabled={busy || loading}
    onChange={event => { const file = event.target.files?.[0]; event.target.value = ""; if (file) void task(async () => { const asset = await uploadAsset(file);
      if (accept.startsWith("image") && asset.kind !== "image" || accept.startsWith("audio") && asset.kind !== "audio") throw new Error("素材类型不符合要求。"); done(asset.url); }); }} /></label>;
  const importScript = (mode: "local" | "json" | "ai") => task(async () => {
    if (await project.createFrom(() => directorApi.script(script, mode, "脚本分镜"))) { setScriptOpen(false); setTab("分镜制作"); }
  });
  const importNovel = () => task(async () => {
    if (await project.createFrom(() => directorApi.novel(script, "短剧分镜", config.style))) { setScriptOpen(false); setTab("分镜制作"); }
  });
  /** 一键出片：一次点击按阶段自动跑通 分镜→参考图→分镜画面→视频→配音→成片；每阶段仍可人工介入。 */
  const autoFilm = () => task(async () => {
    if (!backendReady) throw new Error("请先重启工作台，再开始一键出片。");
    setAutoNote("");
    let pid = projectId;
    let saved: Awaited<ReturnType<typeof fetchStoryboardProject>>;
    if (!storyboard?.shots.length) {
      const text = script.trim();
      if (!text) throw new Error("先在“导入脚本 / JSON”里粘贴小说或脚本。");
      const draft = await directorApi.novel(text, "短剧分镜", config.style);
      const created = await createStoryboardProject(draft);
      await project.openProject(created.id);
      pid = created.id; saved = created;
    } else if (!pid) {
      const created = await createStoryboardProject(storyboard);
      await project.openProject(created.id);
      pid = created.id; saved = created;
    } else {
      if (!(await saveDraft())) throw new Error("项目保存失败，请先检查保存状态。");
      saved = await fetchStoryboardProject(pid);
    }
    const sleep = (ms: number) => new Promise(resolve => window.setTimeout(resolve, ms));
    const waitRun = async (id: string, label: string) => {
      for (let i = 0; i < 2400; i++) {
        await sleep(2000);
        const response = await directorApi.runs(pid!);
        setRuns(response.runs);
        const current = response.runs.find(item => item.id === id);
        if (!current) throw new Error(`${label}任务不存在。`);
        if (current.status === "ready") return current;
        if (current.status === "blocked" || current.status === "canceled") throw new Error(`${label}未完成：${current.error || current.status}`);
      }
      throw new Error(`${label}等待超时。`);
    };
    const waitMedia = async (runId: string, kind: "audio" | "export", label: string) => {
      for (let i = 0; i < 900; i++) {
        await sleep(2000);
        const response = await directorApi.media(runId);
        setMedia(response.jobs);
        const job = response.jobs.find(item => item.kind === kind);
        if (job?.status === "ready") return job;
        if (job?.status === "failed") throw new Error(`${label}失败：${job.error || ""}`);
      }
      throw new Error(`${label}等待超时。`);
    };
    let current = saved;
    let board = current.storyboard;
    let design = board.director ?? defaultDirector;
    const all = board.shots.map(item => item.index);
    if (needsReferencePlan(board, design)) {
      const planned = await directorApi.referencePlan(board);
      current = await saveStoryboardProject(pid!, current.version, planned);
      board = current.storyboard; design = board.director ?? defaultDirector;
    }
    if (missingReferences(design, board.shots) > 0) {
      const created = await directorApi.start(pid!, current.version, all, design, "references");
      setRuns(items => [created, ...items]);
      await directorApi.action(created.id, "resume");
      const reference = await waitRun(created.id, "参考图");
      board = attachReferences(board, design, reference);
      current = await saveStoryboardProject(pid!, current.version, board);
      board = current.storyboard; design = board.director ?? defaultDirector;
    }
    const imageCreated = await directorApi.start(pid!, current.version, all, design, "images");
    setRuns(items => [imageCreated, ...items]);
    await directorApi.action(imageCreated.id, "resume");
    const imageReady = await waitRun(imageCreated.id, "分镜图");
    for (const index of all) await directorApi.review(imageReady.id, index, true);
    const filmCreated = await directorApi.start(pid!, current.version, all, design, "film", undefined, { sourceRunIds: [imageReady.id] });
    setRuns(items => [filmCreated, ...items]); setRunId(filmCreated.id); setTab("视频与成片");
    await directorApi.action(filmCreated.id, "resume");
    const filmReady = await waitRun(filmCreated.id, "视频");
    for (const index of all) await directorApi.review(filmReady.id, index, true);
    const female = voices.find(item => /女|female/i.test(item.gender)) ?? voices[0];
    const male = voices.find(item => /男|male/i.test(item.gender)) ?? voices[Math.min(1, voices.length - 1)];
    if (!female) throw new Error("声音列表为空，无法配音。");
    const voiceMap: Record<string, string> = {};
    for (const member of design.cast) {
      const femaleRole = member.id === "narrator" || member.name === "旁白" || /女|母亲|妈妈|姐|妹|阿姨/.test(`${member.name}${member.description}`);
      voiceMap[member.id] = (femaleRole ? female : (male ?? female)).id;
    }
    const audioJob = await directorApi.audio(filmReady.id, currentAudioCues(board, design, all), voiceMap, false);
    setMedia(items => [audioJob, ...items]);
    const audioReady = await waitMedia(filmReady.id, "audio", "配音");
    if (audioReady.tracks?.length && !audioReady.reviewed) await directorApi.reviewAudio(audioReady.id, true);
    const exportJob = await directorApi.export(filmReady.id, audioReady.id);
    setMedia(items => [exportJob, ...items]);
    const final = await waitMedia(filmReady.id, "export", "成片合成");
    setAutoNote(final.output?.url ? `一键出片完成：${final.output.url}` : "一键出片完成，但未返回成片地址。");
  });
  const start = (stage: "references" | "images" | "film", indices = selected, referenceTargets?: ReferenceTarget[]) => task(async () => {
    if (!backendReady) throw new Error("更新已准备，请先重启工作台，再开始新制作。当前项目和素材已保留。");
    if (!projectId || !indices.length || !(await saveDraft())) return;
    let saved = await fetchStoryboardProject(projectId);
    if (stage === "references" && !referenceTargets && needsReferencePlan(saved.storyboard, saved.storyboard.director ?? defaultDirector)) {
      const planned = await directorApi.referencePlan(saved.storyboard);
      if (!(await project.replaceDraft(planned))) return;
      saved = await fetchStoryboardProject(projectId);
    }
    if (stage === "images" && (needsReferencePlan(saved.storyboard, saved.storyboard.director ?? defaultDirector) || missingReferences(saved.storyboard.director ?? defaultDirector, saved.storyboard.shots.filter(item => indices.includes(item.index))))) throw new Error("先到项目与角色整理角色与场景，并使用生成或上传的参考图。");
    if (stage === "film" && !imageRun) throw new Error("先生成并确认分镜画面，再生成视频。");
    const sourceRunIds = stage === "film" ? [...new Set(indices.map(index => imageRunForShot(projectRuns, index)?.id).filter((id): id is string => !!id))] : undefined;
    const created = await directorApi.start(projectId, saved.version, indices, saved.storyboard.director ?? config, stage, undefined, { referenceTargets, sourceRunIds });
    setRuns(items => [created, ...items]); setRunId(created.id); setTab(stage === "references" ? "项目与角色" : stage === "images" ? "分镜制作" : "视频与成片");
    const started = await directorApi.action(created.id, "resume"); setRuns(items => items.map(item => item.id === started.id ? started : item));
  });
  const action = (kind: "resume" | "pause" | "cancel" | "retry") => task(async () => {
    if (!run) return; const updated = await directorApi.action(run.id, kind); setRuns(items => items.map(item => item.id === updated.id ? updated : item));
  });
  const review = (index: number, approved: boolean) => task(async () => {
    const target = purpose === "images" ? imageRunForShot(projectRuns, index) : run;
    if (!target) return; const updated = await directorApi.review(target.id, index, approved); setRuns(items => items.map(item => item.id === updated.id ? updated : item));
  });
  const addCue = (kind: AudioCue["kind"]) => patch({ cues: [...config.cues, { id: crypto.randomUUID(), kind,
    shot: shot?.index ?? storyboard?.shots[0]?.index ?? 1, offset: 0, gain: kind === "music" ? .14 : kind === "ambience" ? .25 : .9,
    speaker: kind === "dialogue" ? config.cast[0]?.id : undefined, text: kind === "dialogue" ? "" : undefined }] });
  const nextTab = !storyboard ? "分镜制作" : unfinished ? unfinished.purpose === "references" ? "项目与角色" : unfinished.purpose === "images" ? "分镜制作" : "视频与成片" : incomplete ? "分镜制作" : needsPlan || missing ? "项目与角色" : outdatedImages || !picturesApproved ? "分镜制作" : "视频与成片";
  const nextHint = backendReady === false ? "更新已准备。先重启工作台应用后台更新，再开始新制作；现有项目和图片均已保存。" : !storyboard ? "先导入脚本，或上传参考视频开始拉片。" : unfinished ? "本项目有未结束的任务，先查看进度、继续或处理提示；不会重复生成。" : incomplete ? "脚本还有缺项：先补充镜头内容，或将不足 1 秒的镜头延长；只完成切镜的视频需要先 AI 拉片。" : needsPlan ? "脚本已有了。下一步整理出场角色与场景，再一键生成参考图。" : missing ? missingReferenceChoices.length > 0 ? "参考图已生成。请核对造型，点“补齐缺少的参考图”后继续；不合适可调整设定再生成。" : `还有 ${missing} 个角色/场景缺少参考图，先生成或上传它们。` : !imageRun ? "参考图已准备好，下一步按镜头脚本生成分镜画面。" : outdatedImages ? "脚本、角色或参考图已修改。旧分镜保留作对照，请重新生成当前版本的分镜画面。" : !picturesApproved ? "请逐镜对照脚本、角色造型和参考图，确认后再生成视频。" : !filmRun ? "分镜画面已确认。进入视频与成片，先选保留原声或独立配音，再生成视频。" : "视频、声音和成片都在最后一步。先检查视频，再试听声音，最后导出。";
  const runControls = run && <div className="director-row director-run-controls"><strong role="status">{run.status === "ready" ? purpose === "images" && outdatedImages ? "历史分镜已完成；当前设定需重新生成" : "本步骤已完成" : states[run.status]} · {run.steps.filter(item => item.status === "succeeded").length}/{run.steps.length}</strong>
    <button title="先核对原任务编号，从未完成的步骤继续；保留已完成镜头" disabled={busy || !["paused", "blocked"].includes(run.status)} onClick={() => void action("resume")}>{recovery?.resumeLabel}</button>
    <button title={recovery?.canRetry ? "先核对原任务，只有确认失败或取消才重新生成这一项" : "尚未确认失败的生成任务，请先使用恢复任务"} disabled={busy || !recovery?.canRetry} onClick={() => void action("retry")}>重试失败项</button>
    <button disabled={busy || run.status !== "running"} onClick={() => void action("pause")}>暂停后续</button>
    <button disabled={busy || ["ready", "canceled"].includes(run.status)} onClick={() => void action("cancel")}>取消本次</button>
    {recovery?.error && <ErrorText message={recovery.error} className="director-error" as="p" urgent />}</div>;

  const shotEditor = <fieldset disabled={busy || loading || !storyboard}>
          <h2>镜 {shot?.index} · 脚本与原片</h2>
          {!!storyboard?.shots.some(item => item.duration < 1) && <div className="director-callout"><p>有镜头不足 1 秒，视频制作至少需要 1 秒。原片时间码会保留。</p><button onClick={() => setStoryboard(current => current ? { ...current, shots: current.shots.map(item => ({ ...item, duration: Math.max(1, item.duration) })) } : current)}>将短镜头制作时长延长到 1 秒</button></div>}
          {shot && <>{shot.frameUrl && <figure className="director-source"><Thumb url={shot.frameUrl} alt={`镜 ${shot.index} 参考视频画面`} iconSize={20} /><figcaption>参考视频画面 · {shot.start.toFixed(2)}–{shot.end.toFixed(2)}s</figcaption></figure>}<Field title="这一镜拍什么"><textarea value={shot.summary ?? shot.action ?? ""} onChange={event => patchShot({ summary: event.target.value, action: event.target.value, promptNeedsSync: true })} /></Field>
            <Field title="这一镜说什么（角色名：台词；不显示字幕）"><textarea value={shot.dialogue ?? ""} onChange={event => patchShot({ dialogue: event.target.value })} placeholder="没有对白可以留空" /></Field>

            <details className="director-advanced"><summary>高级：时长、运镜与生成提示</summary><div className="director-row"><Field title={`镜 ${shot.index} · 时长（1–15 秒）`}><input type="number" min={1} max={15} step={.1} value={shot.duration} onChange={event => patchShot({ duration: Number(event.target.value) })} /></Field>
            <Field title="同场景连续组（相同标记才引用前镜）"><input value={shot.continuity ?? ""} onChange={event => patchShot({ continuity: event.target.value })} /></Field></div>
            <p className="director-note">脚本修改后需同步图片与视频提示；角色与场景分配保持，不会自动清空。</p>
            <div className="director-row"><Field title="景别"><input value={shot.shotSize ?? ""} onChange={event => patchShot({ shotSize: event.target.value })} /></Field>
              <Field title="机位与运镜"><input value={shot.camera ?? ""} onChange={event => patchShot({ camera: event.target.value })} /></Field></div>
            <Field title="空间锚点与当前状态"><textarea value={shot.staging ?? ""} onChange={event => patchShot({ staging: event.target.value })} /></Field><Field title="分镜图片提示"><textarea value={shot.promptImage ?? ""} onChange={event => patchShot({ promptImage: event.target.value })} /></Field>
            <Field title="视频运动提示"><textarea value={shot.promptVideo ?? ""} onChange={event => patchShot({ promptVideo: event.target.value })} /></Field>
            </details>
            <div className="director-checks">出场角色：{config.cast.map(member => <label key={member.id}><input type="checkbox" checked={shot.characters?.includes(member.id) ?? false} onChange={event => patchShot({ promptNeedsSync: true, characters: event.target.checked ? [...(shot.characters ?? []), member.id] : shot.characters?.filter(id => id !== member.id) })} />{member.name}</label>)}</div>
            <Field title="所在场景"><Select ariaLabel="所在场景" value={shot.sceneId || NONE_SCENE} options={[{ value: NONE_SCENE, label: "先在项目与角色准备场景" }, ...(config.scenes ?? []).map(scene => ({ value: scene.id, label: scene.name }))]} onValueChange={value => { const sceneId = value === NONE_SCENE ? "" : value; patchShot({ sceneId, continuity: sceneId, promptNeedsSync: true }); }} /></Field>
          </>}
        </fieldset>;
  const soundSettings = <fieldset disabled={busy || loading || !storyboard}>
          <h2>独立配音与配乐</h2><p className="director-note">默认读取镜头脚本中的台词，按镜头顺序安排，不需要手填时间。选好说话角色的音色即可；录音替换和精确调整在高级设置。</p>
          <p className="director-note">声音库已接入 {voices.filter(voice => voice.id.startsWith("catalog:")).length} 条参考音色；IndexTTS2 {indexTts?.available ? "引擎运行中" : "首次合成时自动加载模型"}。选中参考音色后点“按当前台词生成 / 更新配音”即可一键复用。</p>
          {config.cast.map(member => <Field key={member.id} title={`${member.name}的声音`}><Select ariaLabel={`${member.name}的声音`} value={member.voice || NONE_VOICE} options={[{ value: NONE_VOICE, label: "无台词可留空；有台词请选择音色" }]} groups={[{ label: "系统音色", options: voices.filter(voice => !voice.id.startsWith("catalog:")).map(voice => ({ value: voice.id, label: `${voice.name} · ${voice.language}` })) }, { label: "素材中心参考音色（IndexTTS2 一键复用）", options: voices.filter(voice => voice.id.startsWith("catalog:")).map(voice => ({ value: voice.id, label: voice.name })) }]} onValueChange={value => updateCast(member.id, { voice: value === NONE_VOICE ? "" : value })} /></Field>)}
          <Field title="背景音乐（可选，留空不生成）"><textarea value={config.musicPrompt} onChange={event => patch({ musicPrompt: event.target.value })} placeholder="例如：温暖的纯钢琴伴奏，轻快，留出对白空间，无人声" /></Field>
          <p className="director-note">配乐会在开始制作视频时调用工作台音乐功能。已完成视频后再改配乐描述，需要新建制作版本；仅更新配音不会重新生成音乐。</p>
          <div className="director-dialogue-list">{storyboard?.shots.filter(item => item.dialogue?.trim()).map(item => <p key={item.index}><strong>镜 {item.index}</strong> {item.dialogue}</p>)}{!storyboard?.shots.some(item => item.dialogue?.trim()) && <p>脚本目前没有台词，保留纯画面和配乐也可以。</p>}</div>

          <details className="director-advanced"><summary>高级声音：动作音效、环境声、录音与精确时间</summary><p className="director-note">音效与角色对白分开。位置从所属镜头起点计。更改声音后重新准备即可，无需重跑画面。</p>
          <div className="director-row">{Object.entries(kinds).map(([key, name]) => <button key={key} onClick={() => addCue(key === "sfx" ? "sfx" : key === "ambience" ? "ambience" : key === "music" ? "music" : "dialogue")}><Plus size={14} />{name}</button>)}</div>
          {config.cues.map(cue => <section className="director-card" key={cue.id}><div className="director-row"><strong>{kinds[cue.kind]}</strong>
            <label>镜 <Select ariaLabel={`${kinds[cue.kind]}所属镜头`} value={String(cue.shot)} options={(storyboard?.shots ?? []).map(item => ({ value: String(item.index), label: String(item.index) }))} onValueChange={value => updateCue(cue.id, { shot: Number(value) })} /></label>
            <button className="director-remove" aria-label={`删除${kinds[cue.kind]}`} onClick={() => patch({ cues: config.cues.filter(item => item.id !== cue.id) })}>移除</button></div>
            <div className="director-row"><Field title="偏移（秒）"><input type="number" step={.05} min={0} value={cue.offset} onChange={event => updateCue(cue.id, { offset: Number(event.target.value) })} /></Field>
              <Field title="时长（空白用素材实际长度）"><input type="number" step={.1} min={.01} value={cue.duration ?? ""} onChange={event => updateCue(cue.id, { duration: event.target.value ? Number(event.target.value) : undefined })} /></Field>
              <Field title="音量（0–2）"><input type="number" min={0} max={2} step={.05} value={cue.gain} onChange={event => updateCue(cue.id, { gain: Number(event.target.value) })} /></Field></div>
            {cue.kind === "dialogue" && <><Field title="说话人"><Select ariaLabel="说话人" value={cue.speaker || NONE_SPEAKER} options={[{ value: NONE_SPEAKER, label: "请选择角色" }, ...config.cast.map(member => ({ value: member.id, label: member.name }))]} onValueChange={value => updateCue(cue.id, { speaker: value === NONE_SPEAKER ? "" : value })} /></Field>
              <Field title="台词"><textarea value={cue.text ?? ""} onChange={event => updateCue(cue.id, { text: event.target.value })} /></Field><Field title="语速（-5 到 5，0 为正常）"><input type="number" min={-5} max={5} value={cue.rate ?? 0} onChange={event => updateCue(cue.id, { rate: Number(event.target.value) })} /></Field></>}
            {upload("audio/*", url => updateCue(cue.id, { url }), cue.kind === "dialogue" ? "上传这句配音" : `上传${kinds[cue.kind]}`)}
            <DirectorAssetChoice key={`${projectId}-${cue.id}`} kind="audio" label={kinds[cue.kind]} onChoose={url => updateCue(cue.id, { url })} />
            {cue.kind === "sfx" && <div className="director-row">{(["ding", "tap", "whoosh"] as const).map((preset, i) => <button key={preset} onClick={() => void task(async () => updateCue(cue.id, { url: (await directorApi.sfx(preset)).url }))}>本地合成{["提示铃", "轻敲", "转场气流"][i]}</button>)}</div>}
            {cue.url && <div className="director-row"><audio controls preload="none" src={cue.url} /><button onClick={() => updateCue(cue.id, { url: undefined })}>清除素材</button></div>}
          </section>)}
          <p className="director-note">内置合成音效是简单提示与转场声音。脚步、开门、猫叫等写实音效请上传合适素材；不会拿对白或配乐冒充动作音效。</p>
          </details>
        </fieldset>;
  return <div className="director-backdrop" data-embedded={embedded ? "true" : undefined}><div className="director-shell" ref={dialog} role="region" aria-labelledby="director-title" tabIndex={-1}>
    <header className="director-header"><Clapperboard size={20} /><div className="director-header-title"><h1 id="director-title">导演台</h1><p>项目与角色 → 分镜制作 → 视频与成片</p></div>
      <div className="director-header-tools"><TaskQueue projectId={projectId} disabled={busy || loading} onSelect={item => void task(async () => {
        if (item.projectId && item.projectId !== projectId) { queueNavigation.current = { projectId: item.projectId, runId: item.runId, purpose: item.purpose }; if (!(await project.openProject(item.projectId))) { queueNavigation.current = null; return; } }
        else if (!(await saveDraft())) return;
        setTab(item.purpose === "references" ? "项目与角色" : item.purpose === "images" ? "分镜制作" : "视频与成片");
        if (item.runId) setRunId(item.runId);
      })} />
      <span className="director-save" role="status">{loading ? "正在读取" : !storyboard ? "请导入脚本或参考视频" : project.saveState === "saved" ? "已保存到本机" : project.saveState === "saving" ? "正在保存…" : "保存失败，编辑已保留"}</span>
      <button title="先保存再返回画布；后台任务会继续运行" disabled={busy || loading} onClick={() => closeRef.current()}><ArrowLeft size={16} />返回画布</button></div></header>
    {backendReady !== true && <ErrorText className="director-error" message={backendReady === null ? "正在核对工作台版本…" : "更新已准备，需重启工作台后才能开始新制作。项目、参考图和历史结果已保留，可继续查看与编辑。"} />}
    <div className="director-projectbar">
      <Select ariaLabel="导演台项目" className="is-wide" value={projectId || NONE_PROJECT} disabled={busy || loading} options={[{ value: NONE_PROJECT, label: "选择项目" }, ...project.projects.map(item => ({ value: item.id, label: item.title }))]} onValueChange={value => { if (value === NONE_PROJECT) return; void task(async () => { await project.openProject(value); }); }} />
      <button disabled={busy || loading} onClick={() => void task(async () => { if (await saveDraft()) setManagerOpen(true); })}>项目管理</button>
      <button onClick={() => setScriptOpen(!scriptOpen)} disabled={busy || loading}>导入脚本 / JSON</button>
      <button disabled={busy || loading || backendReady !== true || (!storyboard?.shots.length && !script.trim())} onClick={() => void autoFilm()} title="小说/脚本 → 分镜 → 参考图 → 分镜画面 → 视频 → 配音 → 成片，按阶段自动推进，可随时人工介入">一键出片</button>

      <label className="director-upload">导入参考视频<input type="file" accept="video/*" aria-label="导演台导入参考视频" disabled={busy || loading}
        onChange={event => { const file = event.target.files?.[0]; event.target.value = ""; if (file) void task(async () => { await project.createFrom(() => analyzeStoryboardVideo(file)); }); }} /></label>
      <button disabled={!storyboard || busy || loading} onClick={() => void task(project.saveAsProject)}>另存项目</button>
      <button disabled={!storyboard || busy || loading} onClick={() => void task(async () => { await saveDraft(); })}>保存</button>
      <details className="director-more"><summary>更多操作</summary><div>
      <button disabled={busy || loading} onClick={() => void task(async () => { await project.createFrom(fetchReferenceStoryboard); })}>内置参考片</button>
      <button disabled={busy || loading || !selected.length} onClick={() => void task(async () => {
        if (storyboard && await saveDraft()) await onCreateCanvas(storyboard.shots.filter(item => selected.includes(item.index)), storyboard);
      })}>创建画布草稿</button>
      <button disabled={busy || loading || !selected.length} onClick={() => void task(async () => {
        if (storyboard && await saveDraft()) onImport(storyboard.shots.filter(item => selected.includes(item.index)), storyboard);
      })}>追加画布草稿</button>
        <p>画布草稿保留尺寸、帧率、图片参考与提示。跨镜自动制作、配音和混音在导演台执行。</p>
      </div></details>
    </div>
    {managerOpen && <DirectorProjectManager currentId={projectId} onClose={() => setManagerOpen(false)} onOpen={async id => { if (!(await project.openProject(id))) throw new Error("项目未能打开，请检查保存状态。"); }} onChanged={project.refreshProjects} />}
    {error && <ErrorText message={error} className="director-error" as="div" urgent />}
    {autoNote && <p className="director-note" role="status">{autoNote}</p>}
    {scriptOpen && <section className="director-import"><textarea aria-label="待导入脚本" placeholder={'每个空行段落对应一镜，可写 [4s]。例如：\n[4s] 场景：家门口\n画面：橘猫走到门前停下\n女孩：回家啦。\n\n[3s] 场景：家门口\n画面：女孩蹲下抚摸猫'} value={script} onChange={event => setScript(event.target.value)} />
      <div><label className="director-upload">读取文本文件<input type="file" accept=".txt,.md,.json" aria-label="读取脚本文件" onChange={event => { const file = event.target.files?.[0]; if (file) void task(async () => setScript(await file.text())); }} /></label>
        <button disabled={!script.trim() || busy} onClick={() => void importScript("local")}>本地分段导入</button><button disabled={!script.trim() || busy} onClick={() => void importScript("json")}>导入分镜 JSON</button>
        <button disabled={!script.trim() || busy} onClick={() => void importScript("ai")}>AI 编排（使用已配置服务）</button>
        <button disabled={!script.trim() || busy} onClick={() => void importNovel()}>小说一键分镜（创作基础）</button>
        <p>本地导入保留原文并生成可编辑初稿。AI 编排发送脚本、AI 拉片发送所选镜头参考帧到你配置的服务，按该服务计费；需要你点击后才执行。</p></div></section>}
    <nav className="director-tabs" aria-label="导演台制作步骤">{tabs.map((item, index) => <button key={item} aria-pressed={tab === item} onClick={() => setTab(item)}><span>{index + 1}</span>{item}</button>)}</nav>
    {(!storyboard || nextTab !== tab || backendReady === false) && <section className="director-guide" aria-label="下一步引导"><div><strong>下一步 · {nextTab}</strong><p>{nextHint}</p></div><button disabled={busy || loading} onClick={() => { setTab(nextTab); if (!storyboard) setScriptOpen(true); }}>前往{nextTab}</button></section>}
    <div className="director-body">
      <aside className="director-shots" aria-label="镜头列表"><h2>镜头 · {selected.length} / {storyboard?.shots.length ?? 0}</h2>
        <button disabled={!storyboard} onClick={() => setSelected(selected.length === storyboard?.shots.length ? [] : storyboard?.shots.map(item => item.index) ?? [])}>全选 / 取消全选</button>
        {storyboard?.shots.map((item, i) => <div key={item.index} className={i === active ? "is-active" : ""}><input type="checkbox" aria-label={`制作镜头 ${item.index}`} checked={selected.includes(item.index)} onChange={event => setSelected(values => event.target.checked ? [...values, item.index] : values.filter(index => index !== item.index))} />
          <button onClick={() => setActive(i)} aria-pressed={i === active}><strong>镜 {item.index} <small>{item.duration.toFixed(2)} 秒</small></strong><span>{item.summary || item.action || item.promptImage || "待补画面描述"}</span></button></div>)}
        {!storyboard && <p>导入脚本或参考视频，开始设计分镜。</p>}
      </aside>
      <section className="director-main" aria-label="导演台编辑区">
        {busy && <div className="director-working" role="status"><Loader2 size={14} className="animate-spin" /> 正在处理，请稍候…</div>}
        {tab === "项目与角色" && <><fieldset disabled={busy || loading || !storyboard}>
          <Field title="项目名称"><input value={storyboard?.title ?? ""} onChange={event => setStoryboard(current => current ? { ...current, title: event.target.value } : current)} /></Field><h2>先固定造型，再拍分镜</h2><p className="director-note">一键整理会从当前脚本提取角色、场景及每镜出场关系，再用下方所选模型生成缺少的参考图。已有图片和音色会保留；AI 整理使用已配置服务，发送脚本并按该服务计费。</p>
          {referenceModelControl}<p className="director-note">MiniMax 参考图使用已验证的 1024 方图；分镜仍按分镜制作尺寸生成。这里选择的是角色/场景造型图模型，分镜多图编辑模型另选。</p>
          <button className="director-primary" disabled={!backendReady || !!unfinished || !needsPlan && missing === 0} onClick={() => void start("references")}>{needsPlan ? "一键整理并生成参考图" : "一键生成缺少的参考图"}</button>
          <button disabled={!!unfinished} onClick={() => void task(async () => { if (storyboard && await saveDraft()) await project.replaceDraft(await directorApi.referencePlan(storyboard)); })}>重新核对角色与场景（AI，不生成图片）</button>
          {!needsPlan && !missing && <p className="director-note">角色与场景参考已齐全，可去分镜制作生成分镜画面。</p>}
          {referenceRun && <div className="director-reference-results">{referenceRun.steps.map(step => <figure key={step.id}><strong>{step.reference?.name}</strong>{step.output ? <Thumb url={step.output.url} alt={`${step.reference?.name}生成参考图`} width={320} height={190} iconSize={24} /> : <p>{step.status === "pending" ? "等待生成" : "正在处理"}</p>}</figure>)}</div>}
          {!!missingReferenceChoices.length && <button className="director-primary" onClick={() => void useReferences(missingReferenceChoices)}>补齐缺少的参考图</button>}
          <p className="director-note">先看预览，使用后才会送入分镜；每张图也可在角色/场景卡片单独使用。换用新图只替换绑定，旧文件保留。参考图按“项目名—角色/场景—名称”保存。</p>
          <Field title="统一画风"><Select ariaLabel="统一画风" value={directorStylePresets.find(item => item.prompt === (config.style.trim() || directorStylePresets[0].prompt))?.name ?? "自定义"} options={[{ value: "自定义", label: "自定义（在下方编辑）" }, ...directorStylePresets.map(item => ({ value: item.name, label: item.name }))]} onValueChange={value => { const preset = directorStylePresets.find(item => item.name === value); if (preset) patch({ style: preset.prompt }); }} /></Field>
          <Field title="全片风格、造型与空间约束"><textarea value={config.style.trim() ? config.style : directorStylePresets[0].prompt} onChange={event => patch({ style: event.target.value })} /></Field>
          <p className="director-note">同一画风会用于全部角色、场景和镜头。角色族裔、发色与衣服以角色设定及选用照片为准；修改画风后，请核对已有参考是否兼容。</p>
          <details className="director-advanced"><summary>高级：跨镜参考与通用场景图</summary><div className="director-row"><Field title="跨镜参考"><Select ariaLabel="跨镜参考" value={config.continuity} options={[{ value: "none", label: "每镜独立" }, { value: "references", label: "同组角色与图片参考" }, { value: "motion", label: "同组首尾帧硬接（上一镜末帧 → 本镜分镜图）" }]} onValueChange={value => patch({ continuity: value === "motion" ? "motion" : value === "none" ? "none" : "references" })} /></Field>
            <Field title="场景图片（图片生成总参考上限 3 张）">{upload("image/*", url => patch({ sceneImages: [...config.sceneImages, url] }), "上传场景参考图")}</Field></div>
          <div className="director-thumbs">{config.sceneImages.map((url, index) => <button key={url} title="点击移除此参考" aria-label={`移除场景参考图 ${index + 1}`} onClick={() => patch({ sceneImages: config.sceneImages.filter(item => item !== url) })}><Thumb url={url} alt="场景参考" width={84} height={84} /></button>)}</div>
          <DirectorAssetChoice key={`scene-${projectId}`} kind="image" label="场景参考" onChoose={url => patch({ sceneImages: [...new Set([...config.sceneImages, url])] })} />
          </details>
          {config.cast.map(member => { const choice = referenceChoice({ kind: "cast", id: member.id }); return <section className="director-card" key={member.id}><div className="director-row"><Field title="角色名"><input value={member.name} onChange={event => updateCast(member.id, { name: event.target.value })} /></Field>
            <span>{member.id === "narrator" || member.name === "旁白" ? "只配音，不生成外观" : member.images.length ? "参考已准备" : "待生成参考"}</span></div>
            <Field title="固定身份、服饰、道具与外观"><textarea value={member.description} onChange={event => updateCast(member.id, { description: event.target.value, images: [] })} /></Field>
            {member.id !== "narrator" && member.name !== "旁白" && <div className="director-row"><button disabled={!backendReady || !!unfinished || !member.description.trim()} onClick={() => void start("references", storyboard?.shots.map(item => item.index) ?? [], [{ kind: "cast", id: member.id }])}>{member.images.length || choice ? "重新生成" : "生成"}{member.name}参考图</button>
              {choice && <button onClick={() => void useReferences([choice])}>使用已生成的{member.name}图片</button>}</div>}
            <p className="director-note">修改外观后需重新生成或上传参考，原图片仍在素材库；不会把旧造型当作新设定使用。</p>
            {upload("image/*", url => updateCast(member.id, { images: [...member.images, url] }), `上传 ${member.name} 参考图`)}
            <DirectorAssetChoice key={`${projectId}-${member.id}`} kind="image" label={`${member.name}参考`} onChoose={url => updateCast(member.id, { images: [...new Set([...member.images, url])] })} />
            <div className="director-thumbs">{member.images.map((url, index) => <button key={url} title="点击移除此参考" aria-label={`移除 ${member.name} 参考图 ${index + 1}`} onClick={() => updateCast(member.id, { images: member.images.filter(item => item !== url) })}><Thumb url={url} alt={`${member.name} 参考`} width={84} height={84} /></button>)}</div>
          </section>; })}
          <button onClick={() => patch({ cast: [...config.cast, { id: crypto.randomUUID(), name: `角色 ${config.cast.filter(member => member.id !== "narrator").length + 1}`, description: "", images: [] }] })}><Plus size={14} /> 手动添加出镜角色</button>
          {!config.cast.some(member => member.id === "narrator") && <button onClick={() => patch({ cast: [...config.cast, { id: "narrator", name: "旁白", description: "", images: [] }] })}>添加旁白（只配音）</button>}
          <button onClick={() => patch({ scenes: [...(config.scenes ?? []), { id: crypto.randomUUID(), name: `场景 ${(config.scenes?.length ?? 0) + 1}`, description: "", images: [] }] })}><Plus size={14} /> 手动添加场景</button>
          {(config.scenes ?? []).map(scene => { const choice = referenceChoice({ kind: "scene", id: scene.id }); return <section className="director-card" key={scene.id}><Field title="场景名"><input value={scene.name} onChange={event => patch({ scenes: config.scenes?.map(item => item.id === scene.id ? { ...item, name: event.target.value } : item) })} /></Field><Field title={`${scene.name}空间与光线`}><textarea value={scene.description} onChange={event => patch({ scenes: config.scenes?.map(item => item.id === scene.id ? { ...item, description: event.target.value, images: [] } : item) })} /></Field>
            <div className="director-row"><button disabled={!backendReady || !!unfinished || !scene.description.trim()} onClick={() => void start("references", storyboard?.shots.map(item => item.index) ?? [], [{ kind: "scene", id: scene.id }])}>{scene.images.length || choice ? "重新生成" : "生成"}{scene.name}参考图</button>{choice && <button onClick={() => void useReferences([choice])}>使用已生成的{scene.name}图片</button>}</div>
            <p className="director-note">修改空间描述后需重新生成或上传参考，原图片保留在素材库。</p>
            <div className="director-thumbs">{scene.images.map((url, index) => <button key={url} title="点击移除此参考" aria-label={`移除 ${scene.name} 参考图 ${index + 1}`} onClick={() => patch({ scenes: config.scenes?.map(item => item.id === scene.id ? { ...item, images: item.images.filter(image => image !== url) } : item) })}><Thumb url={url} alt={`${scene.name}参考`} width={84} height={84} /></button>)}</div>
            {upload("image/*", url => patch({ scenes: config.scenes?.map(item => item.id === scene.id ? { ...item, images: [...item.images, url] } : item) }), `上传${scene.name}场景图`)}</section>; })}
          <p className="director-note">参考图约束身份、造型与空间，不保证生成稳定；每镜出场角色和场景会在下一步显示供你核对。</p>
          <button disabled={needsPlan || missing > 0} onClick={() => setTab("分镜制作")}>下一步：分镜制作</button>
        </fieldset>{runControls}</>}
        {tab === "分镜制作" && <>
          <div className="director-shot-head">
            <h2>一镜一页：写脚本 → 看原片 → 生成 → 确认</h2>
            <button
              type="button"
              className={agentOpen ? "director-agent-toggle is-active" : "director-agent-toggle"}
              aria-pressed={agentOpen}
              aria-label="打开 Agent 助手：让它按当前镜头重写视频提示词，填进编辑器后由你保存"
              onClick={() => setAgentOpen(open => !open)}
            ><Bot size={14} /> Agent</button>
          </div><p className="director-note">左侧点击镜头切换；勾选框仅用于批量操作。脚本只在这里设置一次，图片与视频共用。原片参考不能保证精确复现，机位与动作仍须核对。</p>
          {missing > 0 && !!missingReferenceChoices.length && <div className="director-callout"><p>已有参考图生成完成，但尚未绑定到镜头。</p><button disabled={busy || !!unfinished} onClick={() => void useReferences(missingReferenceChoices, true)}>使用已生成参考图并继续</button></div>}
          <div className="director-generation-tools"><details className="director-advanced"><summary>生成设置 · {config.imageEditModel === "moss-edit" ? "MOSS Edit" : "Qwen 2.1 Edit"} · {config.width} × {config.height}</summary><Field title="画面尺寸"><Select ariaLabel="画面尺寸" value={`${config.width}x${config.height}`} disabled={busy} options={[{ value: "480x864", label: "竖屏 · 480 × 864" }, { value: "864x480", label: "横屏 · 864 × 480" }, { value: "512x512", label: "方形 · 512 × 512" }, { value: "256x256", label: "快速验证小样 · 256 × 256" }]} onValueChange={value => { const [width, height] = value.split("x").map(Number); patch({ width, height }); }} /></Field>
          <div className="director-row"><Field title="分镜图片模型"><Select ariaLabel="分镜图片模型" value={config.imageEditModel ?? "qwen21-edit"} disabled={busy || loading || !!unfinished} options={directorImageModels.map(item => ({ value: item.id, label: item.name }))} onValueChange={value => { const choice = directorImageModels.find(item => item.id === value); if (choice) patch({ imageEditModel: choice.id }); }} /></Field>{referenceModelControl}</div>
          <p className="director-note">分镜模型读取角色、场景与动作图；Qwen 最多 3 张，MOSS 最多 1 张。没有参考图的镜头使用右侧参考图模型。MiniMax 的单图编辑目前只验证了 2048 方图，暂未接入导演台分镜。</p></details>
          <details className="director-advanced" open={syncPreview ? true : undefined}><summary>批量整理与生成 · 已选 {selected.length} 镜</summary>      <p className="director-note">读取原片会发送所选镜头画面与文字到已配置 AI 服务，并按该服务计费。先展示前后对照，应用后才更新项目，不会立即生成新画面。</p>
      <button disabled={busy || loading || !!unfinished || !storyboard?.shots.some(item => selected.includes(item.index) && item.frameUrl)} onClick={() => void linkFrames(selected)}>读取原片构图并联动 · 已选 {selected.length} 镜（AI 预览）</button>
<div className="director-callout"><strong>先整理，再生成</strong><p>修改角色后，旧提示中的发色、服装可能仍冲突。按最新设定整理会先展示前后对照；使用已配置 AI 服务，发送镜头与设定文字并按该服务计费，不上传图片、不生成素材。</p><button disabled={busy || loading || !storyboard || !selected.length || !!unfinished} onClick={() => void syncShots(selected)}>按最新角色与空间整理选中镜头（AI 预览）</button></div>
          {syncPreview && <section className="director-sync-preview" aria-label="镜头联动修改预览"><h2>核对整理结果后再应用</h2><p className="director-note">台词、时长与角色分配保持。按脚本整理会更新图片、视频提示及空间锚点；读取原片还会更新可见动作并绑定原片帧。旧文件保留。请核对前后变化，未应用前不改项目。</p>{syncPreview.board.shots.filter(item => { const before = JSON.parse(syncPreview.source) as Storyboard; const previous = before.shots.find(shot => shot.index === item.index); return previous && (JSON.stringify(previous) !== JSON.stringify(item)); }).map(item => { const before = (JSON.parse(syncPreview.source) as Storyboard).shots.find(shot => shot.index === item.index); return <details key={item.index} open><summary>镜 {item.index} · 修改对照</summary><div className="director-sync-columns"><div><strong>修改前</strong><p>画面：{before?.summary || before?.action}</p><p>动作参考：{before?.refs?.length ?? 0} 张 · 场景底图{before?.useSceneReference === false ? "关闭" : "启用"}</p><p>图片：{before?.promptImage || before?.action}</p><p>视频：{before?.promptVideo || before?.action}</p><p>空间：{before?.staging || "未填写"}</p></div><div><strong>整理建议</strong><p>画面：{item.summary || item.action}</p><p>动作参考：{item.refs?.length ?? 0} 张 · 场景底图{item.useSceneReference === false ? "关闭" : "启用"}</p><p>图片：{item.promptImage}</p><p>视频：{item.promptVideo}</p><p>空间：{item.staging}</p></div></div></details>; })}{JSON.stringify(storyboard) !== syncPreview.source && <p role="status">项目在预览后已有修改，请重新整理，避免覆盖新编辑。</p>}<button className="director-primary" disabled={busy || loading || JSON.stringify(storyboard) !== syncPreview.source} onClick={() => void task(async () => { if (JSON.stringify(storyboard) !== syncPreview.source) throw new Error("项目已修改，请重新整理。"); if (await project.replaceDraft(syncPreview.board)) setSyncPreview(null); })}>应用这些修改（不生成图片）</button><button disabled={busy} onClick={() => setSyncPreview(null)}>放弃预览</button></section>}
          {!!imageErrors.length && <p role="status" className="director-note">{imageErrors.slice(0, 4).join(" ")}</p>}
          <button className="director-primary" disabled={!backendReady || busy || loading || !storyboard || !selected.length || incomplete || !!unfinished || needsPlan || missing > 0 || imageErrors.length > 0} onClick={() => void start("images")}>根据角色与场景生成 {selected.length} 镜画面</button>
          {(needsPlan || missing > 0) && <p role="status" className="director-note">先完成项目与角色，整理角色/场景并使用参考图。</p>}
          {incomplete && <p role="status" className="director-note">请在分镜制作补全镜头描述，并将时长调整到 1–15 秒。</p>}
          </details></div>{runControls}
          <div className={agentOpen ? "director-shot-workspace is-agent-open" : "director-shot-workspace"}>{shotEditor}<div className="director-takes director-current-take">{storyboard?.shots.filter(item => item.index === shot?.index).map(item => { const take = imageRunForShot(projectRuns, item.index); const step = take?.steps.find(value => value.shot === item.index && value.kind === "image"); const scene = config.scenes?.find(value => value.id === item.sceneId); const cast = config.cast.filter(member => item.characters?.includes(member.id)); const stale = !storyboard || imagesOutdated(storyboard, config, take, [item.index]); const plan = directorImagePlan(config, item);
            return <article key={item.index}><h4>镜 {item.index} · 生成画面与确认</h4><p>角色：{cast.map(member => member.name).join("、") || "无主要角色"} · 场景：{scene?.name || "未指定"}</p>

              {step?.output ? <Thumb url={step.output.url} alt={`镜 ${item.index} 分镜图`} width={320} height={240} iconSize={24} /> : <div className="director-placeholder">{!step ? "尚未生成" : take?.status === "blocked" ? "生成未完成，请查看提示" : take?.status === "canceled" ? "本次已取消" : step.status === "pending" ? "等待生成" : take?.status === "paused" ? "本次已暂停" : take?.status === "ready" ? "结果暂不可用" : "生成中"}</div>}
              <details className="director-advanced"><summary>参考与生成明细</summary><p>下次生成：{directorImageModels.find(model => model.id === plan.modelId)?.name ?? directorReferenceWorkflows.find(model => model.id === plan.workflowId)?.name} · {plan.references.length} 张参考图</p>
              <div className="director-reference-bindings">{plan.references.map((reference, i) => <figure key={reference.url}><Thumb url={reference.url} alt={`镜${item.index}参考${i + 1}`} iconSize={18} /><figcaption title={reference.label}>{i + 1}. {reference.label.split("，")[0]}</figcaption></figure>)}</div>
              <details className="director-advanced"><summary>高级：下次生成的完整图片提示</summary><pre className="director-prompt-preview">{plan.prompt}</pre></details>
              </details>{step?.output && <p>当前图片来自：{step.request?.modelId || step.request?.workflowId || "历史制作版本"}；上方是下次生成设置。</p>}
              {step?.output && stale && <p role="status">提示或参考已修改，当前显示旧图，请重新生成此镜。</p>}

              <p className="director-note">整理提示使用已配置 AI 服务并计费；有原片时发送画面与文字，先预览再应用。</p><button disabled={busy || loading || !!unfinished} onClick={() => void (item.frameUrl ? linkFrames([item.index]) : syncShots([item.index]))}>{item.frameUrl ? "按原片与角色整理本镜" : "按脚本整理本镜"}（AI 预览）</button>
              {item.promptNeedsSync && <div className="director-callout"><p>脚本或设定已修改，请同步生成提示。高级编辑中可核对图片与视频提示。</p><button disabled={busy || loading} onClick={() => patchShotAt(item.index, { promptNeedsSync: false })}>我已手动核对图片、视频提示与当前设定一致</button></div>}
              {plan.error && <p role="status">{plan.error}</p>}
              <details className="director-advanced"><summary>高级：场景与动作参考</summary><label className="director-review"><input type="checkbox" aria-label={`镜${item.index}联动场景图`} disabled={busy || loading} checked={item.useSceneReference !== false} onChange={event => patchShotAt(item.index, { useSceneReference: event.target.checked })} />联动场景参考图片</label><p className="director-note">角色互动没有画对时，可关闭场景图片，上传原片截图或姿势图作为动作参考。人物身份沿用角色照片；每镜参考总数最多 3 张。</p>
                {upload("image/*", url => patchShotAt(item.index, { refs: [...(item.refs ?? []), url] }), `上传镜${item.index}动作构图参考`)}
                {(item.refs ?? []).map((url, i) => <div className="director-ref-strip" key={`${url}-${i}`}><Thumb url={url} alt={`镜${item.index}动作参考${i + 1}`} width={52} height={52} iconSize={16} /><button disabled={busy || loading} onClick={() => patchShotAt(item.index, { refs: item.refs?.filter((_, at) => at !== i) })}>移除动作参考{i + 1}</button></div>)}</details>
              <button className="director-primary" disabled={!backendReady || busy || loading || !!unfinished || needsPlan || missingReferences(config, [item]) > 0 || !!plan.error || item.duration < 1 || item.duration > 15 || !(item.promptImage || item.action)?.trim()} onClick={() => void start("images", [item.index])}>{step?.output ? "按当前提示重新生成" : "生成"}镜{item.index}画面</button>
              <label className="director-review"><input type="checkbox" aria-label={`确认镜${item.index}分镜画面`} disabled={busy || stale || step?.status !== "succeeded"} checked={!stale && !!take?.reviewed.includes(item.index)} onChange={event => void review(item.index, event.target.checked)} />我已对照脚本和参考图：角色、动作与构图正确，没有乱码文字</label></article>; })}</div>{agentOpen && <AgentPanel embedded applyMode="host" projectId={projectId} shotContext={agentShotContext} onShotPromptApplied={(index, prompt) => patchShotAt(index, { promptVideo: prompt })} onOpenSkills={onOpenSkills} onClose={() => setAgentOpen(false)} />}</div>
          {!!imageRun && <button disabled={outdatedImages || !picturesApproved} onClick={() => setTab("视频与成片")}>分镜已确认，进入视频与成片</button>}
        </>}
        {tab === "视频与成片" && <>
          <h2>选声音 → 生成视频 → 核对与合成</h2><section className="director-sound-choice" aria-label="成片声音方式"><Field title="声音方式"><Select ariaLabel="声音方式" disabled={busy || loading || !!unfinished} value={config.audioMode ?? "silent"} options={[{ value: "silent", label: "独立配音与混音 · 替换原声音轨" }, { value: "native", label: "保留 H3 原声 · 台词、音效与配乐" }]} onValueChange={value => patch({ audioMode: value === "native" ? "native" : "silent" })} /></Field><p className="director-note">{config.audioMode === "native" ? "沿用各镜生成的声音，不再另选音色；台词在分镜制作中编辑，合成前逐镜听音核对。" : "先选有台词角色的音色；视频完成后生成配音、试听，再合成。此方式使用独立音轨，H3 原声音效和配乐不会保留；没有台词和音乐可制作静音成片。"}</p>{config.audioMode !== "native" && <details className="director-advanced"><summary>设置角色音色与配乐</summary>{soundSettings}</details>}</section>
          <details className="director-advanced" open={promptBlocked ? true : undefined}><summary>生成前检查 · {promptBlocked ? "有问题待修改" : "查看检查建议"}</summary>
            <p>角色照片引导外貌，当前分镜引导开场状态，前镜素材辅助连续性；多参考不保证逐像素复现。保留原声时逐镜听音核对；独立配音时另行制作声音。画面仍须逐镜检查乱码。</p>
            <details className="director-advanced"><summary>当前镜头的导演规则 · 自动选用</summary>
              <p>{directorGuidanceSource}。整理脚本与角色场景时自动调用；这里根据左侧当前镜头显示适用规则，不会自动改写旧脚本。</p>
              {shot ? <><p>当前：镜 {shot.index}</p><ul>{directorRulesForShot(shot).map(rule => <li key={rule.id}><strong>{rule.label}</strong>：{rule.hint}</li>)}</ul></> : <p>请先选择镜头。</p>}
            </details>
            {promptChecks.length ? <><p>{promptBlocked ? "请先处理以下问题，再制作视频。" : "以下是检查建议，不会阻止制作。"}</p>
              <ul>{promptChecks.slice(0, 8).map((issue, i) => <li key={`${issue.shot}-${i}`}><button onClick={() => {
                setActive(storyboard?.shots.findIndex(item => item.index === issue.shot) ?? 0); setTab("分镜制作");
              }}>镜 {issue.shot} · {issue.level === "error" ? "需修改" : "建议"}</button> {issue.message}</li>)}</ul>
              {promptChecks.length > 8 && <p>另有 {promptChecks.length - 8} 项建议，请按镜检查。</p>}</> : <p>{selected.length ? "基础文字检查未发现缺项；这不代表角色、比例和动作已通过画面验收。" : "请先选择要制作的镜头。"}</p>}
          </details>
          <fieldset disabled={busy || loading || !storyboard}><p className="director-note">视频沿用分镜制作的分镜尺寸：{config.width} × {config.height}。确认分镜不会重复生成图片。</p><details className="director-advanced"><summary>高级：视频质量与帧率</summary>
            <Field title="视频基础模型（本机 H3）"><Select ariaLabel="视频基础模型（本机 H3）" value={config.h3Checkpoint || NONE_CHECKPOINT} options={[{ value: NONE_CHECKPOINT, label: "自动 · 当前 w4a8（12GB 友好）" }, ...h3Models.map(item => ({ value: item.name, label: `${item.family} · ${item.sizeGB}GB · ${item.name}` }))]} onValueChange={value => patch({ h3Checkpoint: value === NONE_CHECKPOINT ? undefined : value })} /></Field>
            <p className="director-note">{config.h3Checkpoint ? (() => { const model = h3Models.find(item => item.name === config.h3Checkpoint); return model ? `${model.fit}；仅影响下一次视频制作，旧视频保留。` : "所选模型文件当前不可用，制作前请重新选择。"; })() : "默认使用 w4a8 首帧/参考模型；下拉可切换本机已有的 H3/10Eros 基础模型。"}</p>
            <Field title="视频质量方案"><Select ariaLabel="视频质量方案" value={config.h3Profile || NONE_PROFILE} options={[{ value: NONE_PROFILE, label: "沿用已有配置" }, ...h3ProfileChoices.map(item => ({ value: item.id, label: item.label }))]} onValueChange={value => patch({ h3Profile: h3ProfileChoices.find(item => item.id === value)?.id })} /></Field>
            <p className="director-note">{h3ProfileChoices.find(item => item.id === config.h3Profile)?.hint ?? "已有项目保持原方案。选择新版后，仅影响下一次视频制作，旧视频保留。"} 步数与采样自动配套；LoRA 不能替代分镜画面的比例与姿势确认。</p><div className="director-row">
            <Field title="交付帧率"><Select ariaLabel="交付帧率" value={String(config.fps)} options={[12, 24, 25, 30, 48, 60].map(value => ({ value: String(value), label: `${value} fps` }))} onValueChange={value => patch({ fps: Number(value) })} /></Field>

            </div></details>
            <button className="director-primary" disabled={!backendReady || !selected.length || incomplete || promptBlocked || !!unfinished || outdatedImages || !picturesApproved} onClick={() => void start("film")}><Play size={14} /> 用已确认分镜生成 {selected.length} 镜视频</button>
            {!imageRun && <p className="director-note">先到分镜制作生成并确认分镜画面；已确认的图片会直接复用，不重复生成。</p>}
            {incomplete && <p className="director-note" role="status">所选镜头尚未具备制作条件：先完成画面/运动描述，并将制作时长设为 1–15 秒。自动切镜仅提供参考帧，须先 AI 拉片或编辑脚本。</p>}
          </fieldset>
          <p className="director-note">本机串行生成，可关闭窗口。重启后点继续会核对原任务；有未结束的版本时先继续或取消。修改脚本后再次制作会保留历史版本。</p>
          <Select ariaLabel="制作版本" className="is-wide" value={run?.id ?? NONE_RUN} disabled={busy} options={[{ value: NONE_RUN, label: "尚无制作记录", disabled: true }, ...phaseRuns.map(item => ({ value: item.id, label: `${new Date(item.createdAt).toLocaleString()} · 项目版本 ${item.projectVersion} · ${states[item.status]}` }))]} onValueChange={value => { if (value === NONE_RUN) return; setRunId(value); setMedia([]); }} />
          {run && <section className="director-run"><p className="director-note">当前制作版本：{run.config.audioMode === "native" ? "保留 H3 原声" : "独立配音与混音"}。上方声音方式用于下一次视频制作，不会改变旧视频。</p><div className="director-row"><strong role="status">{states[run.status]} · {run.steps.filter(item => item.status === "succeeded").length}/{run.steps.length}</strong>
            <button disabled={busy || !["paused", "blocked"].includes(run.status)} onClick={() => void action("resume")}><Play size={14} />{recovery?.resumeLabel}</button>
            <button disabled={busy || !recovery?.canRetry} onClick={() => void action("retry")}>重试失败步骤</button>
            <button disabled={busy || run.status !== "running"} onClick={() => void action("pause")}><Pause size={14} />暂停后续</button>
            <button disabled={busy || ["ready", "canceled"].includes(run.status)} onClick={() => void action("cancel")}><Square size={14} />取消本次</button></div>
            {recovery?.error && <ErrorText message={recovery.error} className="director-error" urgent />}
            <div className="director-takes">{run.shots.filter(item => item.index === shot?.index).map(item => { const image = run.steps.find(step => step.shot === item.index && step.kind === "image"); const video = run.steps.find(step => step.shot === item.index && step.kind === "video");
              return <article key={item.index}><h4>镜 {item.index} · {video?.output?.duration?.toFixed(3) ?? item.duration} 秒</h4><p>{item.action}</p>
                {video?.output && video.status === "succeeded" ? <video controls preload="metadata" src={video.output.url} poster={image?.output?.url} width={320} height={240} /> : image?.output ? <Thumb url={image.output.url} alt={`镜 ${item.index} 分镜图`} width={320} height={240} iconSize={24} /> : <div className="director-placeholder">{image?.status === "pending" ? "等待制作" : "生成中 / 待处理"}</div>}
                {video?.output && storyboard && filmShotOutdated(storyboard, config, run, [item.index]) && <p role="status">脚本或设定已修改，当前显示旧视频，建议重做此镜后重新合成。</p>}
                <label className="director-review"><input type="checkbox" aria-label={`批准镜 ${item.index} 无乱码文字及连续性`} disabled={busy || video?.status !== "succeeded"} checked={run.reviewed.includes(item.index)} onChange={event => void review(item.index, event.target.checked)} />已查看：无乱码文字，角色、动作与空间连续性可接受</label>
                <div className="director-row"><button disabled={busy || mediaBusy || run.status !== "ready" || video?.status !== "succeeded"} onClick={() => void task(async () => { if (!(await saveDraft())) return; const updated = await directorApi.redo(run.id, item.index); setRuns(items => items.map(value => value.id === updated.id ? updated : value)); })}>重做此镜视频（覆盖本次成片）</button>
                  {filmAffectedDownstream(run, item.index).length > 0 && <span className="director-note">同连续组后续镜 {filmAffectedDownstream(run, item.index).join("、")} 将一并重做</span>}</div>
              </article>; })}</div>
            {run.status === "ready" && <>{run.config.audioMode === "native" ? <div className="director-row"><button disabled={busy || mediaBusy || run.shots.some(item => !run.reviewed.includes(item.index))} onClick={() => void task(async () => { const next = await directorApi.exportNative(run.id); setMedia(items => [next, ...items]); })}>合成原生发声成片（用各镜自带音轨）</button>{mediaBusy && <span role="status">成片处理中…</span>}{media.filter(item => item.kind !== "enhance" && item.status === "failed").slice(0, 1).map(item => <p className="director-error" role="alert" key={item.id}>{item.error}</p>)}</div> : <><div className="director-row"><button disabled={busy || mediaBusy} onClick={() => void task(async () => { if (!(await saveDraft())) return;
              if (!storyboard) return;
              const next = await directorApi.audio(run.id, currentAudioCues(storyboard, config, run.shots.map(item => item.index)), Object.fromEntries(config.cast.filter(member => member.voice).map(member => [member.id, member.voice || ""])), false); setMedia(items => [next, ...items]); })}>按当前台词生成 / 更新配音</button>
              {mediaBusy && <span role="status">声音 / 成片 / 画质增强处理中…</span>}</div>
              {media.filter(item => item.kind !== "enhance" && item.status === "failed").slice(0, 1).map(item => <p className="director-error" role="alert" key={item.id}>{item.error}</p>)}
              {audio && <section className="director-card"><h4>声音方案 · {audio.tracks?.length ?? 0} 条</h4>{audio.tracks?.map(track => <div className="director-audio" key={track.id}><span>{kinds[track.kind]} · 镜 {track.shot} · 全片 {track.start.toFixed(2)}s · {track.duration.toFixed(2)}s {track.speaker && `· ${config.cast.find(member => member.id === track.speaker)?.name ?? track.speaker}`}</span><audio controls preload="none" src={track.url} /></div>)}
                <label className="director-review"><input type="checkbox" aria-label="批准已试听的声音方案" checked={audio.reviewed ?? false} disabled={busy} onChange={event => void task(async () => { const updated = await directorApi.reviewAudio(audio.id, event.target.checked); setMedia(items => items.map(item => item.id === updated.id ? updated : item)); })} />已试听：角色正确，动作音效对点，环境与配乐合适，无未知人声</label>
                <button className="director-primary" disabled={busy || mediaBusy || run.shots.some(item => !run.reviewed.includes(item.index)) || !!audio.tracks?.length && !audio.reviewed}
                  onClick={() => void task(async () => { const next = await directorApi.export(run.id, audio.id); setMedia(items => [next, ...items]); })}>合成无字幕成片</button>
              </section>}</>}
              {film?.output && <FilmDelivery film={film} enhancement={enhancement} busy={busy} mediaBusy={mediaBusy}
                onEnhance={() => void task(async () => { const next = await directorApi.enhance(film.id); setMedia(items => [next, ...items.filter(item => item.id !== next.id)]); })}
                onAction={kind => void task(async () => { if (!enhancement) return; const next = await directorApi.enhancementAction(enhancement.id, kind); setMedia(items => items.map(item => item.id === next.id ? next : item)); })} />}
            </>}
          </section>}
        </>}
      </section>
    </div>
  </div></div>;
}
