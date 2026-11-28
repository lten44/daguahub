import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Bot, Check, Loader2, Plus, ScrollText, Send, Square, Trash2, X } from "lucide-react";
import { WorkspacePage } from "../WorkspacePage";
import { EmbedShell } from "./shell";
import { fetchSkills, fetchStudioProjects, type SkillStage, type StudioProject } from "../api";
import {
  applyAgentProposal,
  createAgentSession,
  deleteAgentSession,
  discardAgentProposal,
  fetchAgentMessages,
  fetchAgentSessions,
  streamAgentChat,
  type AgentMessage,
  type AgentProposal,
  type AgentSession,
  type AgentStreamStep,
} from "../agentApi";
import { useConfirm } from "../ui/ConfirmDialog";
import { announce } from "../ui/live";
import { Select } from "../ui/Select";

/** Radix Select 不接受空串选项值，用哨兵表示「没有项目」。 */
const NONE_PROJECT = "__none__";
import "./agentPanel.css";

/**
 * 内嵌 Agent 面板。
 *
 * 形状参照导演大师的 StageAgentPanel，但只保留它真正起作用的骨架：
 * 左边是「项目 + 阶段」下的会话列表，右边是消息流，模型产出的东西一律先落成
 * 提案卡，用户点「应用」才写进项目 —— 模型自己没有写权限。
 *
 * 思考是单独一条可折叠的灰字，不掺在正文里；流式过程中正文追加在最后一条
 * 助手消息上，结束时用服务端回传的 messageId 对齐。
 */

/** 提案卡上显示「这条要写到哪里」—— 光看工具名没人知道会改到什么。 */
const TOOL_LABELS: Record<string, string> = {
  propose_asset_prompt: "资产提示词",
  propose_frame_prompt: "分镜图提示词",
  propose_video_prompts: "视频提示词",
  propose_stage_text: "阶段正文",
  propose_title_options: "选题候选",
  propose_shot_detail: "镜头细节",
};

/** 「镜头细节」提案里哪些字段要写回哪一列 —— 与服务端 SHOT_FIELDS 对齐。 */
const SHOT_DETAIL_FIELDS: { key: string; column: string; label: string }[] = [
  { key: "description", column: "description", label: "画面" },
  { key: "shotSize", column: "shot_size", label: "景别" },
  { key: "cameraMove", column: "camera_move", label: "运镜" },
  { key: "dialogue", column: "dialogue", label: "台词" },
  { key: "videoPrompt", column: "video_prompt", label: "视频提示词" },
];

interface DraftMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  thinking: string;
  /** 流式进行中：光标闪烁、思考自动展开 */
  streaming?: boolean;
  /** 进行中的阶段文案：连接模型 → 思考中 → 正在写正文 → 整理提案 */
  status?: string;
  /** 服务端推来的执行步骤（模型推理 / 逐个工具调用）。历史消息没有这一栏。 */
  steps?: AgentStreamStep[];
  error?: { message: string; hint: string };
}

/**
 * 宿主页面告诉面板「用户此刻选中的是哪一镜」。
 *
 * 没有它的时候，「视频提示词」提案只能拦下来 —— 服务端刻意不猜 shotId，
 * 猜错就是写坏别人的分镜。嵌进分镜板之后宿主知道答案，这个上下文就够了。
 */
export interface AgentShotContext {
  shotId: string;
  /** 镜号，用于「应用到镜 3」这种文案，也是服务端挑提案条目的依据 */
  shotIndex: number;
  /** 这一镜现在的视频提示词，用来在卡片里做「原来是 / 改成」对比 */
  currentPrompt?: string;
}

