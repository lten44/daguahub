import { Select } from "../ui/Select";
import { useEffect, useRef, useState } from "react";
import { Play, Pause, Mic, Plus, Trash2, Upload, RefreshCw, Save, Waves, ChevronRight, Sparkles, FolderOpen, Music, Download, Captions, Clapperboard } from "lucide-react";
import { WorkspacePage } from "../WorkspacePage";
import { isPlainEnter } from "../lib/enterKey";
import * as api from "../api";
import { useConfirm } from "../ui/ConfirmDialog";
import { CatalogPicker } from "../ui/CatalogPicker";
import { setFieldInvalid } from "../ui/fieldValidity";
import { SafeImg } from "../ui/SafeImg";

/**
 * 音频工作台：Aixora 式任务页——生成是主轴，不强制建角色。
 * 语音合成页直接选模型（可先加载）、可选参考音色（全库音色 / 素材中心声音库），
 * 生成即试听即下载；满意了才「存为角色音色」进角色库，供短剧分镜板配音选用。
 */

type AudioTab = "speech" | "music" | "separate" | "video" | "roster";

const AUDIO_TABS: Array<{ id: AudioTab; label: string; hint: string }> = [
  { id: "speech", label: "语音合成", hint: "选模型、可选参考音色，生成即试听即下载；不用先建角色" },
  { id: "music", label: "音乐与音效", hint: "用音乐 / 音效模型生成配乐素材" },
  { id: "separate", label: "人声伴奏分离", hint: "把一段音频拆成人声 / 伴奏（或更多轨），逐轨试听下载" },
  { id: "video", label: "视频字幕配音", hint: "视频自动出字幕；可选多语言翻译 + 配音合成，导出成品或 SRT" },
  { id: "roster", label: "角色与音色", hint: "角色音色库（联动短剧分镜板）与本地 Breeze / ComfyUI 服务" },
];

/** base64 音频 → blob URL（preview 模式的试听产物）。 */
function b64ToUrl(b64: string, mime: string): string {
  const bytes = Uint8Array.from(atob(b64), char => char.charCodeAt(0));
  return URL.createObjectURL(new Blob([bytes], { type: mime || "audio/wav" }));
}

