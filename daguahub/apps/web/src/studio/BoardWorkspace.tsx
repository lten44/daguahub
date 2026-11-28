/**
 * 旧视图（阶段77 词汇表 · 影子工作区）：分镜板视图，数据源是 /api/studio/shots 的整集分镜表。
 * 词表里的「分镜（storyboard）」说的是 storyboard 域；这里的 board 只是它的一个旧界面。
 * 新能力不要再加到这里 —— 分镜逻辑走 drama/storyboardScript.ts 与 drama/storyboardProjects.ts。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowUp, Bot, Download, Headphones, Image as ImageIcon, ImageOff, Loader2, Plus, RefreshCw, Save, Sparkles, Trash2, Upload, X } from "lucide-react";
import { WorkspacePage } from "../WorkspacePage";
import { EmbedShell } from "./shell";
import { Select } from "../ui/Select";

/** Radix Select 不接受空串选项值：各下拉的「不指定」用哨兵表示，回写时空串还原。 */
const NONE_EPISODE = "__none_episode__";
const NONE_MODEL = "__none_model__";
const NONE_CHARACTER = "__none_character__";
const NONE_VOICE = "__none_voice__";
import {
  createStudioProject,
  fetchShotRender,
  fetchStudioEpisodes,
  fetchStudioProjects,
  fetchStudioShots,
  renderAllShots,
  renderShot,
  saveStudioShots,
  type BoardShot,
  type BoardShotDraft,
  type StudioEpisode,
  type StudioProject,
} from "../api";
import { fetchCharacters, fetchVoices, generateVoice, previewVoiceLine, type Character, type Voice } from "../api";
import { CatalogPicker } from "../ui/CatalogPicker";
import { DirectorPanel } from "./DirectorPanel";
import { AgentPanel } from "./AgentPanel";
import { TaskPanel } from "./TaskPanel";
import { useConfirm } from "../ui/ConfirmDialog";
import { useVisibleInterval } from "../ui/useVisibleInterval";
import { announce } from "../ui/live";

const EMPTY_SHOT: BoardShotDraft = {
  shotSize: "",
  cameraMove: "",
  durationSec: 0,
  description: "",
  dialogue: "",
  videoPrompt: "",
  characterId: "",
  voiceId: "",
  referencePath: "",
  referenceCategory: "scenes",
};

/** 分镜表可排序的列。镜号与时长走数字比较，景别/运镜走 Intl.Collator。 */
type BoardSortKey = "index" | "shotSize" | "cameraMove" | "durationSec";
type BoardSort = { key: BoardSortKey; dir: "ascending" | "descending" } | null;

const SORT_LABELS: Record<BoardSortKey, string> = {
  index: "镜号",
  shotSize: "景别",
  cameraMove: "运镜",
  durationSec: "时长",
};

// 数字感知 + 忽略大小写/全半角差异，避免「10 秒」排在「9 秒」前面。
const boardCollator = new Intl.Collator("zh-Hans-CN", { numeric: true, sensitivity: "base" });

function blankShot(): BoardShot {
  return { ...EMPTY_SHOT, id: "", projectId: "", episodeId: "", index: 0, renderJobId: "", renderStatus: "", renderOutputs: [] };
}

function toDraft(shot: BoardShot): BoardShotDraft {
  return {
    shotSize: shot.shotSize,
    cameraMove: shot.cameraMove,
    durationSec: shot.durationSec,
    description: shot.description,
    dialogue: shot.dialogue,
    videoPrompt: shot.videoPrompt,
    characterId: shot.characterId,
    voiceId: shot.voiceId,
    referencePath: shot.referencePath,
    referenceCategory: shot.referenceCategory,
  };
}

/** 把一段分镜文本按行拆成镜头草稿（识别【景别】/ 景别前缀，其余作为画面描述）。 */
export function parseBoardText(text: string): BoardShotDraft[] {
  const lines = text
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(Boolean);
  return lines.map(line => {
    const cleaned = line.replace(/^(\d+[.、)]|镜\s*\d+[:：]?|镜头\s*\d+[:：]?)\s*/, "").trim();
    const bracket = cleaned.match(/^[【\[]([^】\]]{1,12})[】\]]\s*(.*)$/);
    const prefix = cleaned.match(/^(远景|全景|中景|近景|特写|大特写|中近景|中全景|俯拍|仰拍)\s*[：:，,]?\s*(.*)$/);
    if (bracket) return { ...EMPTY_SHOT, shotSize: bracket[1], description: bracket[2] };
    if (prefix) return { ...EMPTY_SHOT, shotSize: prefix[1], description: prefix[2] };
    return { ...EMPTY_SHOT, description: cleaned };
  });
}

const STATUS_LABEL: Record<string, string> = {
  "": "未生成",
  queued: "排队中",
  running: "生成中",
  succeeded: "已完成",
  failed: "失败",
  lost: "任务丢失",
};

// 用主题变量而不是写死色值：这五个色在两套主题上都不够——
// 亮底上 #2e9e6b 3.9、#d9534f 3.96、#c79a2e 2.9；暗底上 #d9534f 也只有 3.67。
const STATUS_COLOR: Record<string, string> = {
  succeeded: "var(--dg-ok)",
  failed: "var(--dg-danger)",
  lost: "var(--dg-danger)",
  queued: "var(--dg-warn)",
  running: "var(--dg-warn)",
};

const cellInput: React.CSSProperties = {
  width: "100%",
  border: "1px solid rgba(127,127,127,.28)",
  borderRadius: 6,
  padding: "5px 7px",
  fontSize: "0.75rem",
  background: "transparent",
  color: "inherit",
  resize: "vertical",
};