export function AgentPanel({
  embedded = false,
  onClose,
  shotContext,
  projectId: fixedProjectId,
  stageKey: fixedStageKey,
  stageOutput,
  onShotPromptApplied,
  onShotFieldsApplied,
  onStageApplied,
  applyMode = "server",
  skillId: controlledSkillId,
  onSkillChange,
  onOpenSkills,
}: {
  embedded?: boolean;
  onClose: () => void;
  shotContext?: AgentShotContext;
  /** 宿主已经定了项目时传进来，左栏的项目下拉就不再显示 */
  projectId?: string;
  /**
   * 宿主已经定了阶段时传进来，左栏的阶段下拉就不再显示。
   *
   * 短剧流水线有 27 个阶段，宿主自己也有一个「当前阶段」；两边各记一份必然
   * 会不同步 —— 用户在左边选「角色提示词」，Agent 却按「分镜拆分」回复。
   * 所以宿主给了就以宿主的为准。
   */
  stageKey?: string;
  /**
   * 这个阶段**现在已有的产出**。给了就一起带进上下文 —— 模型才知道这是「改写」还是
   * 「新建」。不给的话它会从零重写一遍，把用户已经写好的段落悄悄丢掉。
   */
  stageOutput?: string;
  /**
   * 提示词**由谁落库**。
   *
   * `server`（默认）：服务端按镜号写 `studio_shots`，适合分镜板那种按行存的项目。
   * `host`：服务端没有对应的行可写（导演台的 storyboard 是整份 draft），
   *   文本只交给宿主放进编辑器，用户点保存才真正落库。
   */
  applyMode?: "server" | "host";
  /**
   * 提示词真的写进库之后叫一声。
   *
   * 不叫的话宿主那张表还是旧值 —— 用户看到「已应用到镜 3」，回头一看格子
   * 还是空的，会以为没成功。宿主拿到文本就能只改那一行，不用整表重拉
   * （重拉会把用户还没保存的改动冲掉）。
   */
  onShotPromptApplied?: (shotIndex: number, prompt: string) => void;
  /** 镜头细节提案会一次写好几列，宿主拿到列名→值才能把表格里的那一行同步刷新。 */
  onShotFieldsApplied?: (shotIndex: number, fields: Record<string, string | number>) => void;
  /** 阶段输出真的写进库之后叫一声，宿主据此刷新编辑器里的正文。 */
  onStageApplied?: (stageKey: string, text: string) => void;
  /**
   * 宿主也有一份「当前技能」（创作台阶段头那个下拉，决定「运行技能」用哪套）。
   * 宿主传了就以宿主为准，面板只负责把它显示成胶囊、改的时候回调宿主 ——
   * 两边各存一份 state 迟早会不同步，用户选的明明是 H3，跑出来却是默认那套。
   */
  skillId?: string;
  onSkillChange?: (id: string) => void;
  /** 打开技能广场（看提示词原文、装/删技能包）。不传就不显示入口。 */
  onOpenSkills?: () => void;
}) {
  const Shell = embedded ? EmbedShell : WorkspacePage;
  const confirm = useConfirm();

  const [projects, setProjects] = useState<StudioProject[]>([]);
  const [projectId, setProjectId] = useState(fixedProjectId ?? "");
  const [stages, setStages] = useState<SkillStage[]>([]);
  // 阶段默认给「拆分镜表」——面板是从分镜板打开的，这个阶段与它语义对得上。
  // 别写 "board"：skills.stages 里没有这个 key（只有 boardSplit / boardAdd /
  // boardRevise），下面的 effect 发现找不到就会悄悄退回第一个阶段（topic）。
  // 宿主传了 stageKey（短剧流水线里它自己就有一个当前阶段）就以宿主的为准。
  const [stageKey, setStageKey] = useState(fixedStageKey ?? "boardSplit");
  // 阶段下面挂一排技能。每个阶段有几套写法（比如「拆分镜」有 drama-05-board /
  // -h3 / manju-board），服务端按 skillId 换系统提示词，不选就只能吃默认那套。
  const [innerSkillId, setInnerSkillId] = useState("");
  // 受控时宿主说了算；非受控时用内部 state。
  const skillId = controlledSkillId ?? innerSkillId;
  const selectSkill = (id: string) => {
    if (controlledSkillId === undefined) setInnerSkillId(id);
    onSkillChange?.(id);
  };
  const [sessions, setSessions] = useState<AgentSession[]>([]);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [messages, setMessages] = useState<DraftMessage[]>([]);
  const [proposals, setProposals] = useState<AgentProposal[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // Agent 设置：回答完要不要自动把「思考」折起来。默认折（导演大师也是默认折的），
  // 想复盘推理过程的人可以关掉；选择记在本机 localStorage，不占项目数据。
  const [autoCollapseThinking, setAutoCollapseThinking] = useState(() => {
    try {
      return localStorage.getItem("daguahub:agent-thinking-collapsed") !== "0";
    } catch {
      return true;
    }
  });
  // 历史轮数与响应超时同样是本机偏好：直接发给服务端，不落项目数据。
  // 轮数少＝更省钱更快但更容易忘上下文；超时短＝卡住时更早放弃，长＝适合思考型模型。
  const [historyLimit, setHistoryLimit] = useState(() => {
    try {
      const raw = Number(localStorage.getItem("daguahub:agent-history-window"));
      return [10, 20, 40, 80].includes(raw) ? raw : 40;
    } catch {
      return 40;
    }
  });
  const [replyTimeout, setReplyTimeout] = useState(() => {
    try {
      const raw = Number(localStorage.getItem("daguahub:agent-reply-timeout"));
      return [30, 60, 120].includes(raw) ? raw : 60;
    } catch {
      return 60;
    }
  });
  const changeHistoryLimit = (next: number) => {
    setHistoryLimit(next);
    try { localStorage.setItem("daguahub:agent-history-window", String(next)); } catch { /* 隐私模式只在内存生效 */ }
  };
  const changeReplyTimeout = (next: number) => {
    setReplyTimeout(next);
    try { localStorage.setItem("daguahub:agent-reply-timeout", String(next)); } catch { /* 同上 */ }
  };
  const toggleAutoCollapseThinking = () => {
    setAutoCollapseThinking(prev => {
      const next = !prev;
      try {
        localStorage.setItem("daguahub:agent-thinking-collapsed", next ? "1" : "0");
      } catch {
        // 隐私模式写不了就只在内存里生效，不值得为它打断用户。
      }
      return next;
    });
  };

  const abortRef = useRef<(() => void) | null>(null);
  const streamRef = useRef<HTMLDivElement | null>(null);
  // 流式进行中不要把历史拉回来覆盖 —— 第一句话往往要先建会话，
  // sessionId 从 null 变成 id 会触发下面的 effect，而那一刻库里还没有这两条消息。
  const busyRef = useRef(false);

  // ── 初次加载：项目、阶段、会话 ──
  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const [projectResult, skills] = await Promise.all([fetchStudioProjects(), fetchSkills()]);
        if (!alive) return;
        setProjects(projectResult.projects);
        setStages(skills.stages);
        if (projectResult.projects.length && !projectId) setProjectId(projectResult.projects[0].id);
        if (skills.stages.length && !skills.stages.some(stage => stage.key === stageKey)) {
          setStageKey(skills.stages[0].key);
        }
      } catch (cause) {
        if (alive) setError(`读取项目失败：${String(cause)}`);
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => { alive = false; };
    // 只跑一次：projectId / stageKey 的后续变化由下面的 effect 负责
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 宿主换了阶段就跟着换 —— 宿主那份是用户在左边点的，必须优先。
  useEffect(() => {
    if (fixedStageKey) setStageKey(fixedStageKey);
  }, [fixedStageKey]);

  // 阶段一变就把技能归位到该阶段的默认技能；已选的那个如果还属于新阶段就留着
  // （用户可能刚在同一个阶段的几个写法之间比较过）。
  useEffect(() => {
    if (controlledSkillId !== undefined) return;
    const stage = stages.find(item => item.key === stageKey);
    if (!stage) return;
    setInnerSkillId(current => (current && stage.skills.some(item => item.id === current) ? current : stage.defaultSkill));
  }, [stages, stageKey, controlledSkillId]);

  const reloadSessions = useCallback(async () => {
    if (!projectId) { setSessions([]); return; }
    try {
      const list = await fetchAgentSessions(projectId, stageKey);
      setSessions(list);
      setSessionId(current => (current && list.some(item => item.id === current) ? current : list[0]?.id ?? null));
    } catch (cause) {
      setError(`读取会话失败：${String(cause)}`);
    }
  }, [projectId, stageKey]);

  useEffect(() => { void reloadSessions(); }, [reloadSessions]);

  // ── 切会话：拉历史 ──
  useEffect(() => {
    if (!sessionId) { setMessages([]); setProposals([]); return; }
    if (busyRef.current) return;
    let alive = true;
    void (async () => {
      try {
        const data = await fetchAgentMessages(sessionId);
        if (!alive) return;
        setMessages(data.messages.map(message => ({ ...message })));
        setProposals(data.proposals);
      } catch (cause) {
        if (alive) setError(`读取消息失败：${String(cause)}`);
      }
    })();
    return () => { alive = false; };
  }, [sessionId]);

  // 流式时把视口钉在底部，否则用户看不到正在吐出来的字。
  // 依赖里带上镜头上下文：「当前镜头」那块提示是后来才出现的，它一出现
  // 就吃掉消息区的高度，不重钉一次的话最新那张提案卡会被压掉半截。
  useEffect(() => {
    const el = streamRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, proposals, shotContext?.shotIndex]);

  // 提案是流式一路 append 进来的，只要后端少发一个字段就会在渲染期炸整棵树
  // （React 没有错误边界，整块界面会直接消失）。这里只留下结构完整的。
  const pending = useMemo(
    () => proposals.filter(item => item && item.status === "pending"),
    [proposals],
  );

  // 早期对话被服务端压成了要点。界面要说出来 —— 否则用户翻不到前面几轮，
  // 只会觉得「消息丢了」或「它忘了」。
  const foldedNote = useMemo(() => {
    const active = sessions.find(item => item.id === sessionId);
    if (!active?.summary) return "";
    // 摘要覆盖了前 (messageCount − 当前窗口) 条；窗口大小服务端定，这里只说个大概，
    // 不给具体数字 —— 前端不知道当时的 historyWindow 是多少。
    return "更早的对话已折叠成要点，它仍然记得那部分。";
  }, [sessions, sessionId]);

  const startSession = async () => {
    if (!projectId) { setError("先选一个项目。"); return; }
    try {
      const session = await createAgentSession({ projectId, stageKey, title: "新对话" });
      await reloadSessions();
      setSessionId(session.id);
      announce("已新建对话");
    } catch (cause) {
      setError(`新建对话失败：${String(cause)}`);
    }
  };

  const removeSession = async (target: AgentSession) => {
    const ok = await confirm({
      title: `删除对话「${target.title}」？`,
      body: "对话里的提案也会一起删掉。已经应用到项目里的内容不受影响。",
      confirmText: "删除",
      danger: true,
    });
    if (!ok) return;
    try {
      await deleteAgentSession(target.id);
      if (sessionId === target.id) setSessionId(null);
      await reloadSessions();
      announce("已删除对话");
    } catch (cause) {
      setError(`删除失败：${String(cause)}`);
    }
  };

  const send = async () => {
    const text = input.trim();
    if (!text || busy) return;
    // 先立旗。下面建会话时有 await，让出的这段时间 sessionId 会变化、
    // 历史 effect 会跑 —— 它一跑就把刚加进去的两条消息覆盖成库里的空列表。
    busyRef.current = true;
    let target = sessionId;
    if (!target) {
      if (!projectId) { busyRef.current = false; setError("先选一个项目。"); return; }
      const session = await createAgentSession({ projectId, stageKey, title: text.slice(0, 20) });
      target = session.id;
      setSessionId(session.id);
      await reloadSessions();
    }

    setInput("");
    setBusy(true);
    setError(null);
    const assistantKey = `stream-${Date.now()}`;
    setMessages(prev => [
      ...prev,
      { id: `user-${Date.now()}`, role: "user", content: text, thinking: "" },
      { id: assistantKey, role: "assistant", content: "", thinking: "", streaming: true, status: "正在连接模型…" },
    ]);

    const patch = (next: Partial<DraftMessage>) => {
      setMessages(prev => prev.map(message => (message.id === assistantKey ? { ...message, ...next } : message)));
    };

    let thinking = "";
    let content = "";
    let failure: { message: string; hint: string } | undefined;
    // 阶段文案只在「第一次」发生时切一次，避免每个分片都 setState 白渲染。
    // 服务端一旦发了 status（新版），就以服务端为准，客户端不再自己猜。
    let sawThinking = false;
    let sawToken = false;
    let serverStatus = false;
    let doneMessageId = "";
    let steps: AgentStreamStep[] = [];
    const upsertStep = (next: AgentStreamStep) => {
      const at = steps.findIndex(item => item.id === next.id);
      steps = at >= 0 ? steps.map((item, i) => (i === at ? { ...item, ...next } : item)) : [...steps, next];
      patch({ steps: [...steps] });
    };

    const { done, abort } = streamAgentChat(
      {
        sessionId: target,
        message: text,
        context: buildStageContext(stageKey, projectId, shotContext, stageOutput),
        skillId: skillId || undefined,
        historyWindow: historyLimit,
        timeoutMs: replyTimeout * 1000,
      },
      {
        onThinking: delta => {
          thinking += delta;
          if (!sawThinking) { sawThinking = true; patch({ thinking, ...(serverStatus ? {} : { status: "思考中…" }) }); }
          else patch({ thinking });
        },
        onToken: delta => {
          content += delta;
          if (!sawToken) { sawToken = true; patch({ content, ...(serverStatus ? {} : { status: "正在写正文…" }) }); }
          else patch({ content });
        },
        onStatus: status => {
          serverStatus = true;
          patch({ status: status.text || undefined });
        },
        onStep: upsertStep,
        onProposal: proposal => { setProposals(prev => [...prev, proposal]); },
        onDone: info => { doneMessageId = info.messageId; },
        onError: cause => { failure = cause; },
      },
    );
    abortRef.current = abort;

    await done;
    abortRef.current = null;
    busyRef.current = false;
    setBusy(false);
    patch({ streaming: false, status: undefined, error: failure, content, thinking });
    if (failure) announce(`${failure.message} ${failure.hint}`.trim());
    else announce("回答完成");
    // 服务端会把这条消息落库，重拉一次让 id 与库对齐（提案也随之带回来）。
    // 只在真的拿到内容时才重拉 —— 中断或失败时重拉会把半截回答冲掉。
    if (!failure && content.trim()) {
      try {
        const data = await fetchAgentMessages(target);
        // 重拉回来的历史没有 steps（那是流式期才有的），把这一次的执行步骤
        // 贴回同一条消息上 —— 否则用户刚看完的进度条在结束时凭空消失。
        setMessages(
          steps.length
            ? data.messages.map(message => (message.id === doneMessageId ? { ...message, steps: [...steps] } : message))
            : data.messages,
        );
        setProposals(data.proposals);
      } catch {
        /* 重拉失败就保留本地这份，用户看到的仍然是对的 */
      }
    }
    void reloadSessions();
  };

  const stop = () => {
    abortRef.current?.();
    abortRef.current = null;
    setBusy(false);
    setMessages(prev => prev.map(message => (message.streaming ? { ...message, streaming: false } : message)));
    announce("已停止");
  };

  const applyProposal = async (proposal: AgentProposal) => {
    // 「视频提示词」能落到具体某一行 —— 但只在宿主告诉了我们是哪一行的时候。
    // 「分镜图提示词」还没有对应的表字段（分镜表里只有「视频提示词」这一列），
    // 硬塞进 video_prompt 就是把两样东西混成一列，所以照样拦住。
    const isVideoPrompt = proposal.tool === "propose_video_prompts";
    const isFramePrompt = proposal.tool === "propose_frame_prompt";
    const isShotDetail = proposal.tool === "propose_shot_detail";
    if (isFramePrompt) {
      setError("分镜图提示词目前在分镜表里还没有单独的列，先不要应用。可以把这条内容贴到画面描述里。");
      return;
    }
    if ((isVideoPrompt || isShotDetail) && !shotContext) {
      setError("这条提案要写进某一镜，先在分镜板上选中那个镜头再回来应用。");
      return;
    }
    if (isShotDetail && shotContext) {
      const targetShot = Number(proposal.payload.shotIndex);
      if (Number.isFinite(targetShot) && targetShot !== shotContext.shotIndex) {
        setError(`这条提案写的是镜 ${targetShot}，不是当前选中的镜 ${shotContext.shotIndex}。先选中那一镜再应用。`);
        return;
      }
    }
    // 提案里可能只写了某一镜（模型提到「第三镜」就只产镜 3）。选中别的镜时
    // 点「应用」服务端会找不到对应条目 —— 与其让它报错，不如说清怎么办。
    if (isVideoPrompt && shotContext) {
      const proposed = Array.isArray(proposal.payload.shots)
        ? (proposal.payload.shots as { shotIndex?: number }[]).map(item => Number(item?.shotIndex))
        : [];
      if (proposed.length > 0 && !proposed.includes(shotContext.shotIndex)) {
        setError(
          `这条提案写的是镜 ${proposed.join("、镜 ")}，不是当前选中的镜 ${shotContext.shotIndex}。先选中那一镜再应用，或者让它重写镜 ${shotContext.shotIndex}。`,
        );
        return;
      }
    }
    // host 模式：宿主的项目不是按行存的（导演台的 storyboard 是整份 draft，
    // 用户点保存才落库），服务端没有对应的行可以写。文本交给宿主放进编辑器，
    // 提案本身标记成已采用 —— 它确实没写库，只是被拿走了，留成待办会让人
    // 以为还没处理。
    if (applyMode === "host" && isVideoPrompt && shotContext) {
      const list = Array.isArray(proposal.payload.shots)
        ? (proposal.payload.shots as { shotIndex?: number; prompt?: string }[])
        : [];
      const hit = list.find(item => Number(item?.shotIndex) === shotContext.shotIndex);
      const text = String(hit?.prompt ?? "");
      if (!text.trim()) {
        setError("这条提案没带提示词正文，没法应用。");
        return;
      }
      onShotPromptApplied?.(shotContext.shotIndex, text);
      try {
        const next = await discardAgentProposal(proposal.id);
        setProposals(prev => prev.map(item => (item.id === next.id ? next : item)));
        // 导演台的 storyboard 有 500ms 防抖自动保存（useStoryboardProject 里那个
        // dirty → saveDraft 的 effect），所以这里不能再说「保存后才生效」。
        announce(`已填进镜 ${shotContext.shotIndex}，改动会自动保存`);
      } catch (cause) {
        setError(`提示词已经填进编辑器了，但这条提案没能标记为已采用：${String(cause)}`);
      }
      return;
    }
    // 跑前确认：这个阶段已经有产出时，「应用」等于整段覆盖用户自己写的那份文字。
    // 服务端每个阶段只存一份 stage output，没有版本历史，覆盖了就找不回来 ——
    // 所以先问一句（对应 director_master 的 skillConfirm，同一个位置）。
    if (!isVideoPrompt && stageOutput?.trim()) {
      const nextText = stageTextOf(proposal.payload).trim();
      if (nextText && nextText !== stageOutput.trim()) {
        const ok = await confirm({
          title: "用 Agent 的版本覆盖这个阶段？",
          body: "这个阶段现有的文字会被整段替换，旧版本不会自动备份。想留的话，先把现在的文字复制出来。",
          confirmText: "覆盖并应用",
          danger: true,
        });
        if (!ok) return;
      }
    }
    try {
      const shotFields = isShotDetail ? shotFieldsOf(proposal.payload) : null;
      const next = await applyAgentProposal(
        proposal.id,
        isShotDetail && shotContext && shotFields
          ? { kind: "shot", shotId: shotContext.shotId, fields: shotFields, shotIndex: shotContext.shotIndex }
          : isVideoPrompt && shotContext
            ? { kind: "shot", shotId: shotContext.shotId, field: "video_prompt", shotIndex: shotContext.shotIndex }
            : { kind: "stage", projectId, stageKey },
      );
      setProposals(prev => prev.map(item => (item.id === next.id ? next : item)));
      if (isShotDetail && shotContext && shotFields) {
        const columns = Object.keys(shotFields).length;
        // 表格里那一行还是旧值：把写进去的列回传，宿主自己合并（别整表重拉，会丢未保存的编辑）。
        onShotFieldsApplied?.(shotContext.shotIndex, shotFields);
        announce(`已写入镜 ${shotContext.shotIndex} 的 ${columns} 个字段`);
      } else if (isVideoPrompt && shotContext) {
        // 把服务端真正写进去的那条文本回传给宿主 —— payload 里可能有多镜，
        // 挑的是与当前镜头同号的那条（服务端也是这么挑的）。
        const list = Array.isArray(proposal.payload.shots) ? (proposal.payload.shots as { shotIndex?: number; prompt?: string }[]) : [];
        const hit = list.find(item => Number(item?.shotIndex) === shotContext.shotIndex);
        onShotPromptApplied?.(shotContext.shotIndex, String(hit?.prompt ?? ""));
        announce(`已应用到镜 ${shotContext.shotIndex}`);
      } else {
        // 阶段类（资产提示词、剧本、分镜表……）写的是 studio_stage_outputs。
        // 宿主编辑器里的正文还是旧值 —— 不回传的话用户会以为没写成功。
        const text = stageTextOf(proposal.payload);
        onStageApplied?.(stageKey, text);
        announce(text ? "已写入这个阶段，编辑器已更新" : "已应用");
      }
    } catch (cause) {
      setError(`应用失败：${String(cause)}`);
    }
  };

  const discard = async (proposal: AgentProposal) => {
    try {
      const next = await discardAgentProposal(proposal.id);
      setProposals(prev => prev.map(item => (item.id === next.id ? next : item)));
      announce("已丢弃");
    } catch (cause) {
      setError(`丢弃失败：${String(cause)}`);
    }
  };

  const body = (
    <div className="agent-shell">
      <aside className="agent-side">
        <div className="agent-pickers">
          {/* 宿主已经定了项目就别再给一个能改的下拉 —— 选错项目会让会话挂到别人名下 */}
          {!fixedProjectId && (
            <label className="agent-field">
              <span>项目</span>
              <Select
                ariaLabel="项目"
                value={projectId || NONE_PROJECT}
                options={
                  projects.length === 0
                    ? [{ value: NONE_PROJECT, label: "（没有项目）" }]
                    : projects.map(project => ({ value: project.id, label: project.title }))
                }
                onValueChange={next => {
                  if (next === NONE_PROJECT) return;
                  setProjectId(next);
                }}
              />
            </label>
          )}
          {/* 宿主已经定了阶段（短剧流水线里左侧导轨就是阶段导航），再给一个下拉只会
              和宿主打架：这里改的只是本面板内 state，宿主的当前阶段并没有跟着走。 */}
          {!fixedStageKey && (
            <label className="agent-field">
              <span>阶段</span>
              <Select
                ariaLabel="阶段"
                value={stageKey}
                options={
                  stages.length === 0
                    ? [{ value: "board", label: "分镜板" }]
                    : stages.map(stage => ({ value: stage.key, label: stage.label }))
                }
                onValueChange={setStageKey}
              />
            </label>
          )}
          {(() => {
            const stage = stages.find(item => item.key === stageKey);
            const chips = stage && stage.skills.length >= 2 ? stage.skills : [];
            if (!stage || (chips.length === 0 && !onOpenSkills)) return null;
            return (
              <div className="agent-field agent-skills-field">
                <span className="agent-skills-head">
                  技能
                  {onOpenSkills && (
                    <button
                      type="button"
                      className="agent-skill-plaza"
                      onClick={onOpenSkills}
                      title="在技能广场看提示词原文、安装或删除技能包"
                    >
                      广场
                    </button>
                  )}
                </span>
                {chips.length > 0 && (
                  <div className="agent-skills" role="radiogroup" aria-label="技能">
                    {chips.map(skill => (
                      <button
                        key={skill.id}
                        type="button"
                        role="radio"
                        aria-checked={skillId === skill.id}
                        className={`agent-skill${skillId === skill.id ? " is-active" : ""}`}
                        title={skill.id}
                        onClick={() => selectSkill(skill.id)}
                      >
                        {skill.label}
                        {skill.source === "pack" && <em className="agent-skill-pack">包</em>}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            );
          })()}
        </div>
        <div className="agent-sessions-head">
          <span>对话</span>
          <button type="button" className="agent-icon-btn" onClick={() => void startSession()} title="新建对话" aria-label="新建对话">
            <Plus size={14} />
          </button>
        </div>
        <ul className="agent-sessions">
          {sessions.length === 0 && <li className="agent-empty">还没有对话。下面输入一句话就能开始。</li>}
          {sessions.map(session => (
            <li key={session.id} className={session.id === sessionId ? "is-active" : undefined}>
              <button type="button" className="agent-session-btn" onClick={() => setSessionId(session.id)} aria-current={session.id === sessionId}>
                <span className="agent-session-title">{session.title || "未命名"}</span>
                <span className="agent-session-count">{session.messageCount}</span>
              </button>
              <button
                type="button"
                className="agent-icon-btn agent-session-del"
                onClick={() => void removeSession(session)}
                title={`删除对话 ${session.title}`}
                aria-label={`删除对话 ${session.title}`}
              >
                <Trash2 size={12} />
              </button>
            </li>
          ))}
        </ul>
        <div className="agent-settings">
          <label className="agent-setting-row">
            <span>历史轮数</span>
            <Select
              ariaLabel="每次带多少条历史"
              value={String(historyLimit)}
              options={[10, 20, 40, 80].map(n => ({ value: String(n), label: `${n} 条` }))}
              onValueChange={next => changeHistoryLimit(Number(next))}
            />
          </label>
          <label className="agent-setting-row">
            <span>响应超时</span>
            <Select
              ariaLabel="等模型回应最多多少秒"
              value={String(replyTimeout)}
              options={[30, 60, 120].map(n => ({ value: String(n), label: `${n} 秒` }))}
              onValueChange={next => changeReplyTimeout(Number(next))}
            />
          </label>
          <label className="agent-setting">
            <input type="checkbox" checked={autoCollapseThinking} onChange={toggleAutoCollapseThinking} />
            <span>回答完自动收起思考过程</span>
          </label>
        </div>
      </aside>

      <section className="agent-main" aria-label="对话内容">
        {/* 折叠提示放在滚动区外面：它会「贴顶」常驻。放里面的话，
            stream 一钉到底就把它滚走了 —— 而长会话恰恰总是钉在底部的。 */}
        {foldedNote && (
          <div className="agent-folded">
            <ScrollText size={12} aria-hidden="true" />
            <span>{foldedNote}</span>
          </div>
        )}
        <div className="agent-stream" ref={streamRef}>
          {messages.length === 0 && !loading && (
            <div className="agent-hint">
              <Bot size={28} />
              <p>问它这一版剧本哪里不通顺、让它在现有约束下改一镜提示词，或者说清你要什么风格。</p>
              <p className="agent-hint-note">它只会给提案，不会直接改你的项目 —— 你点「应用」才写进去。</p>
            </div>
          )}
          {messages.map(message => (
            <article key={message.id} className={`agent-msg is-${message.role}`}>
              {message.role === "assistant" && message.thinking && (
                <details className="agent-think" open={Boolean(message.streaming) || !autoCollapseThinking}>
                  <summary>思考</summary>
                  <p>{message.thinking}</p>
                </details>
              )}
              {message.content && <div className="agent-bubble">{message.content}</div>}
              {message.streaming && message.content && message.status && (
                <div className="agent-status" aria-live="polite">
                  <Loader2 size={12} className="agent-spin" /> {message.status}
                </div>
              )}
              {message.streaming && !message.content && (
                <div className="agent-bubble agent-bubble-wait" aria-live="polite">
                  <Loader2 size={12} className="agent-spin" /> {message.status || "正在想…"}
                </div>
              )}
              {message.steps && message.steps.length > 0 && (
                <details className="agent-steps" open={Boolean(message.streaming)}>
                  <summary>
                    执行步骤 {message.steps.filter(item => item.state !== "running").length}/{message.steps.length}
                  </summary>
                  <ul>
                    {message.steps.map(item => (
                      <li key={item.id} className={`agent-step is-${item.state}`}>
                        {item.state === "running"
                          ? <Loader2 size={12} className="agent-spin" aria-hidden="true" />
                          : item.state === "failed"
                            ? <X size={12} aria-hidden="true" />
                            : <Check size={12} aria-hidden="true" />}
                        <span>{item.label}</span>
                      </li>
                    ))}
                  </ul>
                </details>
              )}
              {message.error && (
                <div className="agent-error" role="alert">
                  <strong>{message.error.message}</strong>
                  {message.error.hint && <span>{message.error.hint}</span>}
                </div>
              )}
            </article>
          ))}

          {pending.length > 0 && (
            <div className="agent-proposals">
              {pending.map(proposal => (
                <ProposalCard
                  key={proposal.id}
                  proposal={proposal}
                  onApply={() => void applyProposal(proposal)}
                  onDiscard={() => void discard(proposal)}
                  applyLabel={
                    (proposal.tool === "propose_video_prompts" || proposal.tool === "propose_shot_detail") && shotContext
                      ? `应用到镜 ${shotContext.shotIndex}`
                      : "应用"
                  }
                  compareIndex={shotContext?.shotIndex}
                  comparePrompt={shotContext?.currentPrompt}
                />
              ))}
            </div>
          )}
        </div>

        {error && (
          <div className="agent-banner" role="alert">
            <span>{error}</span>
            <button type="button" className="agent-icon-btn" onClick={() => setError(null)} aria-label="关闭提示"><X size={12} /></button>
          </div>
        )}

        {/* 有镜头上下文时说一句写到哪 —— 不然用户不知道「应用」会改哪一行 */}
        {shotContext && (
          <p className="agent-scope">
            当前镜头：镜 {shotContext.shotIndex}。视频提示词提案会写到这一镜。
          </p>
        )}
        {!shotContext && !!stageOutput?.trim() && (
          <p className="agent-scope">当前阶段已有产出，Agent 会在它的基础上改，不会推倒重写。</p>
        )}

        <div className="agent-composer">
          <textarea
            className="agent-input"
            value={input}
            onChange={event => setInput(event.target.value)}
            onKeyDown={event => {
              // Enter 发送、Shift+Enter 换行 —— 聊天框的通行约定
              if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                void send();
              }
            }}
            placeholder={busy ? "正在回答…" : "说说你要什么。Enter 发送，Shift+Enter 换行。"}
            aria-label="给 Agent 的消息"
            rows={3}
          />
          <div className="agent-composer-actions">
            {busy ? (
              <button type="button" className="agent-btn" onClick={stop}><Square size={12} /> 停止</button>
            ) : (
              <button type="button" className="agent-btn is-primary" onClick={() => void send()} disabled={!input.trim()}>
                <Send size={12} /> 发送
              </button>
            )}
          </div>
        </div>
      </section>
    </div>
  );

  if (embedded) return <div className="agent-embedded">{body}</div>;
  return (
    <Shell title="Agent 助手" subtitle="按阶段对话 · 只给提案，你确认后才写入项目" onClose={onClose}>
      {body}
    </Shell>
  );
}

function ProposalCard({
  proposal,
  onApply,
  onDiscard,
  applyLabel = "应用",
  compareIndex,
  comparePrompt,
}: {
  proposal: AgentProposal;
  onApply: () => void;
  onDiscard: () => void;
  applyLabel?: string;
  /** 当前选中镜的镜号，只有同号那条才做前后对比 */
  compareIndex?: number;
  comparePrompt?: string;
}) {
  const payload = proposal.payload;
  const shots = Array.isArray(payload.shots) ? (payload.shots as { shotIndex?: number; prompt?: string; durationSec?: number; cameraMove?: string }[]) : [];
  const label = TOOL_LABELS[proposal.tool] ?? proposal.tool;
  const name = typeof payload.name === "string" ? payload.name : "";
  const prompt = typeof payload.prompt === "string" ? payload.prompt : "";
  const note = typeof payload.note === "string" ? payload.note : "";
  // 阶段正文与选题候选没有 prompt 字段，卡片得按各自的形状渲染。
  const stageText = typeof payload.text === "string" ? payload.text : "";
  const options = Array.isArray(payload.options) ? (payload.options as { title?: string; pitch?: string }[]) : [];
  const detailRows =
    proposal.tool === "propose_shot_detail"
      ? SHOT_DETAIL_FIELDS.map(item => ({ label: item.label, value: String(payload[item.key] ?? "").trim() })).filter(
          row => row.value.length > 0,
        )
      : [];
  const detailSeconds = proposal.tool === "propose_shot_detail" ? Number(payload.durationSec) : NaN;
  const hasBefore = Boolean(comparePrompt && comparePrompt.trim());

  return (
    <article className="agent-card">
      <header className="agent-card-head">
        <span className="agent-card-kind">{label}</span>
        {name && <span className="agent-card-name">{name}</span>}
        <span className="agent-card-tag">提案</span>
      </header>
      {prompt && <p className="agent-card-prompt">{prompt}</p>}
      {stageText && <p className="agent-card-prompt is-block">{stageText}</p>}
      {options.length > 0 && (
        <ol className="agent-card-shots">
          {options.map((option, index) => (
            <li key={`option-${index}`}>
              <span className="agent-card-shot-index">{index + 1}</span>
              <span className="agent-card-prompt">{option.title ?? ""}</span>
              {option.pitch && <span className="agent-card-meta">{option.pitch}</span>}
            </li>
          ))}
        </ol>
      )}
      {detailRows.length > 0 && (
        <ul className="agent-card-fields">
          {detailRows.map(row => (
            <li key={row.label}>
              <span className="agent-card-field-label">{row.label}</span>
              <span className="agent-card-prompt">{row.value}</span>
            </li>
          ))}
          {Number.isFinite(detailSeconds) && detailSeconds > 0 && (
            <li>
              <span className="agent-card-field-label">时长</span>
              <span className="agent-card-prompt">{detailSeconds}s</span>
            </li>
          )}
        </ul>
      )}
      {shots.length > 0 && (
        <ol className="agent-card-shots">
          {shots.map((shot, index) => {
            const shotNo = shot.shotIndex ?? index + 1;
            // 只有被指到的那一镜有「原来是什么」可比；其余镜这边不知道现状
            const comparable = hasBefore && shotNo === compareIndex;
            const changed = comparable && shot.prompt !== comparePrompt;
            return (
              <li key={`${shot.shotIndex ?? index}`}>
                <span className="agent-card-shot-index">镜 {shotNo}</span>
                {changed ? (
                  <span className="agent-card-diff">
                    <span className="agent-card-before">原来是：{comparePrompt}</span>
                    <span className="agent-card-prompt">改成：{shot.prompt}</span>
                  </span>
                ) : (
                  <span className="agent-card-prompt">{shot.prompt}</span>
                )}
                {typeof shot.durationSec === "number" && <span className="agent-card-meta">{shot.durationSec}s</span>}
                {shot.cameraMove && <span className="agent-card-meta">{shot.cameraMove}</span>}
              </li>
            );
          })}
        </ol>
      )}
      {note && <p className="agent-card-note">{note}</p>}
      <footer className="agent-card-actions">
        <button type="button" className="agent-btn is-primary" onClick={onApply}><Check size={12} /> {applyLabel}</button>
        <button type="button" className="agent-btn" onClick={onDiscard}><X size={12} /> 丢弃</button>
      </footer>
    </article>
  );
}

/**
 * 阶段上下文。
 *
 * 服务端不查业务表（Agent 模块因此不懂项目结构），代价是这边得说清这一阶段
 * 模型该知道什么。现在只给「你在哪个阶段、这个项目叫什么」这种最小信息，
 * 具体数据留到各阶段接入时按需补 —— 一次塞太多反而让模型抓不住重点。
 */
function buildStageContext(stageKey: string, projectId: string, shotContext?: AgentShotContext, stageOutput?: string): string {
  const project = projectId ? `项目 ${projectId}` : "当前项目";
  const parts = [`${project}，阶段 ${stageKey}。`];
  if (shotContext) {
    // 用户选中某一镜时把这件事告诉模型，否则它只能泛泛谈「某一镜」，用户还得
    // 自己把镜号翻出来。现状一起给，模型才知道是「改写」还是「新建」。
    const current = shotContext.currentPrompt?.trim();
    parts.push(
      current
        ? `用户当前选中镜 ${shotContext.shotIndex}，这一镜现有的视频提示词是：「${current}」。如果他要改这一镜，请产出针对镜 ${shotContext.shotIndex} 的提案。`
        : `用户当前选中镜 ${shotContext.shotIndex}，这一镜还没有视频提示词。`,
    );
  }
  if (!shotContext) {
    const current = stageOutput?.trim();
    if (current) {
      // 这一阶段已经有正文了。告知「在此基础上改」而不是重写 —— 否则模型会把
      // 用户调好半天的措辞整段换掉。截断到 800 字，长脚本只取开头够它判断风格。
      const clipped = current.length > 800 ? `${current.slice(0, 800)}…（后面还有，略）` : current;
      parts.push(`这个阶段现有的产出是：「${clipped}」。如果用户要改，请在这份产出的基础上修改，不要推倒重写、也不要丢掉他没提到的部分。`);
    }
  }
  return parts.join("");
}

/**
 * 从阶段类提案里取正文。
 *
 * 与服务端 `resolveProposalText` 的 stage 分支对齐：优先 `prompt`，其次 `content`。
 * `propose_asset_prompt` 产的是 `{ kind, name, prompt, negative, note }` ——
 * negative 不进正文（它属于另一栏），只取 prompt。
 */
function stageTextOf(payload: Record<string, unknown>): string {
  if (typeof payload.text === "string" && payload.text.trim()) return payload.text;
  const options = Array.isArray(payload.options) ? payload.options : [];
  if (options.length) {
    // 与服务端 resolveProposalText 的编号规则一致，跑前确认才能比对出「确实变了」。
    return options
      .map((item, index) => {
        const option = (item ?? {}) as Record<string, unknown>;
        const title = String(option.title ?? "").trim();
        const pitch = String(option.pitch ?? "").trim();
        return title ? `${index + 1}. ${title}${pitch ? ` — ${pitch}` : ""}` : "";
      })
      .filter(line => line.length > 0)
      .join("\n");
  }
  const text = payload.prompt ?? payload.content;
  return typeof text === "string" ? text : "";
}

/** 把「镜头细节」提案摊成 { 列名: 值 }，空字段丢掉 —— 写空会清掉用户已填的内容。 */
function shotFieldsOf(payload: Record<string, unknown>): Record<string, string | number> | null {
  const fields: Record<string, string | number> = {};
  for (const item of SHOT_DETAIL_FIELDS) {
    const value = payload[item.key];
    if (typeof value === "string" && value.trim()) fields[item.column] = value;
  }
  const seconds = Number(payload.durationSec);
  if (Number.isFinite(seconds) && seconds > 0) fields.duration_sec = seconds;
  return Object.keys(fields).length > 0 ? fields : null;
}