export function VoiceWorkspace({ onClose, onOpenResources }: { onClose: () => void; onOpenResources?: (tab?: string) => void }) {
  const confirmAction = useConfirm();
  const [characters, setCharacters] = useState<api.Character[]>([]);
  const [activeId, setActiveId] = useState("");
  const [voices, setVoices] = useState<api.Voice[]>([]);
  const [allVoices, setAllVoices] = useState<Array<api.Voice & { characterName: string }>>([]);
  const [newName, setNewName] = useState("");
  const [voiceName, setVoiceName] = useState("");
  const [designText, setDesignText] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);

  const [service, setService] = useState<api.AudioServiceConfig | null>(null);
  const [provider, setProvider] = useState<"breeze" | "comfyui">("comfyui");
  const [baseUrl, setBaseUrl] = useState("http://127.0.0.1:7861");
  const breezeUrlRef = useRef<HTMLInputElement>(null);
  const [probe, setProbe] = useState<api.AudioServiceProbe | null>(null);
  const [probeBusy, setProbeBusy] = useState(false);
  const [genText, setGenText] = useState("");
  const [genBusy, setGenBusy] = useState(false);
  const [refVoiceId, setRefVoiceId] = useState("");
  const [workflowText, setWorkflowText] = useState("");
  const [exposed, setExposed] = useState<api.ExposedField[]>([]);
  const [selectedNode, setSelectedNode] = useState("");
  // 资源中心复用：角色库的图当定妆参考，声音库的音频当参考音色
  const [refPick, setRefPick] = useState("");
  const [refPickName, setRefPickName] = useState("");
  const [voicePick, setVoicePick] = useState("");
  const [voicePickName, setVoicePickName] = useState("");
  const [importRefText, setImportRefText] = useState("");
  const [catalogBusy, setCatalogBusy] = useState(false);
  // 音频后端（Aixora）：配音/音乐/ASR 由它在 7899 跑，这里只管探活与启停。
  const [audio, setAudio] = useState<api.AudioBackend | null>(null);
  const [audioBusy, setAudioBusy] = useState(false);
  // 任务导航：Aixora 式的任务菜单。
  const [tab, setTab] = useState<AudioTab>("speech");
  // 音频工作台模型：已装清单一次拉全，按任务分拣。
  const [installedModels, setInstalledModels] = useState<api.AudioCatalogEntry[]>([]);
  const [wbModel, setWbModel] = useState("");
  const [wbRef, setWbRef] = useState("");
  const [wbRefText, setWbRefText] = useState("");
  const [wbLoading, setWbLoading] = useState(false);
  // 语音合成：逐句生成（preview，不落库），结果即试听即下载。
  const [dubText, setDubText] = useState("");
  const [dubVoiceId, setDubVoiceId] = useState("");
  const [dubBusy, setDubBusy] = useState(false);
  const [dubNote, setDubNote] = useState("");
  const [dubResults, setDubResults] = useState<Array<{ line: string; url: string; mime: string; b64: string }>>([]);
  // 存为角色音色（生成结果入库，供分镜板选用）。
  const [saveCharId, setSaveCharId] = useState("");
  const [saveName, setSaveName] = useState("");
  const [saveBusy, setSaveBusy] = useState(false);
  // 实时试听：一条共享音频通道，同一时刻只播一条；playingId 记录正在播的是谁。
  const [playingId, setPlayingId] = useState<string | null>(null);
  const playerRef = useRef<HTMLAudioElement | null>(null);
  const togglePlay = (id: string, url: string) => {
    const cur = playerRef.current;
    if (cur && playingId === id) {
      cur.pause();
      playerRef.current = null;
      setPlayingId(null);
      return;
    }
    if (cur) { cur.pause(); playerRef.current = null; }
    const el = new Audio(url);
    el.onended = () => {
      if (playerRef.current === el) { playerRef.current = null; setPlayingId((v) => (v === id ? null : v)); }
    };
    playerRef.current = el;
    setPlayingId(id);
    void el.play().catch(() => {
      if (playerRef.current === el) { playerRef.current = null; setPlayingId((v) => (v === id ? null : v)); }
    });
  };
  // 当前参考选中的音频 URL（voice: → 库内音色文件；catalog: → 声音库文件）；没有参考返回空。
  const refPreview = (): { id: string; url: string } | null => {
    if (wbRef.startsWith("voice:")) {
      const v = allVoices.find((x) => `voice:${x.id}` === wbRef);
      if (v) return { id: `ref:${v.id}`, url: v.url };
    } else if (wbRef.startsWith("catalog:")) {
      const rel = wbRef.slice("catalog:".length);
      return { id: `ref:catalog:${rel}`, url: `/api/catalog/file?category=${encodeURIComponent("voices")}&path=${encodeURIComponent(rel)}` };
    }
    return null;
  };
  // 音乐与音效。
  const [musicTask, setMusicTask] = useState<"music" | "sfx">("music");
  const [musicText, setMusicText] = useState("");
  const [musicBusy, setMusicBusy] = useState(false);
  const [musicNote, setMusicNote] = useState("");
  const [musicResult, setMusicResult] = useState<{ url: string; mime: string } | null>(null);
  // 人声 / 伴奏分离。
  const sepFileRef = useRef<HTMLInputElement>(null);
  const [sepBusy, setSepBusy] = useState(false);
  const [sepNote, setSepNote] = useState("");
  const [sepStems, setSepStems] = useState<Array<{ name: string; url: string; mime: string; bytes: number }>>([]);
  // 视频字幕 / 翻译配音。
  const [vidScenario, setVidScenario] = useState<"subtitles" | "dubbing">("dubbing");
  const vidFileRef = useRef<HTMLInputElement>(null);
  const [vidBusy, setVidBusy] = useState(false);
  const [vidNote, setVidNote] = useState("");
  const [vidProjects, setVidProjects] = useState<api.ScenarioProject[]>([]);
  const [vidActiveId, setVidActiveId] = useState("");
  const [vidCaps, setVidCaps] = useState<api.ScenarioCapabilities | null>(null);
  const [vidSegDraft, setVidSegDraft] = useState<api.ScenarioSegment[]>([]);

  const active = characters.find(item => item.id === activeId) ?? null;
  const ttsModels = installedModels.filter(item => item.task === "tts");
  const musicModels = installedModels.filter(item => item.task === "music" || item.task === "sfx");

  const loadCharacters = async (keep?: string) => {
    try {
      const { characters: list } = await api.fetchCharacters();
      setCharacters(list);
      const next = keep ?? activeId ?? list[0]?.id ?? "";
      const resolved = list.some(item => item.id === next) ? next : list[0]?.id ?? "";
      setActiveId(resolved);
      setSaveCharId(current => (list.some(item => item.id === current) ? current : resolved));
      const stored = list.find(item => item.id === resolved)?.refPath ?? "";
      setRefPick(stored);
      setRefPickName(stored ? stored.split("/").pop()!.replace(/\.[^.]+$/, "") : "");
    } catch (cause) {
      setError((cause as Error).message);
    }
  };

  const loadAllVoices = () => {
    api.fetchAllVoices().then(({ voices: list }) => setAllVoices(list)).catch(() => undefined);
  };

  useEffect(() => {
    void loadCharacters();
    loadAllVoices();
    api.fetchAudioService().then(config => {
      setService(config);
      setExposed(config.exposed);
      setProvider(config.provider === "breeze" ? "breeze" : "comfyui");
      if (config.baseUrl) setBaseUrl(config.baseUrl);
      if (config.nodes[0]) setSelectedNode(config.nodes[0].nodeId);
    }).catch(cause => setError((cause as Error).message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    let cancelled = false;
    const load = () => {
      void api.fetchAudioBackend()
        .then(next => { if (!cancelled) setAudio(next); })
        .catch(() => undefined);
    };
    load();
    const timer = window.setInterval(load, 5_000);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, []);

  // 工作台一在线就取一次已装清单（一次拉全，TTS / 音乐 / 音效按任务分拣）；装了新模型刷新页面即可。
  useEffect(() => {
    if (!audio?.online || installedModels.length > 0) return;
    api.fetchAudioCatalog()
      .then(({ models }) => {
        const installed = models.filter(item => item.installed);
        setInstalledModels(installed);
        setWbModel(current => current || installed.find(item => item.task === "tts")?.id || "");
      })
      .catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [audio?.online]);

  useEffect(() => {
    if (!activeId) { setVoices([]); return; }
    api.fetchVoices(activeId).then(({ voices: list }) => setVoices(list)).catch(cause => setError((cause as Error).message));
  }, [activeId]);

  // 语音合成页的参考音色默认值：优先挑带原话的（克隆模型必须与音频一致），其次第一条。
  useEffect(() => {
    setDubVoiceId(current => {
      if (allVoices.some(item => item.id === current)) return current;
      return allVoices.find(item => item.refText?.trim())?.id ?? "";
    });
  }, [allVoices]);

  const addCharacter = async () => {
    const name = newName.trim();
    if (!name) return;
    setBusy(true); setError("");
    try {
      const { character } = await api.createCharacter(name);
      setNewName("");
      await loadCharacters(character.id);
      setMessage(`已创建角色「${character.name}」`);
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const saveReference = async () => {
    if (!active) return;
    setCatalogBusy(true); setError(""); setMessage("");
    try {
      await api.updateCharacter(active.id, { refPath: refPick, refCategory: "characters" });
      await loadCharacters(active.id);
      setMessage(refPick ? `已把「${refPick.split("/").pop()}」设为定妆参考图，生成镜头时会一起带上` : "已清掉定妆参考图");
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setCatalogBusy(false);
    }
  };

  const importCatalogVoice = async () => {
    if (!active || !voicePick) return;
    setCatalogBusy(true); setError(""); setMessage("");
    try {
      const { voice, bytes } = await api.attachVoiceFromCatalog({
        characterId: active.id,
        relativePath: voicePick,
        category: "voices",
        refText: importRefText,
      });
      setVoicePick(""); setImportRefText("");
      const { voices: list } = await api.fetchVoices(active.id);
      setVoices(list);
      await loadCharacters(active.id);
      loadAllVoices();
      setMessage(`已从声音库导入音色「${voice.name}」（${Math.round(bytes / 1024)} KB）`);
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setCatalogBusy(false);
    }
  };

  const removeCharacter = async () => {
    if (!active) return;
    if (
      !(await confirmAction({
        title: `删除角色「${active.name}」？`,
        body: "这个角色名下的所有音色（含从声音库导入的）都会一起删掉，删完无法恢复。",
        confirmText: "删除",
        danger: true,
      }))
    ) {
      return;
    }
    setBusy(true);
    try {
      await api.deleteCharacter(active.id);
      await loadCharacters("");
      setMessage("角色已删除");
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const pickFile = async (file: File | undefined) => {
    if (!file || !activeId) return;
    setBusy(true); setError(""); setMessage("");
    try {
      const dataBase64 = await api.readFileAsBase64(file);
      const { voice } = await api.uploadVoice({
        characterId: activeId,
        name: voiceName.trim() || file.name.replace(/\.[^.]+$/, ""),
        dataBase64,
        mime: file.type || "audio/mpeg",
        designText,
      });
      setVoiceName("");
      const { voices: list } = await api.fetchVoices(activeId);
      setVoices(list);
      await loadCharacters(activeId);
      loadAllVoices();
      setMessage(`已绑定音色「${voice.name}」，可以试听`);
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  /** 本地 Breeze：设计说明当音色指令，生成并直接落库为当前角色音色（需先选角色）。 */
  const runGenerate = async () => {
    if (!activeId || !genText.trim()) return;
    setGenBusy(true); setError(""); setMessage("");
    try {
      const result = await api.generateVoice({
        characterId: activeId,
        text: genText.trim(),
        designText: designText.trim() || undefined,
        refVoiceId: refVoiceId || undefined,
      });
      const { voices: list } = await api.fetchVoices(activeId);
      setVoices(list);
      await loadCharacters(activeId);
      loadAllVoices();
      setMessage(`已生成音色「${result.voice.name}」（${result.applied.join(" · ")}，${Math.round(result.bytes / 1024)}KB），可以试听`);
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setGenBusy(false);
    }
  };

  const removeVoice = async (id: string) => {
    try {
      await api.deleteVoice(id);
      if (activeId) {
        const { voices: list } = await api.fetchVoices(activeId);
        setVoices(list);
        await loadCharacters(activeId);
      }
      loadAllVoices();
    } catch (cause) {
      setError((cause as Error).message);
    }
  };

  /** 语音合成：逐句生成（preview，不落库），无角色直出；参考音色可跨角色或走素材中心声音库。 */
  const runDubBatch = async () => {
    if (dubBusy) return;
    const lines = dubText.split("\n").map(line => line.trim()).filter(Boolean);
    if (lines.length === 0) { setError("每行写一句台词，再来点「生成」。"); return; }
    setDubBusy(true); setError(""); setMessage(""); setDubNote("");
    const collected: Array<{ line: string; url: string; mime: string; b64: string }> = [];
    try {
      for (const [index, line] of lines.entries()) {
        setDubNote(`第 ${index + 1}/${lines.length} 句：正在排队…`);
        // 参考音：全库任一音色，或素材中心声音库；缺库内原话时用用户补的参考原话。
        const selectedVoice = wbRef.startsWith("voice:") ? allVoices.find(item => `voice:${item.id}` === wbRef) : undefined;
        const missingText = Boolean(wbRef.startsWith("voice:")) && !(selectedVoice?.refText ?? "").trim();
        const refVoice = wbRef.startsWith("voice:") ? { refVoiceId: wbRef.slice("voice:".length) } : {};
        const refCatalog = wbRef.startsWith("catalog:")
          ? { refCatalogPath: wbRef.slice("catalog:".length), refCatalogText: wbRefText.trim() }
          : missingText
            ? { refCatalogText: wbRefText.trim() || undefined }
            : {};
        const { jobId } = await api.startWorkbenchVoice({
          text: line,
          model: wbModel || undefined,
          ...refVoice,
          ...refCatalog,
          preview: true,
        });
        const deadline = Date.now() + 600_000;
        let done = false;
        while (Date.now() < deadline && !done) {
          await new Promise(resolve => window.setTimeout(resolve, 1500));
          const job = await api.pollWorkbenchVoice(jobId);
          if (job.message) setDubNote(`第 ${index + 1}/${lines.length} 句：${job.message}`);
          if (job.status === "done" && job.audioB64) {
            const mime = job.mime ?? "audio/wav";
            collected.push({ line, url: b64ToUrl(job.audioB64, mime), mime, b64: job.audioB64 });
            setDubResults([...collected]);
            done = true;
          } else if (job.status === "done") {
            throw new Error("任务完成了但没拿到音频。");
          } else if (job.status === "error") {
            throw new Error(job.error || "音频工作台任务失败。");
          }
        }
        if (!done) throw new Error("等了 10 分钟还没合成完，先放弃；第一次用新模型要装载，可以再试一次。");
      }
      setDubNote(`已合成 ${collected.length} 句：点播放试听，点「下载」存 wav。`);
      setMessage("生成即下载；想给短剧的角色配音，就在下面选个角色点「存为角色音色」。");
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setDubBusy(false);
    }
  };

  /** 把某条生成结果存成角色音色（入库，分镜板配音可选）。直接用 job 回传的 base64，不绕 blob。 */
  const saveResultToCharacter = async (item: { line: string; mime: string; b64: string }) => {
    if (!saveCharId) { setError("先选一个要存入的角色（或新建一个）。"); return; }
    setSaveBusy(true); setError(""); setMessage("");
    try {
      const { voice } = await api.uploadVoice({
        characterId: saveCharId,
        name: saveName.trim() || `合成音色 ${new Date().toLocaleTimeString()}`,
        dataBase64: `data:${item.mime || "audio/wav"};base64,${item.b64}`,
        mime: item.mime || "audio/wav",
        designText: `语音合成 · ${wbModel || "自动挑选的模型"}`,
      });
      setSaveName("");
      loadAllVoices();
      await loadCharacters(saveCharId);
      setMessage(`已存为角色音色「${voice.name}」，分镜板配音下拉里就能选到。`);
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setSaveBusy(false);
    }
  };

  /** 音乐与音效：走音频工作台的 music / sfx 任务模型，preview 试听不落库。 */
  const runMusicGenerate = async () => {
    if (musicBusy) return;
    if (!musicText.trim()) { setError("写几句想要的音乐或音效，比如「雨夜巷口，低音鼓点，紧张」。"); return; }
    setMusicBusy(true); setError(""); setMessage(""); setMusicNote("已提交，正在排队…"); setMusicResult(null);
    try {
      const model = musicModels.find(item => item.task === musicTask);
      const { jobId } = await api.startWorkbenchVoice({
        text: musicText.trim(),
        model: model?.id || undefined,
        task: musicTask,
        preview: true,
      });
      const deadline = Date.now() + 600_000;
      while (Date.now() < deadline) {
        await new Promise(resolve => window.setTimeout(resolve, 1500));
        const job = await api.pollWorkbenchVoice(jobId);
        if (job.message) setMusicNote(job.message);
        if (job.status === "done" && job.audioB64) {
          const mime = job.mime ?? "audio/wav";
          setMusicResult({ url: b64ToUrl(job.audioB64, mime), mime });
          setMusicNote("已生成，点播放试听。");
          return;
        }
        if (job.status === "done") throw new Error("任务完成了但没拿到音频。");
        if (job.status === "error") throw new Error(job.error || "音频工作台任务失败。");
      }
      throw new Error("等了 10 分钟还没生成完，先放弃。");
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setMusicBusy(false);
    }
  };

  /** 人声 / 伴奏分离：上传一段音频 → Aixora separation 模型拆轨 → 逐轨试听下载。 */
  const runSeparateAction = async () => {
    if (sepBusy) return;
    const file = sepFileRef.current?.files?.[0];
    if (!file) { setError("先选一段要分离的音频（wav / mp3 / flac…）。"); return; }
    setSepBusy(true); setError(""); setMessage(""); setSepNote("读取文件中…"); setSepStems([]);
    try {
      const dataUrl = await api.readFileAsBase64(file);
      const audioB64 = dataUrl.slice(dataUrl.indexOf(",") + 1);
      const { jobId } = await api.startSeparate({
        audioB64,
        mime: file.type || "audio/wav",
        fileName: file.name,
      });
      const deadline = Date.now() + 600_000;
      for (;;) {
        await new Promise(resolve => window.setTimeout(resolve, 1500));
        const job = await api.pollSeparate(jobId);
        if (job.message) setSepNote(job.message);
        if (job.status === "done" && job.stems) {
          setSepStems(job.stems.map(stem => ({ ...stem, url: b64ToUrl(stem.b64, stem.mime) })));
          setSepNote(`已分离出 ${job.stems.length} 条音轨，点播放试听。`);
          return;
        }
        if (job.status === "done") throw new Error("分离完成了但没拿到音轨。");
        if (job.status === "error") throw new Error(job.error || "分离失败。");
        if (Date.now() > deadline) throw new Error("等了 10 分钟还没分离完，先放弃。");
      }
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setSepBusy(false);
      if (sepFileRef.current) sepFileRef.current.value = "";
    }
  };

  // ---- 视频字幕 / 翻译配音（Aixora scenario 代理） ----
  const vidActive = vidProjects.find(item => item.id === vidActiveId) ?? null;

  const loadVideoProjects = async (keep?: string) => {
    try {
      const { projects } = await api.fetchVideoProjects();
      setVidProjects(projects);
      const next = keep ?? vidActiveId;
      const resolved = projects.some(item => item.id === next) ? next : projects[0]?.id ?? "";
      setVidActiveId(resolved);
      const active = projects.find(item => item.id === resolved);
      if (active) setVidSegDraft(active.segments ?? []);
    } catch {
      // 音频后端没起或 scenario 不可用时静默：页面上有在线提示。
    }
  };

  useEffect(() => {
    if (!audio?.online) return;
    api.fetchVideoCapabilities().then(setVidCaps).catch(() => undefined);
    void loadVideoProjects();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [audio?.online]);

  /** 提交一条流水线任务并轮询到终态，然后刷新项目。 */
  const runVideoAction = async (action: string, options?: Record<string, unknown>) => {
    if (!vidActive) return;
    setVidBusy(true); setError(""); setMessage("");
    try {
      const { id } = await api.submitVideoAction(vidActive.id, { action, revision: vidActive.revision, options });
      setVidNote("任务已提交…");
      const deadline = Date.now() + 600_000;
      for (;;) {
        await new Promise(resolve => window.setTimeout(resolve, 1500));
        const job = await api.fetchVideoJob(id);
        const stage = job.stage ? `${job.stage} ` : "";
        setVidNote(`${stage}${job.message ?? ""}${typeof job.progress === "number" ? ` ${Math.round(job.progress * 100)}%` : ""}`.trim() || "处理中…");
        if (job.status === "done") break;
        if (job.status === "error") throw new Error(job.message || "任务失败。");
        if (job.status === "cancelled") throw new Error("任务被取消了。");
        if (Date.now() > deadline) throw new Error("等了 10 分钟还没完成，先放弃。");
      }
      const fresh = await api.fetchVideoProjects();
      setVidProjects(fresh.projects);
      const active = fresh.projects.find(item => item.id === vidActive.id) ?? null;
      setVidSegDraft(active?.segments ?? []);
      setVidNote("");
      setMessage("这一步完成了，可以继续下一步。");
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setVidBusy(false);
    }
  };

  /** PATCH 项目（segments 编辑 / 模型选择 / 确认状态），带 revision 乐观锁。 */
  const patchVideo = async (changes: Record<string, unknown>) => {
    if (!vidActive) return;
    try {
      const fresh = await api.patchVideoProject(vidActive.id, { ...changes, revision: vidActive.revision });
      setVidProjects(prev => prev.map(item => (item.id === fresh.id ? fresh : item)));
      setVidSegDraft(fresh.segments ?? []);
    } catch (cause) {
      setError((cause as Error).message);
    }
  };

  /** 新建视频项目：文件读 base64 → 服务端拼 multipart → Aixora probe 音轨后建项目。 */
  const createVideo = async () => {
    const file = vidFileRef.current?.files?.[0];
    if (!file) { setError("先选一个带声音的视频或音频文件。"); return; }
    setVidBusy(true); setError(""); setMessage(""); setVidNote("上传中，按文件大小可能要一会儿…");
    try {
      const dataUrl = await api.readFileAsBase64(file);
      const fileB64 = dataUrl.slice(dataUrl.indexOf(",") + 1);
      const project = await api.createVideoProject({
        fileB64,
        fileMime: file.type || "video/mp4",
        fileName: file.name,
        name: file.name.replace(/\.[^.]+$/, ""),
        scenario: vidScenario,
      });
      await loadVideoProjects(project.id);
      setVidNote("");
      setMessage(`已建项目「${project.name}」，点「识别字幕」开始。`);
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setVidBusy(false);
      if (vidFileRef.current) vidFileRef.current.value = "";
    }
  };

  /** segments 文本/译文编辑：本地 draft，失焦一次性 PATCH。 */
  const patchSegmentField = (index: number, field: "text" | "translation", value: string) => {
    setVidSegDraft(prev => prev.map((seg, i) => (i === index ? { ...seg, [field]: value } : seg)));
  };

  const commitSegments = () => {
    if (!vidActive) return;
    void patchVideo({ segments: vidSegDraft.map(seg => ({
      start: seg.start, end: seg.end, text: seg.text, translation: seg.translation ?? "", speed: seg.speed ?? 1,
    })) });
  };

  /** 手动加载 / 卸载工作台模型：提前热身省第一次干等；不点加载也行，提交任务时会自动装载。 */
  const runWbLoad = async () => {
    if (!wbModel || wbLoading) return;
    setWbLoading(true); setError(""); setMessage("");
    try {
      const result = await api.loadAudioModel(wbModel);
      setMessage(result.message || `已加载 ${wbModel}。`);
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setWbLoading(false);
    }
  };

  const runWbUnload = async () => {
    if (wbLoading) return;
    setWbLoading(true); setError(""); setMessage("");
    try {
      const result = await api.unloadAudioModel();
      setMessage(result.message || "已卸载。");
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setWbLoading(false);
    }
  };

  const parseWorkflow = async () => {
    setBusy(true); setError(""); setMessage("");
    try {
      const { nodes } = await api.parseAudioWorkflow(workflowText);
      setService(prev => prev ? { ...prev, nodes } : {
        configured: false, provider: "comfyui", enabled: false, baseUrl, exposed: [], nodes, updatedAt: null,
      });
      setSelectedNode(nodes[0]?.nodeId ?? "");
      setMessage(`解析到 ${nodes.length} 个可暴露节点，勾选要用的字段`);
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const toggleField = (nodeId: string, field: string) => {
    setExposed(prev => {
      const exists = prev.some(item => item.nodeId === nodeId && item.field === field);
      if (exists) return prev.filter(item => !(item.nodeId === nodeId && item.field === field));
      return [...prev, { nodeId, field, alias: field, positive: false }];
    });
  };

  const patchExposed = (nodeId: string, field: string, patch: Partial<api.ExposedField>) => {
    setExposed(prev => prev.map(item => (item.nodeId === nodeId && item.field === field ? { ...item, ...patch } : item)));
  };

  const saveService = async () => {
    setBusy(true); setError(""); setMessage("");
    try {
      const config = await api.saveAudioService({ workflowApi: workflowText, exposed, enabled: true });
      setService(config);
      setProvider("comfyui");
      setMessage("音频服务已保存并启用（ComfyUI 工作流）");
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const saveBreeze = async () => {
    if (breezeUrlRef.current && !breezeUrlRef.current.checkValidity()) {
      setFieldInvalid(breezeUrlRef.current, true);
      return;
    }
    setBusy(true); setError(""); setMessage("");
    try {
      const config = await api.saveAudioService({ provider: "breeze", baseUrl, enabled: true });
      setService(config);
      setProvider("breeze");
      setMessage(`本地 Breeze 服务已启用（${config.baseUrl}）`);
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const runProbe = async () => {
    setProbeBusy(true);
    try {
      setProbe(await api.probeAudioService());
    } catch (cause) {
      setProbe({ ok: false, provider, detail: (cause as Error).message });
    } finally {
      setProbeBusy(false);
    }
  };

  const clearService = async () => {
    try {
      const config = await api.clearAudioService();
      setService(config);
      setExposed([]);
      setWorkflowText("");
      setMessage("已清除音频服务配置");
    } catch (cause) {
      setError((cause as Error).message);
    }
  };

  const toggleAudioBackend = async () => {
    if (!audio || audioBusy) return;
    setAudioBusy(true); setError("");
    try {
      if (audio.online) {
        await api.stopAudioBackend();
        setMessage("音频后端已停止");
      } else {
        await api.startAudioBackend();
        setMessage("音频后端启动中，第一次要 20 秒左右（要装模型的话更久）");
      }
      setAudio(await api.fetchAudioBackend());
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setAudioBusy(false);
    }
  };

  const toggleAudioAutostart = async () => {
    if (!audio || audioBusy) return;
    setAudioBusy(true);
    try {
      const next = await api.setAudioAutostart(!audio.autoStart);
      setAudio({ ...audio, autoStart: next.autoStart });
      setMessage(next.autoStart ? "已设为随应用自动启动音频后端" : "已关掉自动启动");
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setAudioBusy(false);
    }
  };

  const nodes = service?.nodes ?? [];
  const currentNode = nodes.find(node => node.nodeId === selectedNode) ?? nodes[0] ?? null;

  // 选中参考（跨角色音色或声音库音频）缺原话时要补：克隆模型必须拿到与音频一致的文本。
  const refNeedsText = (() => {
    if (!wbRef) return false;
    if (wbRef.startsWith("catalog:")) return true;
    if (wbRef.startsWith("voice:")) {
      const selected = allVoices.find(item => `voice:${item.id}` === wbRef);
      return !(selected?.refText ?? "").trim();
    }
    return false;
  })();

  // 音色列表（角色页 / 参考页共用）：onUse 提供「设为参考」入口。
  const renderVoiceList = (onUse?: (voice: api.Voice) => void) => (
    <div className="dg-voice-list">
      {voices.map(voice => (
        <article key={voice.id} className="dg-voice-item">
          <header>
            <strong>{voice.name}</strong>
            <small>{voice.kind === "upload" ? "上传" : "生成"} · {new Date(voice.createdAt).toLocaleString()}</small>
            <button
              type="button"
              onClick={() => togglePlay(voice.id, voice.url)}
              title={playingId === voice.id ? "暂停试听" : "实时播放这条音色"}
              aria-label={`播放音色 ${voice.name}`}
              aria-pressed={playingId === voice.id}
            >
              {playingId === voice.id ? <Pause size={14} /> : <Play size={14} />}
              {playingId === voice.id ? "暂停" : "播放"}
            </button>
            {onUse && (
              <button type="button" onClick={() => onUse(voice)} title="拿这条音色当克隆参考">
                <Waves size={14} /> 设为参考
              </button>
            )}
            <button type="button" onClick={() => void removeVoice(voice.id)} title="删除音色">
              <Trash2 size={14} />
            </button>
          </header>
          <audio controls src={voice.url} preload="none" />
          {voice.designText && <p className="dg-hint">{voice.designText}</p>}
        </article>
      ))}
      {activeId && voices.length === 0 && <p className="dg-hint">这个角色还没有音色。</p>}
    </div>
  );

  const activeTabHint = AUDIO_TABS.find(item => item.id === tab)?.hint ?? "";

  return (
    <WorkspacePage
      title="音频工作台"
      subtitle="语音合成 · 音乐音效 · 人声分离 · 视频字幕配音 · 满意了存为角色音色给短剧用（本地自用，全部解锁）"
      onClose={onClose}
    >
      <div className="dg-voice-container">
      {error && <p className="dg-error">{error}</p>}
      {message && <p className="dg-hint">{message}</p>}

      {/* 音频后端：配音/音乐/ASR 的发动机。离线时只有配音生成用不了，角色与音色卡照旧可管。 */}
      <div className="dg-audio-backend">
        <span className={`dg-audio-dot ${audio?.online ? "is-on" : ""}`} aria-hidden="true" />
        <strong>音频后端</strong>
        <span className="dg-audio-state">
          {!audio ? "检测中…" : audio.online ? "在线" : audio.running ? "启动中…" : "离线"}
        </span>
        {audio?.hardware?.name && <span className="dg-audio-meta">{audio.hardware.name}{typeof audio.hardware.vram_gb === "number" ? ` · ${audio.hardware.vram_gb} GB` : ""}</span>}
        {audio?.version && <span className="dg-audio-meta">v{audio.version}</span>}
        {audio && !audio.installed && <span className="dg-audio-meta">没找到 Aixora-Studio（{audio.dir}）</span>}
        <span className="dg-audio-spacer" />
        {audio?.installed && (
          <button type="button" className="dg-btn" onClick={() => void toggleAudioBackend()} disabled={audioBusy}>
            {audioBusy ? "处理中…" : audio.online ? "停止音频后端" : "启动音频后端"}
          </button>
        )}
        {audio?.installed && (
          <button type="button" className="dg-btn" onClick={() => void toggleAudioAutostart()} disabled={audioBusy} aria-pressed={audio.autoStart}>
            {audio.autoStart ? "随应用启动：开" : "随应用启动：关"}
          </button>
        )}
      </div>

      {/* 任务导航：吸收 Aixora 的任务菜单，生成是主轴，不强制建角色。 */}
      <div className="dg-audio-tabs" role="tablist" aria-label="音频任务">
        {AUDIO_TABS.map(item => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={tab === item.id}
            className={tab === item.id ? "is-active" : ""}
            onClick={() => setTab(item.id)}
          >
            {item.label}
          </button>
        ))}
      </div>
      <p className="dg-hint" style={{ marginBlockStart: 0 }}>{activeTabHint}</p>

      {/* ---- 语音合成（主任务页，Aixora 式直出） ---- */}
      {tab === "speech" && (
        <section className="dg-card" aria-label="语音合成">
          <label>
            <Sparkles size={14} /> 生成配音
            <small>每行一句，逐句生成；不用先建角色</small>
          </label>
          <textarea
            className="dg-input"
            style={{ minHeight: 110 }}
            aria-label="台词（每行一句）"
            value={dubText}
            onChange={event => setDubText(event.target.value)}
            placeholder={"每行写一句台词，例如：\n南方的雨季到了，巷口的青石板又亮了起来。\n她抬头看了看二楼的窗，没敢敲门。"}
          />

          <label style={{ marginTop: 10 }}>
            <Waves size={14} /> 参考音色（可选 · 做克隆）
            <small>选一条音色当克隆锚点，不选就用模型自带声线</small>
          </label>
          <div className="dg-inline">
            <Select
              ariaLabel="参考音色"
              value={wbRef}
              onValueChange={setWbRef}
              disabled={dubBusy}
              options={[
                { value: "", label: "不克隆（模型自带声线）" },
                ...allVoices.map(item => ({
                  value: "voice:" + item.id,
                  label:
                    (item.characterName ? item.characterName + " · " : "") +
                    item.name +
                    (item.refText?.trim() ? "" : "（缺原话）"),
                })),
                ...(voicePick
                  ? [{ value: "catalog:" + voicePick, label: "声音库 · " + (voicePickName || voicePick.split("/").pop()) }]
                  : []),
              ]}
            />
            <CatalogPicker
              category="voices"
              kinds={["audio"]}
              value={voicePick}
              valueLabel={voicePickName}
              onChange={item => {
                setVoicePick(item?.relativePath ?? "");
                setVoicePickName(item?.name ?? "");
                setWbRef(item ? `catalog:${item.relativePath}` : "");
              }}
              label="从声音库挑一条"
              placeholder="素材中心「声音库」…"
              thumbnails={false}
              emptyHint="素材中心「声音库」里还没有音频，去素材中心导入后就能选。"
            />
            {(() => {
              const target = refPreview();
              return (
                <button
                  type="button"
                  onClick={() => target && togglePlay(target.id, target.url)}
                  disabled={!target}
                  title={target ? "实时试听当前选中的参考音色" : "先选一条参考音色"}
                  aria-label="试听参考音色"
                  aria-pressed={playingId !== null && playingId.startsWith("ref:")}
                >
                  {playingId !== null && playingId.startsWith("ref:") ? <Pause size={14} /> : <Play size={14} />}
                  试听
                </button>
              );
            })()}
          </div>
          {refNeedsText && (
            <input
              className="dg-input"
              style={{ marginTop: 6 }}
              value={wbRefText}
              aria-label="参考音频原话"
              onChange={event => setWbRefText(event.target.value)}
              placeholder="这条参考音频里说的原话（克隆模型必须与音频一致；留空会在克隆时自动识别）"
            />
          )}

          <label style={{ marginTop: 10 }}>
            <Music size={14} /> 模型
            <small>选一个已装的 TTS 模型，可以先「加载」再生成，也可以直接生成（会自动装载）</small>
          </label>
          <div className="dg-inline">
            <Select
              ariaLabel="语音合成模型"
              value={wbModel}
              onValueChange={setWbModel}
              disabled={dubBusy || ttsModels.length === 0}
              options={
                ttsModels.length === 0
                  ? [{ value: "", label: "没装 TTS 模型" }]
                  : ttsModels.map(item => ({ value: item.id, label: item.label || item.id }))
              }
            />
            {audio?.online && (
              <>
                <button type="button" onClick={() => void runWbLoad()} disabled={wbLoading || !wbModel} title="提前把模型装进显存，第一次生成不用干等">
                  {wbLoading ? "加载中…" : "加载"}
                </button>
                <button type="button" onClick={() => void runWbUnload()} disabled={wbLoading} title="把当前模型从显存里卸下来，给 ComfyUI 腾地方">
                  卸载
                </button>
              </>
            )}
            {audio?.serverModel && <span className="dg-hint" title={audio.serverText ?? undefined}>已加载：{audio.serverModel}</span>}
            {!audio?.serverModel && audio?.online && <span className="dg-hint">不点加载也行：生成时会自动装载</span>}
          </div>

          <div className="dg-inline" style={{ marginTop: 10 }}>
            <button
              type="button"
              onClick={() => void runDubBatch()}
              disabled={dubBusy || !audio?.online || ttsModels.length === 0 || !dubText.trim()}
            >
              <Sparkles size={14} /> {dubBusy ? "合成中…" : "生成"}
            </button>
            {dubResults.length > 0 && (
              <button type="button" onClick={() => { setDubResults([]); setDubNote(""); }} disabled={dubBusy}>
                清空结果
              </button>
            )}
            {dubNote && <span className="dg-hint">{dubNote}</span>}
          </div>
          {!audio?.online && <p className="dg-hint">音频工作台离线：点上方「启动音频后端」，第一次要二十秒左右。</p>}

          {dubResults.length > 0 && (
            <div className="dg-dub-list">
              {dubResults.map((item, index) => (
                <div key={`${index}-${item.line}`} className="dg-dub-row">
                  <span>{index + 1}. {item.line}</span>
                  <audio controls src={item.url} preload="none" />
                  <a className="dg-hint" href={item.url} download={`daguahub-${index + 1}.wav`}>
                    <Download size={14} /> 下载
                  </a>
                  <button type="button" onClick={() => void saveResultToCharacter(item)} disabled={saveBusy} title="存进角色音色库，分镜板配音就能选">
                    <Save size={14} /> 存为角色音色
                  </button>
                </div>
              ))}
              {dubResults.length > 0 && (
                <div className="dg-inline" style={{ marginBlockStart: 10 }}>
                  <span className="dg-hint">存入角色</span>
                  <Select
                    ariaLabel="存入角色"
                    value={saveCharId}
                    onValueChange={setSaveCharId}
                    disabled={saveBusy}
                    options={
                      characters.length === 0
                        ? [{ value: "", label: "先建一个角色" }]
                        : characters.map(item => ({ value: item.id, label: item.name }))
                    }
                  />
                  <input value={saveName} aria-label="音色名（可选）" onChange={event => setSaveName(event.target.value)} placeholder="音色名（留空自动起）" style={{ inlineSize: 180 }} />
                  <input
                    value={newName}
                    aria-label="新角色名"
                    onChange={event => setNewName(event.target.value)}
                    onKeyDown={event => { if (isPlainEnter(event)) void addCharacter(); }}
                    placeholder="或新建角色"
                    style={{ inlineSize: 140 }}
                  />
                  <button type="button" onClick={() => void addCharacter()} disabled={busy || !newName.trim()}>
                    <Plus size={14} /> 新建
                  </button>
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {/* ---- 音乐与音效 ---- */}
      {tab === "music" && (
        <section className="dg-card" aria-label="音乐与音效">
          <label>
            <Music size={14} /> 生成配乐素材
            <small>用音乐 / 音效模型出一段，试听下载不落库</small>
          </label>
          <div className="dg-inline">
            <button
              type="button"
              className={musicTask === "music" ? "is-on" : ""}
              onClick={() => setMusicTask("music")}
              aria-pressed={musicTask === "music"}
            >
              音乐
            </button>
            <button
              type="button"
              className={musicTask === "sfx" ? "is-on" : ""}
              onClick={() => setMusicTask("sfx")}
              aria-pressed={musicTask === "sfx"}
            >
              音效
            </button>
            <span className="dg-hint">
              {musicModels.filter(item => item.task === musicTask).length > 0
                ? `${musicModels.filter(item => item.task === musicTask).length} 个已装模型`
                : "这一类还没装模型"}
            </span>
          </div>
          {musicModels.filter(item => item.task === musicTask).length === 0 ? (
            <div className="dg-inline">
              <p className="dg-hint" style={{ margin: 0 }}>
                {musicTask === "music"
                  ? "音乐模型一个都没装：去模型中心的「音乐」分类挑一个装上（比如 ACE-Step 或 Stable Audio），装完回来这里就能生成。"
                  : "音效模型一个都没装：去模型中心的「音乐」分类（部分音效模型在「工具」）挑一个装上。"}
              </p>
              {onOpenResources && (
                <button type="button" onClick={() => onOpenResources(musicTask === "music" ? "音乐" : "工具")}>
                  <FolderOpen size={14} /> 去模型中心装
                </button>
              )}
            </div>
          ) : (
            <>
              <textarea
                className="dg-input"
                style={{ minHeight: 90 }}
                aria-label="音乐或音效描述"
                value={musicText}
                onChange={event => setMusicText(event.target.value)}
                placeholder="想要什么样的：例如「雨夜巷口，低音鼓点渐强，紧张压抑」或「木门吱呀一声推开」"
              />
              <div className="dg-inline">
                <button
                  type="button"
                  onClick={() => void runMusicGenerate()}
                  disabled={musicBusy || !audio?.online || !musicText.trim()}
                >
                  <Sparkles size={14} /> {musicBusy ? "生成中…" : "生成试听"}
                </button>
                {musicNote && <span className="dg-hint">{musicNote}</span>}
              </div>
              {musicResult && (
                <div className="dg-dub-row">
                  <audio controls src={musicResult.url} preload="none" />
                  <a className="dg-hint" href={musicResult.url} download={`daguahub-${musicTask}-${Date.now()}.wav`}>
                    <Download size={14} /> 下载
                  </a>
                </div>
              )}
              {!audio?.online && <p className="dg-hint">音频工作台离线：点上方「启动音频后端」。</p>}
            </>
          )}
        </section>
      )}

      {/* ---- 人声 / 伴奏分离 ---- */}
      {tab === "separate" && (
        <section className="dg-card" aria-label="人声伴奏分离">
          <label>
            <Waves size={14} /> 人声 / 伴奏分离
            <small>拆出干净的人声轨和伴奏轨；干声可拿去当克隆参考或配乐消音</small>
          </label>
          <label className="dg-file-picker">
            <Upload size={14} />
            <span>{sepBusy ? "分离中…" : "选择音频文件"}</span>
            <input
              ref={sepFileRef}
              type="file"
              accept="audio/*"
              disabled={sepBusy}
              onChange={() => void runSeparateAction()}
            />
          </label>
          <div className="dg-inline" style={{ marginBlockStart: 8 }}>
            <button
              type="button"
              onClick={() => void runSeparateAction()}
              disabled={sepBusy || !audio?.online}
            >
              <Sparkles size={14} /> {sepBusy ? "分离中…" : "开始分离"}
            </button>
            {sepNote && <span className="dg-hint">{sepNote}</span>}
          </div>
          {!audio?.online && <p className="dg-hint">音频工作台离线：点上方「启动音频后端」。</p>}
          {sepStems.length > 0 && (
            <div className="dg-dub-list">
              {sepStems.map((stem, index) => (
                <div key={`${index}-${stem.name}`} className="dg-dub-row">
                  <span>{stem.name} · {Math.round(stem.bytes / 1024)} KB</span>
                  <audio controls src={stem.url} preload="none" />
                  <a className="dg-hint" href={stem.url} download={`daguahub-${stem.name}`}>
                    <Download size={14} /> 下载
                  </a>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* ---- 视频字幕 / 翻译配音 ---- */}
      {tab === "video" && (
        <>
          <section className="dg-card" aria-label="视频字幕配音">
            <label>
              <Captions size={14} /> 视频字幕 / 翻译配音
              <small>自动识别出字幕；配音模式再走翻译 → 配音合成 → 混音导出成品</small>
            </label>
            <div className="dg-inline">
              <button
                type="button"
                className={vidScenario === "subtitles" ? "is-on" : ""}
                onClick={() => setVidScenario("subtitles")}
                aria-pressed={vidScenario === "subtitles"}
              >
                自动字幕
              </button>
              <button
                type="button"
                className={vidScenario === "dubbing" ? "is-on" : ""}
                onClick={() => setVidScenario("dubbing")}
                aria-pressed={vidScenario === "dubbing"}
              >
                翻译配音
              </button>
              <span className="dg-hint">
                {vidScenario === "subtitles" ? "识别 → 校对 → 导出 SRT" : "识别 → 翻译 → 配音 → 混音导出"}
              </span>
            </div>
            <label className="dg-file-picker" style={{ marginBlockStart: 8 }}>
              <Upload size={14} />
              <span>{vidBusy ? "处理中…" : "选择带声音的视频或音频"}</span>
              <input
                ref={vidFileRef}
                type="file"
                accept="video/*,audio/*"
                disabled={vidBusy}
                onChange={() => undefined}
              />
            </label>
            <div className="dg-inline" style={{ marginBlockStart: 8 }}>
              <button type="button" onClick={() => void createVideo()} disabled={vidBusy || !audio?.online}>
                <Clapperboard size={14} /> {vidBusy ? "处理中…" : "新建项目"}
              </button>
              {vidProjects.length > 0 && (
                <Select
                  ariaLabel="视频项目"
                  value={vidActiveId}
                  onValueChange={value => {
                    setVidActiveId(value);
                    const found = vidProjects.find(item => item.id === value);
                    setVidSegDraft(found?.segments ?? []);
                  }}
                  options={vidProjects.map(item => ({
                    value: item.id,
                    label: item.name + " · " + (item.scenario === "dubbing" ? "翻译配音" : "自动字幕"),
                  }))}
                />
              )}
              {vidNote && <span className="dg-hint">{vidNote}</span>}
            </div>
            {!audio?.online && <p className="dg-hint">音频工作台离线：点上方「启动音频后端」。</p>}
          </section>

          {vidActive && (
            <section className="dg-card" aria-label="视频项目">
              <label>
                <Clapperboard size={14} /> {vidActive.name}
                <small>
                  {vidActive.media?.duration ? `${Math.round(vidActive.media.duration)} 秒 · ` : ""}
                  {vidActive.scenario === "dubbing" ? "翻译配音" : "自动字幕"}
                  {vidActive.confirmed_audio ? " · 已确认配音" : vidActive.confirmed_translation ? " · 已确认译文" : vidActive.confirmed_source ? " · 已确认字幕" : ""}
                </small>
              </label>

              {/* 模型选择：识别用 ASR，配音用 TTS（翻译配音模式）。改动即时 PATCH。 */}
              <div className="dg-inline">
                <span className="dg-hint">识别</span>
                <Select
                  ariaLabel="识别模型"
                  value={vidActive.asr_model ?? ""}
                  onValueChange={value => void patchVideo({ asr_model: value })}
                  disabled={vidBusy}
                  options={
                    (vidCaps?.asr_models ?? []).some(item => item.installed)
                      ? (vidCaps?.asr_models ?? [])
                          .filter(item => item.installed)
                          .map(item => ({ value: item.id, label: item.name }))
                      : [{ value: "", label: "没装识别模型（去模型中心「音频」装一个 ASR）" }]
                  }
                />
                {vidActive.scenario === "dubbing" && (
                  <>
                    <span className="dg-hint">配音</span>
                    <Select
                      ariaLabel="配音模型"
                      value={vidActive.tts_model ?? ""}
                      onValueChange={value => void patchVideo({ tts_model: value })}
                      disabled={vidBusy}
                      options={(vidCaps?.tts_models ?? [])
                        .filter(item => item.installed)
                        .map(item => ({ value: item.id, label: item.name }))}
                    />
                    {(() => {
                      const ttsEntry = vidCaps?.tts_models.find(item => item.id === vidActive.tts_model);
                      return (ttsEntry?.voices?.length ?? 0) > 0 ? (
                        <Select
                          ariaLabel="配音音色"
                          value={vidActive.tts_voice ?? ""}
                          onValueChange={value => void patchVideo({ tts_voice: value })}
                          disabled={vidBusy}
                          options={[
                            { value: "", label: "默认音色" },
                            ...(ttsEntry?.voices ?? []).map(voice => ({ value: voice, label: voice })),
                          ]}
                        />
                      ) : null;
                    })()}
                    <span className="dg-hint">译成</span>
                    <Select
                      ariaLabel="目标语言"
                      value={vidActive.target_language ?? "en"}
                      onValueChange={value => void patchVideo({ target_language: value })}
                      disabled={vidBusy}
                      options={["zh", "en", "ja", "ko", "es", "fr", "de", "ru", "pt", "it"].map(lang => ({
                        value: lang,
                        label: lang,
                      }))}
                    />
                  </>
                )}
              </div>

              {/* 操作流水线：按确认状态推进。 */}
              <div className="dg-inline" style={{ marginBlockStart: 8 }}>
                <button
                  type="button"
                  onClick={() => void runVideoAction("recognize")}
                  disabled={vidBusy || !(vidActive.asr_model ?? "")}
                  title="用识别模型把视频里的话转成带时间的字幕"
                >
                  <Captions size={14} /> {vidBusy ? "处理中…" : "识别字幕"}
                </button>
                {vidActive.segments.length > 0 && !vidActive.confirmed_source && (
                  <button type="button" onClick={() => void patchVideo({ confirmed_source: true })} disabled={vidBusy}>
                    确认字幕
                  </button>
                )}
                {vidActive.scenario === "dubbing" && vidActive.confirmed_source && !vidActive.confirmed_translation && (
                  <>
                    <button
                      type="button"
                      onClick={() => void runVideoAction("translate")}
                      disabled={vidBusy || !vidCaps?.llmReady}
                      title={vidCaps?.llmReady ? "用「设置 · 文本模型」里当前启用的 API 翻译" : "先去「设置 · 文本模型」添加并启用一个 API"}
                    >
                      翻译成{vidActive.target_language ?? "目标语言"}
                    </button>
                    <button
                      type="button"
                      onClick={() => void patchVideo({ confirmed_translation: true })}
                      disabled={vidBusy || vidActive.segments.some(seg => !(seg.translation ?? "").trim())}
                      title="全部译文都填上才能确认"
                    >
                      确认译文
                    </button>
                  </>
                )}
                {vidActive.scenario === "dubbing" && vidActive.confirmed_translation && !vidActive.confirmed_audio && (
                  <>
                    <button type="button" onClick={() => void runVideoAction("synthesize")} disabled={vidBusy || !(vidActive.tts_model ?? "")}>
                      合成配音
                    </button>
                    <button
                      type="button"
                      onClick={() => void patchVideo({ confirmed_audio: true })}
                      disabled={vidBusy || !vidActive.preview}
                      title="先听一遍每段配音，满意了再确认"
                    >
                      确认配音
                    </button>
                  </>
                )}
                {vidActive.confirmed_source && vidActive.scenario === "subtitles" && (
                  <button type="button" onClick={() => void runVideoAction("export_subtitles")} disabled={vidBusy}>
                    <Download size={14} /> 导出 SRT
                  </button>
                )}
                {vidActive.scenario === "dubbing" && vidActive.confirmed_audio && (
                  <button type="button" onClick={() => void runVideoAction("export")} disabled={vidBusy}>
                    <Download size={14} /> 混音导出
                  </button>
                )}
              </div>
              {!vidCaps?.llmReady && vidActive.scenario === "dubbing" && (
                <p className="dg-hint">翻译要一个大语言模型：去「设置 · 文本模型」添加并启用一个 API（Key 只存本机）。</p>
              )}

              {/* 媒体预览 */}
              {vidActive.media?.url && (
                <video
                  controls
                  style={{ width: "100%", maxHeight: 260, borderRadius: 8, marginBlockStart: 10, background: "#000" }}
                  src={api.scenarioFileUrl(vidActive.media.url)}
                  preload="none"
                />
              )}

              {/* 字幕 / 译文编辑表 */}
              {vidActive.segments.length > 0 && (
                <div className="dg-dub-list" style={{ marginBlockStart: 10 }}>
                  {vidActive.segments.map((seg, index) => (
                    <div key={seg.id ?? index} className="dg-dub-row" style={{ flexWrap: "wrap" }}>
                      <span className="dg-hint" style={{ minInlineSize: 92 }}>
                        {seg.start.toFixed(1)}s – {seg.end.toFixed(1)}s
                      </span>
                      <input
                        value={vidSegDraft[index]?.text ?? seg.text}
                        aria-label={`第 ${index + 1} 句原文`}
                        onChange={event => patchSegmentField(index, "text", event.target.value)}
                        onBlur={commitSegments}
                        style={{ flex: 1, minInlineSize: 160 }}
                      />
                      {vidActive.scenario === "dubbing" && (
                        <input
                          value={vidSegDraft[index]?.translation ?? seg.translation ?? ""}
                          aria-label={`第 ${index + 1} 句译文`}
                          onChange={event => patchSegmentField(index, "translation", event.target.value)}
                          onBlur={commitSegments}
                          placeholder="译文"
                          style={{ flex: 1, minInlineSize: 160 }}
                        />
                      )}
                      {seg.audio?.url && (
                        <audio controls src={api.scenarioFileUrl(seg.audio.url)} preload="none" style={{ maxInlineSize: 220 }} />
                      )}
                    </div>
                  ))}
                </div>
              )}

              {/* 成品下载 */}
              {(vidActive.exports?.length ?? 0) > 0 && (
                <div className="dg-inline" style={{ marginBlockStart: 10 }}>
                  <span className="dg-hint">成品</span>
                  {vidActive.exports.map((item, index) => (
                    <a
                      key={`${index}-${item.name ?? ""}`}
                      className="dg-hint"
                      href={item.url ? api.scenarioFileUrl(item.url) : undefined}
                      download={item.name ?? `export-${index + 1}`}
                    >
                      <Download size={14} /> {item.name ?? `成品 ${index + 1}`}
                    </a>
                  ))}
                </div>
              )}
            </section>
          )}
        </>
      )}

      {/* ---- 角色与音色（联动短剧） ---- */}
      {tab === "roster" && (
        <>
          <div className="dg-voice-grid">
            <section className="dg-card">
              <label><Mic size={14} /> 角色 <small>点一个角色查看它的音色卡</small></label>
              <div className="dg-character-list">
                {characters.map(item => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setActiveId(item.id);
                      setRefPick(item.refPath ?? "");
                    }}
                    className={`dg-character-item ${item.id === activeId ? "is-active" : ""}`}
                  >
                    <span>{item.name}</span>
                    <small>{item.voiceCount} 条音色</small>
                    <ChevronRight size={14} />
                  </button>
                ))}
                {characters.length === 0 && <p className="dg-hint">还没有角色：语音合成页生成后点「存为角色音色」会就地建，也可以在下面建。</p>}
              </div>
              <div className="dg-inline">
                <input
                  value={newName}
                  aria-label="新角色名"
                  onChange={event => setNewName(event.target.value)}
                  onKeyDown={event => { if (isPlainEnter(event)) void addCharacter(); }}
                  placeholder="角色名，例如 阿和"
                />
                <button type="button" onClick={() => void addCharacter()} disabled={busy || !newName.trim()}>
                  <Plus size={14} /> 新建
                </button>
                {active && (
                  <button type="button" onClick={() => void removeCharacter()} disabled={busy} title="删除这个角色和它名下所有音色">
                    <Trash2 size={14} /> 删除角色
                  </button>
                )}
              </div>

              {/* 资源中心 → 角色定妆参考图 */}
              <label style={{ marginTop: 14 }}>
                <FolderOpen size={14} /> 定妆参考图
                <small>{active ? (active.refPath ? `已选 ${active.refPath.split("/").pop()}` : "从资源中心角色库挑一张") : "先选一个角色"}</small>
              </label>
              {active?.refUrl && (
                <SafeImg
                  src={active.refUrl}
                  alt={`${active.name} 定妆参考`}
                  style={{ width: "100%", maxHeight: 180, objectFit: "cover", borderRadius: 8, border: "1px solid var(--border)" }}
                />
              )}
              <div className="dg-inline">
                <CatalogPicker
                  category="characters"
                  kinds={["image"]}
                  value={refPick}
                  valueLabel={refPickName}
                  onChange={item => {
                    setRefPick(item?.relativePath ?? "");
                    setRefPickName(item?.name ?? "");
                  }}
                  label="选择定妆参考图"
                  placeholder="不设参考图"
                  emptyHint="资源中心「角色库」里还没有图片，去素材中心导入后就能选。"
                />
                <button type="button" onClick={() => void saveReference()} disabled={!active || catalogBusy}>
                  <Save size={14} /> 保存
                </button>
              </div>
              <p className="dg-hint">
                建议挑单人、正脸、背景干净的一张：多视图拼版会被模型照搬成拼版构图，年龄与服装也会盖过文字描述。
              </p>
            </section>

            <section className="dg-card">
              <label>
                <Waves size={14} /> 音色卡
                <small>{active ? `${active.name} · ${voices.length} 条 · 分镜板配音可选` : "先选一个角色"}</small>
              </label>
              {renderVoiceList()}
              {activeId && voices.length === 0 && <p className="dg-hint">去「语音合成」生成后点「存为角色音色」，或下方直接导入。</p>}

              {/* 素材中心声音库 → 直接导入为该角色音色 */}
              <div className="dg-inline" style={{ marginBlockStart: 10 }}>
                <CatalogPicker
                  category="voices"
                  kinds={["audio"]}
                  value={voicePick}
                  valueLabel={voicePickName}
                  onChange={item => {
                    setVoicePick(item?.relativePath ?? "");
                    setVoicePickName(item?.name ?? "");
                  }}
                  label="从声音库导入一条"
                  placeholder="素材中心「声音库」…"
                  thumbnails={false}
                  emptyHint="素材中心「声音库」里还没有音频。"
                />
                <button type="button" onClick={() => void importCatalogVoice()} disabled={!activeId || !voicePick || catalogBusy}>
                  <Music size={14} /> 导入为音色卡
                </button>
              </div>
              {voicePick && (
                <input
                  value={importRefText}
                  aria-label="音频原话"
                  onChange={event => setImportRefText(event.target.value)}
                  placeholder="这条音频里说的原话（克隆模型必须一致；留空会在克隆时自动识别）"
                />
              )}

              <label className="dg-file-picker" style={{ marginTop: 10 }}>
                <Upload size={14} />
                <span>{busy ? "处理中…" : "上传音频文件"}</span>
                <input
                  ref={fileRef}
                  type="file"
                  accept="audio/*"
                  disabled={!activeId || busy}
                  onChange={event => void pickFile(event.target.files?.[0])}
                />
              </label>

              {/* 本地 Breeze：设计说明当音色指令，直接生成并落库为该角色音色。 */}
              <div className="dg-voice-upload" style={{ marginBlockStart: 10 }}>
                <label>
                  <Sparkles size={14} /> 本地 Breeze 生成音色
                  <small>设计说明当音色指令；也可以拿该角色已有原话的音色做克隆</small>
                </label>
                <input
                  value={voiceName}
                  aria-label="音色名"
                  onChange={event => setVoiceName(event.target.value)}
                  placeholder="音色名（留空自动起）"
                />
                <textarea
                  className="dg-input"
                  style={{ minHeight: 56 }}
                  aria-label="要合成的台词（Breeze）"
                  value={genText}
                  onChange={event => setGenText(event.target.value)}
                  placeholder="要合成的台词：比如「南方的雨季到了，巷口的青石板又亮了起来。」"
                />
                <textarea
                  className="dg-input"
                  style={{ minHeight: 56 }}
                  aria-label="音色设计说明（Breeze）"
                  value={designText}
                  onChange={event => setDesignText(event.target.value)}
                  placeholder="设计说明（可选）：八岁男童，音量偏小，语速慢而清楚，尾音发虚…"
                />
                <div className="dg-inline">
                  <Select
                    ariaLabel="参考音色（Breeze）"
                    value={refVoiceId}
                    onValueChange={setRefVoiceId}
                    options={[
                      { value: "", label: "不克隆（只用设计说明）" },
                      ...voices
                        .filter(item => item.refText)
                        .map(item => ({ value: item.id, label: "参考音色：" + item.name })),
                    ]}
                  />
                  <button
                    type="button"
                    onClick={() => void runGenerate()}
                    disabled={genBusy || !activeId || !genText.trim() || !service?.configured}
                  >
                    <Sparkles size={14} /> {genBusy ? "生成中…" : "用 Breeze 生成并落库"}
                  </button>
                  <span className="dg-hint">
                    {!service?.configured ? "先在下方配置音频服务" : refVoiceId ? "走参考克隆" : service.provider === "breeze" ? "设计说明交给本地 Breeze" : "设计说明带进工作流"}
                  </span>
                </div>
              </div>
            </section>
          </div>

          <div className="dg-card" style={{ marginTop: "var(--dg-gap)" }}>
            <label><ChevronRight size={14} /> 短剧怎么用到这些音色 <small>链路已通，照着走就行</small></label>
            <ul className="dg-hint" style={{ margin: 0, paddingLeft: 18, lineHeight: 1.9 }}>
              <li>分镜板里每镜有「音色」下拉：选好角色的音色，台词配音会跟着镜头走。</li>
              <li>任务面板会提醒「有台词但没绑音色」的镜头，逐个补齐即可。</li>
              <li>音色文件只存在本机 <code>data/voices/</code>，不上传云端。</li>
            </ul>
          </div>

          {/* 音频服务配置：Breeze 地址 / ComfyUI 工作流，默认收起。 */}
          <details className="dg-audio-service-fold">
            <summary>
              <Waves size={14} /> 音频服务（Breeze / ComfyUI 工作流）
              <small>
                {service?.configured
                  ? service.provider === "breeze"
                    ? `本地 Breeze · ${service.baseUrl}`
                    : `ComfyUI 工作流 · ${nodes.length} 节点`
                  : "未配置"}
              </small>
            </summary>
            <div className="dg-inline dg-provider-switch">
              <button
                type="button"
                className={provider === "breeze" ? "is-on" : ""}
                onClick={() => setProvider("breeze")}
              >
                本地 Breeze TTS
              </button>
              <button
                type="button"
                className={provider === "comfyui" ? "is-on" : ""}
                onClick={() => setProvider("comfyui")}
              >
                ComfyUI 工作流
              </button>
              <button type="button" onClick={() => void runProbe()} disabled={probeBusy}>
                <RefreshCw size={14} /> {probeBusy ? "检测中…" : "检测服务"}
              </button>
            </div>
            {probe && (
              <p className={`dg-hint ${probe.ok ? "is-ok" : "is-bad"}`}>
                {probe.ok ? "在线" : "离线"} · {probe.provider} · {probe.detail}
              </p>
            )}

            {provider === "breeze" ? (
              <>
                <p className="dg-hint">
                  本机的 Breeze TTS 2 服务（tools/breeze-src 的 server_dagua.py，默认 7861 端口）。用「设计说明」当音色指令直接合成台词，不需要 ComfyUI 工作流。
                </p>
                <div className="dg-inline">
                  <input
                    ref={breezeUrlRef}
                    value={baseUrl}
                    type="url"
                    inputMode="url"
                    aria-label="Breeze 服务地址"
                    data-error="breeze-url-error"
                    onChange={event => setBaseUrl(event.target.value)}
                    placeholder="http://127.0.0.1:7861"
                  />
                  <button type="button" onClick={() => void saveBreeze()} disabled={busy || !baseUrl.trim()}>
                    <Save size={14} /> 保存并启用
                  </button>
                  {service?.configured && (
                    <button type="button" onClick={() => void clearService()}>清除</button>
                  )}
                </div>
                {/* 常驻但默认不显示，也不预先挂进 aria-describedby：只在真的用户无效时由 fieldValidity 挂上。 */}
                <span id="breeze-url-error" className="dg-field-error">请填完整地址，例如 http://127.0.0.1:7861</span>
                <p className="dg-hint">启动命令：<code>powershell -File start-breeze-tts.ps1</code>（首次加载模型约 1–2 分钟）</p>
              </>
            ) : (
              <>
                <p className="dg-hint">
                  在 ComfyUI 里右键「导出 API」，把 JSON 贴进来；勾选要暴露给工作台的字段并起别名，保存后即可用这个工作流生成音色。
                </p>
                <textarea
                  className="dg-input"
                  style={{ minHeight: 120, fontFamily: "ui-monospace, Consolas, monospace", fontSize: "0.75rem" }}
                  aria-label="服务请求模板 JSON"
                  value={workflowText}
                  onChange={event => setWorkflowText(event.target.value)}
                  placeholder='{"3":{"class_type":"TTS","inputs":{"text":"…","seed":0}}}'
                />
                <div className="dg-inline">
                  <button type="button" onClick={() => void parseWorkflow()} disabled={busy || !workflowText.trim()}>
                    <RefreshCw size={14} /> 解析节点
                  </button>
                  <button type="button" onClick={() => void saveService()} disabled={busy || !workflowText.trim() || exposed.length === 0}>
                    <Save size={14} /> 保存并启用
                  </button>
                  {service?.configured && (
                    <button type="button" onClick={() => void clearService()}>清除</button>
                  )}
                </div>
              </>
            )}

            {provider === "comfyui" && currentNode && (
              <div className="dg-node-panel">
                <div className="dg-inline">
                  <span className="dg-hint">节点</span>
                  <Select
                    ariaLabel="音频节点"
                    value={currentNode.nodeId}
                    onValueChange={setSelectedNode}
                    options={nodes.map(node => ({
                      value: node.nodeId,
                      label: "#" + node.nodeId + " · " + node.classType,
                    }))}
                  />
                </div>
                <div className="dg-field-list">
                  {currentNode.fields.map(field => {
                    const entry = exposed.find(item => item.nodeId === currentNode.nodeId && item.field === field);
                    return (
                      <div key={field} className={`dg-field ${entry ? "is-on" : ""}`}>
                        <label className="dg-check">
                          <input
                            type="checkbox"
                            checked={Boolean(entry)}
                            onChange={() => toggleField(currentNode.nodeId, field)}
                          />
                          <span>{field}</span>
                        </label>
                        {entry && (
                          <>
                            <input
                              className="dg-alias"
                              aria-label={`${field} 字段别名`}
                              value={entry.alias}
                              onChange={event => patchExposed(currentNode.nodeId, field, { alias: event.target.value })}
                              placeholder="别名"
                            />
                            <label className="dg-check">
                              <input
                                type="checkbox"
                                checked={Boolean(entry.positive)}
                                onChange={() => patchExposed(currentNode.nodeId, field, { positive: !entry.positive })}
                              />
                              <span>正向提示</span>
                            </label>
                          </>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {exposed.length > 0 && (
              <p className="dg-hint">
                已暴露：{exposed.map(item => `${item.nodeId}.${item.field}${item.alias ? ` → ${item.alias}` : ""}`).join("　")}
              </p>
            )}
          </details>
        </>
      )}
      </div>
    </WorkspacePage>
  );
}