/**
 * 多行单元格（画面 / 台词 / 视频提示词）单独一套：内容多了自动长高，不用在巴掌大的框里滚动。
 *
 * `field-sizing: content` 需要 Chrome 123，交付用的 Electron 33 是 Chromium 130，够用；
 * 不支持的浏览器会忽略这条，退回 minHeight 固定高度 + 框内滚动，不会坏。
 * `height: auto` 是必须的——显式 height 会压过 field-sizing。
 *
 * `maxHeight: 12lh` 兜住无限长：写到第 12 行就停止长高、内部滚动，免得一个镜头把整张表撑爆。
 * 保留 `resize: vertical`，用户仍能手动拖动调高。
 */
const cellTextarea: React.CSSProperties = {
  ...cellInput,
  height: "auto",
  minHeight: 32,
  maxHeight: "12lh",
  fieldSizing: "content",
};

/** 分镜板：结构化镜头表（景别 / 运镜 / 时长 / 画面 / 台词 / 视频提示词），服务端持久化，可逐镜/批量生成。 */
export function BoardWorkspace({ onClose, embedded = false, onOpenSkills }: { onClose: () => void; embedded?: boolean; onOpenSkills?: () => void }) {
  const Shell = embedded ? EmbedShell : WorkspacePage;
  const confirmAction = useConfirm();
  // 分镜表里的参考图与产出缩略图同样会坏（素材被删、输出被清理）。
  // 记 url 而不是行索引 —— 换了图之后要能自己恢复。
  const [brokenMedia, setBrokenMedia] = useState<Set<string>>(new Set());
  const markMediaBroken = useCallback((url: string) => {
    setBrokenMedia((prev) => {
      if (prev.has(url)) return prev;
      const next = new Set(prev);
      next.add(url);
      return next;
    });
  }, []);
  const [projects, setProjects] = useState<StudioProject[]>([]);
  const [projectId, setProjectId] = useState("");
  const [episodes, setEpisodes] = useState<StudioEpisode[]>([]);
  const [episodeId, setEpisodeId] = useState("");
  const [shots, setShots] = useState<BoardShot[]>([]);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [rendering, setRendering] = useState<Record<number, boolean>>({});
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [importText, setImportText] = useState("");
  const [showImport, setShowImport] = useState(false);
  const [mode, setMode] = useState<"t2i" | "t2v">("t2i");
  const [models, setModels] = useState<{ id: string; name: string; modes: string[] }[]>([]);
  const [modelId, setModelId] = useState("");
  const [characters, setCharacters] = useState<Character[]>([]);
  const [previewing, setPreviewing] = useState<number | null>(null);
  const [saving, setSaving] = useState<number | null>(null);
  const [voiceMap, setVoiceMap] = useState<Record<string, Voice[]>>({});
  const [refNames, setRefNames] = useState<Record<string, string>>({});
  const [agentOpen, setAgentOpen] = useState(false);
  // 存的是 shots 数组里的原始下标。表格可以排序，但镜号永远是原始镜号，
  // 存排序后的位置会在换排序时悄悄换掉「要写哪一镜」。
  const [pickedShot, setPickedShot] = useState<number | null>(null);
  // 批量出图：勾哪几行就只出哪几行。存原始下标，理由同 pickedShot。
  const [selectedShots, setSelectedShots] = useState<Set<number>>(() => new Set());
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const previewUrlRef = useRef<string>("");

  const loadVoices = useCallback(async (characterId: string): Promise<Voice[]> => {
    if (!characterId) return [];
    try {
      const { voices } = await fetchVoices(characterId);
      setVoiceMap(prev => ({ ...prev, [characterId]: voices }));
      return voices;
    } catch {
      return [];
    }
  }, []);

  useEffect(() => {
    fetchCharacters()
      .then(res => {
        setCharacters(res.characters);
        for (const character of res.characters) void loadVoices(character.id);
      })
      .catch(() => setCharacters([]));
  }, [loadVoices]);

  // 资源中心「场景库」的图片：镜头可挑一张当参考图（图生图，场景与人物才对得上）。
  // 选图走 CatalogPicker（搜索 + 分页），不再把前 200 条拉进下拉。

  // 可选模型：出图时列出 t2i/i2i，出视频时列出 t2v/i2v
  useEffect(() => {
    fetch("/api/models")
      .then(res => res.json())
      .then((data: { models?: { id: string; name: string; modes: string[] }[] }) => setModels(data.models ?? []))
      .catch(() => setModels([]));
  }, []);

  const modelOptions = useMemo(
    () => models.filter(item => (mode === "t2v" ? item.modes.includes("t2v") : item.modes.includes("t2i") || item.modes.includes("i2i"))),
    [models, mode],
  );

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
        setEpisodes(res.episodes);
        setEpisodeId(prev => (prev && res.episodes.some(item => item.id === prev) ? prev : res.episodes[0]?.id ?? ""));
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  useEffect(() => {
    if (!projectId) return;
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetchStudioShots(projectId, episodeId);
        if (cancelled) return;
        setShots(res.shots);
        setDirty(false);
        setError("");
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [projectId, episodeId]);

  // 自动轮询：当前集里还有排队/生成中的镜头时，每 4 秒拉一次状态，直到全部落定。
  const shotsRef = useRef<BoardShot[]>([]);
  useEffect(() => {
    shotsRef.current = shots;
  }, [shots]);
  // 每 4 秒问一次还在出图的镜头；没有在跑的就整轮跳过。页面在后台时不问。
  useVisibleInterval(
    () => {
      const pending = shotsRef.current.filter(
        shot => shot.id && shot.renderJobId && !["succeeded", "failed", "lost"].includes(shot.renderStatus),
      );
      if (pending.length === 0) return;
      void (async () => {
        for (const shot of pending) {
          try {
            const res = await fetchShotRender(projectId, shot.id);
            setShots(prev => prev.map(item => (item.id === shot.id ? { ...item, renderStatus: res.status, renderOutputs: res.outputs } : item)));
          } catch {
            /* 下一轮再试 */
          }
        }
      })();
    },
    4000,
    Boolean(projectId),
  );

  const totalDuration = useMemo(() => shots.reduce((sum, shot) => sum + (Number(shot.durationSec) || 0), 0), [shots]);
  const doneCount = shots.filter(shot => shot.renderStatus === "succeeded").length;

  const [sort, setSort] = useState<BoardSort>(null);
  const [sortNote, setSortNote] = useState("");
  // 刚被移动的镜头落在第几行，用于渲染后滚过去。
  const pendingScrollRef = useRef<number | null>(null);
  const [boardStuck, setBoardStuck] = useState(false);
  const boardScrollRef = useRef<HTMLDivElement | null>(null);
  const boardSentinelRef = useRef<HTMLDivElement | null>(null);

  // 表头吸顶时补一道分隔阴影，让「已滚过去」和「还没滚」看得出区别。
  // 用 IntersectionObserver 而不是 scroll 事件：不占主线程，也不用自己节流。
  useEffect(() => {
    const root = boardScrollRef.current;
    const sentinel = boardSentinelRef.current;
    if (!root || !sentinel) return;
    const observer = new IntersectionObserver(
      entries => setBoardStuck(!entries[0]?.isIntersecting),
      { root, threshold: 0 },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, []);

  // 排序只改变「看」的顺序：rows 里带着每行的真实下标，编辑仍写回原数组位置，
  // 因此排着序改单元格不会串行，成片也始终按镜号顺序合成。
  const rows = useMemo(() => {
    const indexed = shots.map((shot, index) => ({ shot, index }));
    if (!sort) return indexed;
    const factor = sort.dir === "ascending" ? 1 : -1;
    return indexed.toSorted((a, b) => {
      if (sort.key === "index") return factor * (a.index - b.index);
      if (sort.key === "durationSec") {
        return factor * ((Number(a.shot.durationSec) || 0) - (Number(b.shot.durationSec) || 0));
      }
      return factor * boardCollator.compare(String(a.shot[sort.key] ?? ""), String(b.shot[sort.key] ?? ""));
    });
  }, [shots, sort]);

  // 交给 Agent 的镜头上下文。新加的镜头还没保存过（id 为空），
  // 服务端按 shotId 写库，这时候给上下文等于让它写空 —— 干脆不给，
  // 提案卡会退回到「先选中镜头」的提示。
  const shotContext = useMemo(() => {
    if (pickedShot === null) return undefined;
    const shot = shots[pickedShot];
    if (!shot?.id) return undefined;
    // 带上现状，提案卡才能做「原来是 / 改成」对比
    return { shotId: shot.id, shotIndex: pickedShot + 1, currentPrompt: shot.videoPrompt };
  }, [pickedShot, shots]);

  // Agent 把提示词写进库之后，把同一个值补回本地这一行。
  // 不标 dirty：服务端已经落了库，再标脏会连带把用户还没保存的其它改动一起提交。
  // 镜头细节提案一次写好列：名字是服务端列名，本地是驼峰，这里只认这几列，
  // 其它列（角色、参考图）保持用户自己填的值不动。
  const applyAgentShotFields = useCallback((shotIndex: number, fields: Record<string, string | number>) => {
    const at = shotIndex - 1;
    const text = (key: string) => (typeof fields[key] === "string" ? String(fields[key]) : undefined);
    setShots(prev =>
      prev.map((shot, i) => {
        if (i !== at) return shot;
        const next = { ...shot };
        const description = text("description");
        const shotSize = text("shot_size");
        const cameraMove = text("camera_move");
        const dialogue = text("dialogue");
        const videoPrompt = text("video_prompt");
        if (description !== undefined && description !== "") next.description = description;
        if (shotSize !== undefined && shotSize !== "") next.shotSize = shotSize;
        if (cameraMove !== undefined && cameraMove !== "") next.cameraMove = cameraMove;
        if (dialogue !== undefined && dialogue !== "") next.dialogue = dialogue;
        if (videoPrompt !== undefined && videoPrompt !== "") next.videoPrompt = videoPrompt;
        const seconds = Number(fields.duration_sec);
        if (Number.isFinite(seconds) && seconds > 0) next.durationSec = seconds;
        return next;
      }),
    );
  }, []);

  const applyAgentPrompt = useCallback((shotIndex: number, prompt: string) => {
    const at = shotIndex - 1;
    setShots(prev => prev.map((shot, i) => (i === at ? { ...shot, videoPrompt: prompt } : shot)));
    announce(`镜 ${shotIndex} 的视频提示词已由 Agent 更新`);
  }, []);

  const toggleSort = (key: BoardSortKey) => {
    // 同一列再点一次换方向；换列从升序开始。
    const dir: "ascending" | "descending" = sort?.key === key && sort.dir === "ascending" ? "descending" : "ascending";
    setSort({ key, dir });
    setSortNote(`已按${SORT_LABELS[key]}${dir === "ascending" ? "升序" : "降序"}排列 ${shots.length} 个镜头，只影响浏览顺序，成片仍按镜号顺序合成。`);
  };

  const sortHeader = (key: BoardSortKey, label: string, width: number) => (
    <th scope="col" style={{ width, padding: 4 }} aria-sort={sort?.key === key ? sort.dir : undefined}>
      <button type="button" className="dg-board-sort" title="按这一列排序，只影响浏览顺序" onClick={() => toggleSort(key)}>
        {label}
        <i aria-hidden="true" />
      </button>
    </th>
  );

  const patch = (index: number, key: keyof BoardShotDraft, value: string | number) => {
    setShots(prev => prev.map((shot, i) => (i === index ? { ...shot, [key]: value } : shot)));
    setDirty(true);
  };

  const addShot = (after?: number) => {
    setShots(prev => {
      const next = [...prev];
      const at = typeof after === "number" ? after + 1 : next.length;
      next.splice(at, 0, blankShot());
      return next;
    });
    setDirty(true);
  };

  const moveShot = (index: number, delta: number) => {
    const target = index + delta;
    // 到顶/到底时也要出声。原来这里静默 return，用户分不清「已经是第一镜」和「按钮坏了」。
    // 不用 disabled 是因为按钮一禁用，焦点就掉到 body，键盘用户会丢失位置。
    if (target < 0) {
      announce(`第 ${index + 1} 镜已经在最前面`);
      return;
    }
    if (target >= shots.length) {
      announce(`第 ${index + 1} 镜已经在最后面`);
      return;
    }
    setShots(prev => {
      const next = [...prev];
      const [item] = next.splice(index, 1);
      next.splice(target, 0, item);
      return next;
    });
    setDirty(true);
    // 只播报真的移动了的情况；文案说清原来第几镜、现在到第几位。
    announce(`第 ${index + 1} 镜已移到第 ${target + 1} 位，共 ${shots.length} 镜`);
    // 分镜表能滚，目标行可能已经滚出视口 —— 挪过去让人看得见它去哪了。
    pendingScrollRef.current = target;
  };

  // 移动后滚到目标行。放在 effect 里而不是 rAF：rAF 时 React 可能还没提交 DOM。
  useEffect(() => {
    const target = pendingScrollRef.current;
    if (target === null) return;
    pendingScrollRef.current = null;
    document
      .querySelectorAll<HTMLElement>(".dg-board-row")[target]
      ?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [shots]);

  const removeShot = (index: number) => {
    setShots(prev => prev.filter((_, i) => i !== index));
    setDirty(true);
  };

  const previewShot = async (index: number) => {
    const shot = shots[index];
    if (!shot) return;
    const text = shot.dialogue.trim();
    if (!text) { setError("这一镜没有台词，试听无从合成"); return; }
    if (!shot.characterId) { setError("先给这一镜选角色，才能用它的音色试听"); return; }
    setError(""); setPreviewing(index);
    try {
      const list = voiceMap[shot.characterId] ?? (await loadVoices(shot.characterId));
      const voice = shot.voiceId ? list.find(item => item.id === shot.voiceId) : list[0];
      if (!voice) throw new Error("这个角色还没有音色，先去「角色音色」建一条");
      const blob = await previewVoiceLine(voice.id, text);
      const url = URL.createObjectURL(blob);
      if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = url;
      const audio = audioRef.current;
      if (audio) {
        audio.src = url;
        await audio.play().catch(() => undefined);
      }
      setNotice(`已用「${voice.name}」合出这一句（${Math.round(blob.size / 1024)} KB），要留档点「存成音色」`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setPreviewing(null);
    }
  };

  /** 试听满意 → 把这句合成结果落成该角色的一条正式音色（走同一后端，落库带 refText）。 */
  const savePreview = async (index: number) => {
    const shot = shots[index];
    if (!shot) return;
    const text = shot.dialogue.trim();
    if (!text || !shot.characterId) return;
    setError(""); setSaving(index);
    try {
      const list = voiceMap[shot.characterId] ?? (await loadVoices(shot.characterId));
      const voice = shot.voiceId ? list.find(item => item.id === shot.voiceId) : list[0];
      const name = text.slice(0, 12) + (text.length > 12 ? "…" : "");
      const result = await generateVoice({
        characterId: shot.characterId,
        text,
        name,
        refVoiceId: voice?.id,
      });
      await loadVoices(shot.characterId);
      setNotice(`已存成音色「${result.voice.name}」（${Math.round(result.bytes / 1024)} KB）`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setSaving(null);
    }
  };

  const applyImport = () => {
    const parsed = parseBoardText(importText);
    if (parsed.length === 0) {
      setNotice("没有解析到镜头行");
      return;
    }
    setShots(parsed.map(draft => ({ ...blankShot(), ...draft })));
    setDirty(true);
    setShowImport(false);
    setImportText("");
    setNotice(`已解析 ${parsed.length} 个镜头，记得保存`);
  };

  const save = async () => {
    if (!projectId) return false;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const res = await saveStudioShots(projectId, shots.map(toDraft), episodeId);
      setShots(res.shots);
      setDirty(false);
      setNotice(`已保存 ${res.shots.length} 个镜头`);
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const ensureSaved = async () => {
    if (!dirty) return true;
    return await save();
  };

  const renderOne = async (index: number) => {
    if (!(await ensureSaved())) return;
    const shot = shots[index];
    if (!shot?.id) return;
    setRendering(prev => ({ ...prev, [index]: true }));
    setError("");
    try {
      const res = await renderShot(projectId, shot.id, { mode, modelId: modelId || undefined });
      setShots(prev => prev.map((item, i) => (i === index ? { ...item, renderJobId: res.job.id, renderStatus: res.job.status } : item)));
      setNotice(`镜头 ${index + 1} 已提交（${res.job.id.slice(0, 8)}）`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setRendering(prev => ({ ...prev, [index]: false }));
    }
  };

  const refreshOne = async (index: number) => {
    const shot = shots[index];
    if (!shot?.id || !shot.renderJobId) return;
    try {
      const res = await fetchShotRender(projectId, shot.id);
      setShots(prev => prev.map((item, i) => (i === index ? { ...item, renderStatus: res.status, renderOutputs: res.outputs } : item)));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const renderAll = async () => {
    if (!(await ensureSaved())) return;
    setBusy(true);
    setError("");
    try {
      const res = await renderAllShots(projectId, { mode, modelId: modelId || undefined, episodeId });
      const fresh = await fetchStudioShots(projectId, episodeId);
      setShots(fresh.shots);
      setNotice(`已提交 ${res.submitted.filter(item => item.jobId).length} 个镜头，跳过 ${res.skipped} 个`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const toggleSelected = (index: number) => {
    setSelectedShots(prev => {
      const next = new Set(prev);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });
  };

  const toggleSelectAll = () => {
    setSelectedShots(prev => (prev.size === shots.length ? new Set() : new Set(shots.map((_, index) => index))));
  };

  // 只出勾中的镜头：一次一镜地排，失败不连坐（后面几镜照常提交）。
  const renderSelected = async () => {
    if (!(await ensureSaved())) return;
    const targets = [...selectedShots].sort((a, b) => a - b).filter(index => shots[index]?.id);
    if (targets.length === 0) {
      setError("勾中的镜头还没保存，先点「保存」再出图。");
      return;
    }
    setBusy(true);
    setError("");
    let done = 0;
    try {
      for (const index of targets) {
        try {
          const shot = shots[index];
          const res = await renderShot(projectId, shot.id, { mode, modelId: modelId || undefined });
          setShots(prev => prev.map((item, i) => (i === index ? { ...item, renderJobId: res.job.id, renderStatus: res.job.status } : item)));
          done += 1;
          setNotice(`已提交 ${done} / ${targets.length} 个镜头…`);
        } catch (err) {
          setError(`镜头 ${index + 1} 提交失败：${err instanceof Error ? err.message : String(err)}`);
        }
      }
      setNotice(`已提交 ${done} / ${targets.length} 个镜头，进度看下面的任务面板`);
    } finally {
      setBusy(false);
    }
  };

  const refreshAll = async () => {
    const results = await Promise.all(
      shots.map((shot, index) => (shot.id && shot.renderJobId ? refreshOne(index).then(() => index) : Promise.resolve(-1))),
    );
    if (results.length) setNotice("已刷新生成状态");
  };

  const exportMarkdown = () => {
    const lines = [
      `# 分镜板 · ${projects.find(item => item.id === projectId)?.title ?? ""}`,
      "",
      "| 镜号 | 景别 | 运镜 | 时长(s) | 画面 | 台词 | 角色 | 视频提示词 | 状态 |",
      "| --- | --- | --- | --- | --- | --- | --- | --- | --- |",
      ...shots.map((shot, index) =>
        `| ${index + 1} | ${shot.shotSize} | ${shot.cameraMove} | ${shot.durationSec} | ${shot.description.replace(/\|/g, "\\|")} | ${shot.dialogue.replace(/\|/g, "\\|")} | ${characters.find(item => item.id === shot.characterId)?.name ?? ""} | ${shot.videoPrompt.replace(/\|/g, "\\|")} | ${STATUS_LABEL[shot.renderStatus] ?? shot.renderStatus} |`,
      ),
    ];
    const blob = new Blob([lines.join("\n")], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `分镜板-${Date.now()}.md`;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  const btn: React.CSSProperties = {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    whiteSpace: "nowrap",
    gap: 4,
    minHeight: 24,
    minWidth: 24,
    padding: "4px 9px",
    borderRadius: 6,
    border: "1px solid rgba(127,127,127,.3)",
    background: "transparent",
    color: "inherit",
    cursor: "pointer",
    fontSize: "0.75rem",
  };

  return (
    <Shell title="分镜板" subtitle="结构化镜头表 · 逐镜/批量生成（本地 ComfyUI）" onClose={onClose}>
      <audio ref={audioRef} style={{ display: "none" }} />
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
                    title: "当前分镜还没保存",
                    body: "切换项目会丢掉这一版未保存的改动。",
                    confirmText: "切换",
                    danger: true,
                  });
                  if (!ok) return;
                }
                setProjectId(next);
              })();
            }}
          />
          <strong style={{ fontSize: "0.8125rem" }}>分集</strong>
          <Select
            ariaLabel="分集"
            className="is-wide"
            value={episodeId || NONE_EPISODE}
            options={[
              { value: NONE_EPISODE, label: "（未分集）" },
              ...episodes.map((item, index) => ({
                value: item.id,
                label: `第${index + 1}集 ${item.title}`.trim(),
              })),
            ]}
            onValueChange={next => {
              void (async () => {
                if (dirty) {
                  const ok = await confirmAction({
                    title: "当前分镜还没保存",
                    body: "切换分集会丢掉这一版未保存的改动。",
                    confirmText: "切换",
                    danger: true,
                  });
                  if (!ok) return;
                }
                setEpisodeId(next === NONE_EPISODE ? "" : next);
              })();
            }}
          />
          <Select
            ariaLabel="生成模式"
            value={mode}
            options={[
              { value: "t2i", label: "出图（t2i）" },
              { value: "t2v", label: "出视频（t2v）" },
            ]}
            onValueChange={next => setMode(next as "t2i" | "t2v")}
          />
          <Select
            ariaLabel="生成模型"
            className="is-wide"
            value={modelId || NONE_MODEL}
            options={[
              { value: NONE_MODEL, label: "模型：默认" },
              ...modelOptions.map(item => ({ value: item.id, label: item.name })),
            ]}
            onValueChange={next => setModelId(next === NONE_MODEL ? "" : next)}
          />
          <button type="button" style={btn} onClick={() => addShot()}><Plus size={14} />加镜头</button>
          <button type="button" style={btn} onClick={() => setShowImport(value => !value)}><Upload size={14} />导入文本</button>
          <button type="button" style={btn} onClick={exportMarkdown}><Download size={14} />导出.md</button>
          <button type="button" style={{ ...btn, fontWeight: 600 }} onClick={() => void save()} disabled={busy || !dirty}>
            <Save size={14} />{busy ? "保存中…" : dirty ? "保存" : "已保存"}
          </button>
          <button type="button" style={btn} onClick={() => void renderAll()} disabled={busy || shots.length === 0}>
            <Sparkles size={14} />批量生成
          </button>
          {selectedShots.size > 0 && (
            <button
              type="button"
              style={{ ...btn, fontWeight: 600 }}
              onClick={() => void renderSelected()}
              disabled={busy}
              title="只出勾中的这几镜，其余不动"
            >
              <Sparkles size={14} />出图选中（{selectedShots.size}）
            </button>
          )}
          <button
            type="button"
            style={{ ...btn, fontWeight: agentOpen ? 600 : undefined }}
            aria-pressed={agentOpen}
            onClick={() => setAgentOpen(value => !value)}
            title="打开 Agent 助手：让它按阶段改提示词，你确认后才写进这张表"
          >
            <Bot size={14} />Agent
          </button>
          <button type="button" style={btn} onClick={() => void refreshAll()} disabled={busy}>
            <RefreshCw size={14} />刷新状态
          </button>
          <span style={{ marginLeft: "auto", fontSize: "0.75rem", opacity: 0.65 }}>镜头 {shots.length} · 总时长 {totalDuration.toFixed(1)}s · 已生成 {doneCount}</span>
        </div>

        {showImport && (
          <div style={{ display: "flex", flexDirection: "column", gap: 6, padding: 10, border: "1px dashed rgba(127,127,127,.35)", borderRadius: 8 }}>
            <textarea
              value={importText}
              aria-label="导入镜头文本"
              onChange={event => setImportText(event.target.value)}
              placeholder={"每行一个镜头，例如：\n1. 【全景】暴雨中的城中村窄巷\n2. 特写：主角攥紧拳头\n会覆盖当前镜头表"}
              style={{ ...cellInput, minHeight: 90, fontFamily: "inherit" }}
            />
            <div style={{ display: "flex", gap: 8 }}>
              <button type="button" style={btn} onClick={applyImport}>解析并替换</button>
              <button type="button" style={btn} onClick={() => setShowImport(false)}>取消</button>
            </div>
          </div>
        )}

        {error && <div style={{ color: "#d9534f", fontSize: "0.75rem" }}>{error}</div>}
        {notice && <div style={{ color: "#2e9e6b", fontSize: "0.75rem" }}>{notice}</div>}

        <DirectorPanel projectId={projectId} />

        <TaskPanel projectId={projectId} episodeId={episodeId} />

        {/* 排序播报：表格本身不放 aria-live（会逐行念），只在一次操作后播报一句。 */}
        <p role="status" aria-live="polite" className="dg-sr-only">{sortNote}</p>

        {/* 表格与 Agent 并排：改提示词时要能对着那几行看，不能是两块翻来翻去的页。 */}
        <div className="dg-board-split">
        <div
          ref={boardScrollRef}
          className={boardStuck ? "dg-board-scroll is-stuck" : "dg-board-scroll"}
          role="region"
          aria-label="分镜表（可横向滚动）"
          tabIndex={0}
        >
          <div ref={boardSentinelRef} className="dg-board-sentinel" aria-hidden="true" />
          {shots.length === 0 ? (
            <div style={{ padding: 24, fontSize: "0.8125rem", opacity: 0.6 }}>还没有镜头，点「加镜头」或「导入文本」开始。</div>
          ) : (
            <table className="dg-board-table" style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.75rem" }}>
              <caption className="dg-sr-only">
                分镜表，共 {shots.length} 个镜头，
                {sort ? `当前按${SORT_LABELS[sort.key]}${sort.dir === "ascending" ? "升序" : "降序"}排列` : "当前按镜号顺序排列"}。
              </caption>
              <thead>
                <tr style={{ textAlign: "left", opacity: 0.7 }}>
                  <th scope="col" style={{ width: 32, padding: 4 }}>
                    <input
                      type="checkbox"
                      aria-label="全选镜头"
                      checked={shots.length > 0 && selectedShots.size === shots.length}
                      onChange={toggleSelectAll}
                    />
                  </th>
                  {sortHeader("index", "镜号", 56)}
                  {sortHeader("shotSize", "景别", 84)}
                  {sortHeader("cameraMove", "运镜", 84)}
                  {sortHeader("durationSec", "时长(s)", 78)}
                  <th scope="col" style={{ width: 220, padding: 4 }}>画面</th>
                  <th scope="col" style={{ width: 190, padding: 4 }}>台词</th>
                  <th scope="col" style={{ width: 148, padding: 4 }}>角色</th>
                  <th scope="col" style={{ width: 150, padding: 4 }}>参考图</th>
                  <th scope="col" style={{ width: 200, padding: 4 }}>视频提示词</th>
                  <th scope="col" style={{ width: 150, padding: 4 }}>生成</th>
                  <th scope="col" style={{ width: 88, padding: 4 }}>操作</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(({ shot, index }) => (
                  <tr key={shot.id || `new-${index}`} className="dg-board-row">
                    <td style={{ padding: 4, textAlign: "center" }}>
                      <input
                        type="checkbox"
                        aria-label={`选择镜 ${index + 1}`}
                        checked={selectedShots.has(index)}
                        onChange={() => toggleSelected(index)}
                      />
                    </td>
                    <td style={{ padding: 4, textAlign: "center" }}>
                      <button
                        type="button"
                        className={pickedShot === index ? "dg-shot-pick is-active" : "dg-shot-pick"}
                        aria-pressed={pickedShot === index}
                        title={pickedShot === index ? "取消选中这一镜" : "选中这一镜：Agent 的视频提示词提案会写到这里"}
                        onClick={() => setPickedShot(prev => (prev === index ? null : index))}
                      >
                        {index + 1}
                      </button>
                    </td>
                    <td style={{ padding: 4 }}><input style={cellInput} aria-label={`第 ${index + 1} 镜景别`} value={shot.shotSize} onChange={e => patch(index, "shotSize", e.target.value)} /></td>
                    <td style={{ padding: 4 }}><input style={cellInput} aria-label={`第 ${index + 1} 镜运镜`} value={shot.cameraMove} onChange={e => patch(index, "cameraMove", e.target.value)} /></td>
                    <td style={{ padding: 4 }}>
                      <input style={cellInput} aria-label={`第 ${index + 1} 镜时长（秒）`} type="number" min={0} step={0.5} value={shot.durationSec} onChange={e => patch(index, "durationSec", Number(e.target.value))} />
                    </td>
                    <td style={{ padding: 4 }}><textarea style={cellTextarea} aria-label={`第 ${index + 1} 镜画面描述`} value={shot.description} onChange={e => patch(index, "description", e.target.value)} /></td>
                    <td style={{ padding: 4 }}><textarea style={cellTextarea} aria-label={`第 ${index + 1} 镜台词`} value={shot.dialogue} onChange={e => patch(index, "dialogue", e.target.value)} /></td>
                    <td style={{ padding: 4, minWidth: 148 }}>
                      <Select
                        className="is-cell"
                        ariaLabel={`第 ${index + 1} 镜角色`}
                        value={shot.characterId || NONE_CHARACTER}
                        options={[
                          { value: NONE_CHARACTER, label: "无" },
                          ...characters.map(character => ({ value: character.id, label: character.name })),
                        ]}
                        onValueChange={next => {
                          const characterId = next === NONE_CHARACTER ? "" : next;
                          patch(index, "characterId", characterId);
                          patch(index, "voiceId", "");
                          void loadVoices(characterId);
                        }}
                      />
                      {shot.characterId && (
                        <Select
                          className="is-cell is-cell-stacked"
                          ariaLabel={`第 ${index + 1} 镜音色`}
                          value={shot.voiceId || NONE_VOICE}
                          options={[
                            { value: NONE_VOICE, label: "音色：自动（最新）" },
                            ...(voiceMap[shot.characterId] ?? []).map(voice => ({
                              value: voice.id,
                              label: voice.name,
                            })),
                          ]}
                          onValueChange={next =>
                            patch(index, "voiceId", next === NONE_VOICE ? "" : next)
                          }
                        />
                      )}
                      <div style={{ display: "flex", gap: 4, marginTop: 4 }}>
                        <button
                          type="button"
                          title="用该角色这条音色把这句台词合出来听"
                          style={{ ...btn, padding: "3px 6px", fontSize: "0.6875rem", opacity: shot.characterId && shot.dialogue.trim() ? 1 : 0.45 }}
                          onClick={() => void previewShot(index)}
                          disabled={previewing === index}
                        >
                          {previewing === index ? <Loader2 size={12} /> : <Headphones size={12} />}试听
                        </button>
                        <button
                          type="button"
                          title="把这句合成结果存成该角色的一条音色"
                          style={{ ...btn, padding: "3px 6px", fontSize: "0.6875rem", opacity: shot.characterId && shot.dialogue.trim() ? 1 : 0.45 }}
                          onClick={() => void savePreview(index)}
                          disabled={saving === index}
                        >
                          {saving === index ? <Loader2 size={12} /> : <Save size={12} />}存
                        </button>
                      </div>
                    </td>
                    <td style={{ padding: 4, minWidth: 150 }}>
                      <CatalogPicker
                        category="scenes"
                        kinds={["image"]}
                        value={shot.referencePath}
                        valueLabel={refNames[shot.referencePath] ?? shot.referencePath.split("/").pop()}
                        onChange={item => {
                          patch(index, "referencePath", item?.relativePath ?? "");
                          patch(index, "referenceCategory", "scenes");
                          if (item) setRefNames(prev => ({ ...prev, [item.relativePath]: item.name }));
                        }}
                        label={`第 ${index + 1} 镜场景参考图`}
                        placeholder="无"
                        block
                        emptyHint="资源中心「场景库」里还没有图片，去素材中心导入后就能选。"
                      />
                      {shot.referencePath && (
                        brokenMedia.has(`/api/catalog/file?category=scenes&path=${encodeURIComponent(shot.referencePath)}`) ? (
                          <div
                            style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 4, height: 54, marginTop: 4, borderRadius: 6, border: "1px solid var(--border)", background: "var(--elevated-bg)", fontSize: "0.625rem", color: "var(--text-muted)" }}
                          >
                            <ImageOff size={12} />参考图不可用
                          </div>
                        ) : (
                          <img
                            src={`/api/catalog/file?category=scenes&path=${encodeURIComponent(shot.referencePath)}`}
                            alt="参考图"
                            loading="lazy"
                            decoding="async"
                            width={140}
                            height={54}
                            style={{ width: "100%", height: 54, objectFit: "cover", borderRadius: 6, marginTop: 4, border: "1px solid var(--border)" }}
                            onError={() => markMediaBroken(`/api/catalog/file?category=scenes&path=${encodeURIComponent(shot.referencePath ?? "")}`)}
                          />
                        )
                      )}
                    </td>
                    <td style={{ padding: 4 }}><textarea style={cellTextarea} aria-label={`第 ${index + 1} 镜视频提示词`} value={shot.videoPrompt} onChange={e => patch(index, "videoPrompt", e.target.value)} /></td>
                    <td style={{ padding: 4 }}>
                      <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                        <span style={{ fontSize: "0.6875rem", color: STATUS_COLOR[shot.renderStatus] ?? "inherit", opacity: shot.renderStatus ? 1 : 0.6 }}>
                          {STATUS_LABEL[shot.renderStatus] ?? shot.renderStatus}
                        </span>
                        <div style={{ display: "flex", gap: 4 }}>
                          <button type="button" title="生成本镜" aria-label={`生成第 ${index + 1} 镜`} style={{ ...btn, padding: "3px 6px" }} onClick={() => void renderOne(index)} disabled={!!rendering[index]}>
                            {rendering[index] ? <Loader2 size={12} /> : <Sparkles size={12} />}生成
                          </button>
                          {shot.renderJobId && (
                            <button type="button" title="刷新本镜状态" aria-label={`刷新第 ${index + 1} 镜状态`} style={{ ...btn, padding: "3px 5px" }} onClick={() => void refreshOne(index)}><RefreshCw size={12} /></button>
                          )}
                        </div>
                        {shot.renderOutputs.length > 0 && (
                          <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
                            {shot.renderOutputs.map((output, i) =>
                              output.url ? (
                                brokenMedia.has(output.url) ? (
                                  <span key={i} title="产出已不可用" style={{ display: "grid", placeItems: "center", width: 42, height: 42, borderRadius: 4, border: "1px solid rgba(127,127,127,.3)", background: "rgba(127,127,127,.12)", color: "var(--text-muted)" }}>
                                    <ImageOff size={14} />
                                  </span>
                                ) : (
                                  <a key={i} href={output.url} target="_blank" rel="noreferrer" title="打开产出">
                                    <img src={output.url} alt="产出" loading="lazy" decoding="async" width={42} height={42} style={{ width: 42, height: 42, objectFit: "cover", borderRadius: 4, border: "1px solid rgba(127,127,127,.3)" }} onError={() => markMediaBroken(output.url ?? "")} />
                                  </a>
                                )
                              ) : null,
                            )}
                          </div>
                        )}
                        {shot.renderOutputs.length === 0 && shot.renderStatus === "succeeded" && (
                          <span style={{ fontSize: "0.6875rem", opacity: 0.6, display: "inline-flex", gap: 4, alignItems: "center" }}><ImageIcon size={12} />已产出</span>
                        )}
                      </div>
                    </td>
                    <td style={{ padding: 4 }}>
                      <div style={{ display: "flex", gap: 4 }}>
                        <button type="button" title="上移" aria-label={`第 ${index + 1} 镜上移`} style={{ ...btn, padding: "3px 5px" }} onClick={() => moveShot(index, -1)}><ArrowUp size={12} /></button>
                        <button type="button" title="下移" aria-label={`第 ${index + 1} 镜下移`} style={{ ...btn, padding: "3px 5px" }} onClick={() => moveShot(index, 1)}><ArrowDown size={12} /></button>
                        <button type="button" title="插入" aria-label={`在第 ${index + 1} 镜后插入`} style={{ ...btn, padding: "3px 5px" }} onClick={() => addShot(index)}><Plus size={12} /></button>
                        <button type="button" title="删除" aria-label={`删除第 ${index + 1} 镜`} style={{ ...btn, padding: "3px 5px" }} onClick={() => removeShot(index)}><Trash2 size={12} /></button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
        {/* Agent 和表格并排：改提示词时要能对着那几行看，不能是两块翻来翻去的页 */}
        {agentOpen && (
          <aside className="dg-board-agent" aria-label="Agent 助手">
            <header className="dg-board-agent-head">
              <span>Agent 助手</span>
              <button type="button" className="dg-board-agent-close" onClick={() => setAgentOpen(false)} aria-label="收起 Agent 助手" title="收起">
                <X size={12} />
              </button>
            </header>
            <AgentPanel
              embedded
              projectId={projectId}
              shotContext={shotContext}
              onShotPromptApplied={applyAgentPrompt}
              onShotFieldsApplied={applyAgentShotFields}
              onOpenSkills={onOpenSkills}
              onClose={() => setAgentOpen(false)}
            />
          </aside>
        )}
        </div>
      </div>
    </Shell>
  );
}
