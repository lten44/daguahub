import { shouldProtectUnsaved, stripEdgeRuntimeFields, stripNodeRuntimeFields } from "./canvasPersist";
import { maxNodeId, restoreCanvasEdges, restoreCanvasNodes } from "./canvasRestore";
import { useCanvasLoad } from "./useCanvasLoad";
import { useCanvasActions } from "./useCanvasActions";
import { removeNodes } from "./canvasDelete";
import { useCanvasShortcuts } from "./useCanvasShortcuts";
import { CanvasTopBar } from "./CanvasTopBar";
import { CanvasOverlays } from "./CanvasOverlays";
import { CanvasFooter } from "./CanvasFooter";
import { CanvasDialogs } from "./CanvasDialogs";
import { useCanvasMenuHandlers } from "./useCanvasMenuHandlers";
import {
  duplicateNodeFrom,
  reuseParamsFrom,
  showAllHidden as showAllHiddenNodes,
  splitEdgeAt,
  toggleNodeHidden as setNodeHidden,
  toggleNodeLock as toggleNodeLockNodes,
  ungroupNodes,
} from "./canvasNodeOps";
import { useCanvasAutosave } from "./useCanvasAutosave";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Background,
  BackgroundVariant,
  Controls,
  ReactFlow,
  ReactFlowProvider,
  MiniMap,
  addEdge,
  useEdgesState,
  useNodesState,
  useReactFlow,
  type Connection,
  type Edge,
  type EdgeTypes,
  type NodeTypes,
  SelectionMode,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import {
  Check,
  ChevronDown,
  ClipboardPaste,
  Copy,
  Cpu,
  Download,
  Eye,
  EyeOff,
  FileDown,
  FileJson,
  FolderOpen,
  Image as ImageIcon,
  Layers,
  LayoutGrid,
  Lock,
  Maximize2,
  MemoryStick,
  MousePointer2,
  Music2,
  Pencil,
  Play,
  Plus,
  RotateCcw,
  Scissors,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Unlock,
  UploadCloud,
  Video,
  X,
} from "lucide-react";
import type { ModelDescriptor, WorkflowProfile } from "@daguahub/core";
import {
  cleanupMemory,
  createCanvas,
  deleteCanvas,
  fetchCanvas,
  fetchCanvases,
  fetchHealth,
  fetchMemoryStatus,
  fetchModels,
  fetchWorkflows,
  renameCanvas,
  saveCanvas,
  startComfy,
  type CanvasInfo,
  type MemoryStatus,
} from "../api";
import { AddNodeMenu } from "../AddNodeMenu";
import { CanvasConnectionLine } from "../CanvasConnectionLine";
import { CanvasContext, type CanvasActions } from "../CanvasContext";
import { CanvasEdge } from "../CanvasEdge";
import {
  AssetPanel,
  ConfigPanel,
  PromptPanel,
  ResourcePanel,
  TemplatePanel,
} from "../CanvasPanels";
import type { HardwareRecommendation } from "../api";
import { AboutDialog } from "../AboutDialog";
import { WorkspaceNav, WORKSPACE_LABELS } from "../WorkspaceNav";
import { ensureLiveRegions } from "../ui/live";
import { useVisibleInterval } from "../ui/useVisibleInterval";
import { ExtensionsWorkspace } from "../extensions/ExtensionsWorkspace";
import { VoiceWorkspace } from "../voices/VoiceWorkspace";
import { SkillPlazaWorkspace } from "../skills/SkillPlazaWorkspace";
import { AgentPanel } from "../studio/AgentPanel";
import { StudioWorkspace } from "../studio/StudioWorkspace";
import { BoardWorkspace } from "../studio/BoardWorkspace";
import { EpisodesWorkspace } from "../studio/EpisodesWorkspace";
import { WorkbenchWorkspace } from "../workbench/WorkbenchWorkspace";
import { CatalogWorkspace } from "../CatalogWorkspace";
import { DirectorWorkspace } from "../DirectorWorkspace";
import { AssetHub } from "../assets/AssetHub";
import { EditorWorkspace } from "../editor/EditorWorkspace";
import { ModelCenter } from "../modelhub/ModelCenter";
import { HomeWorkspace } from "../home/HomeWorkspace";
import { PipelineWorkspace } from "../pipeline/PipelineWorkspace";
import { TaskQueue } from "../TaskQueue";
import { storyboardCanvasPlan } from "../storyboardCanvasPlan";
import type { Storyboard, StoryboardShot } from "../api";
import { SettingsDialog, type CanvasPrefs } from "../SettingsDialog";
import { CanvasLibraryDialog } from "../CanvasLibraryDialog";
import type { CanvasTemplate } from "../templates";
import { WorkspacePanels } from "./WorkspacePanels";
import { CanvasToolbar } from "../CanvasToolbar";
import { ContextMenu, type ContextMenuItem } from "../ContextMenu";
import { buildContextMenu, type CanvasMenuState, type ContextMenuHandlers } from "./contextMenuItems";
import { useCanvasClipboard } from "./useCanvasClipboard";
import { GenerationNode } from "../GenerationNode";
import { GroupNode } from "../GroupNode";
import { Lightbox } from "../Lightbox";
import { MediaNode } from "../MediaNode";
import { nodeSizeForType, nodeTypeForKind } from "../nodePlacement";
import { useCanvasArrange } from "./useCanvasArrange";
import { useCanvasConnections } from "./useCanvasConnections";
import { useCanvasAssets } from "./useCanvasAssets";
import { useCanvasInsert } from "./useCanvasInsert";
import { useCanvasDocumentActions } from "./useCanvasDocumentActions";
import { INITIAL_DATA, makeNodeData } from "./nodeData";
import { TextNode } from "../TextNode";
import { ThemePanel } from "../ThemePanel";
import { useTheme } from "../theme";
import { useConfirm } from "../ui/ConfirmDialog";
import { withViewTransition } from "../ui/viewTransition";
import { useCanvasHistory } from "../useCanvasHistory";
import type {
  CanvasNode,
  GenerationData,
  GenerationOutput,
  MediaData,
  NodeKind,
  TextData,
} from "../types";
import "../styles/index.css";
import { CanvasLoadGuard } from "../canvasPersistence";

const FALLBACK_MODELS: ModelDescriptor[] = [
  {
    id: "qwen21-pro",
    name: "Qwen 2.1 Pro",
    provider: "comfyui",
    modes: ["t2i", "i2i"],
    available: true,
    eta: "约 30 秒 @512/20 步",
    description: "Qwen-Image 2.1 int8",
  },
  {
    id: "qwen21-fast",
    name: "Qwen 2.1 Fast",
    provider: "comfyui",
    modes: ["t2i"],
    available: true,
    eta: "约 15 秒 @512/8 步",
    description: "turbo LoRA + 8 步",
  },
];

const nodeTypes = {
  generation: GenerationNode,
  media: MediaNode,
  text: TextNode,
  group: GroupNode,
} as NodeTypes;

const edgeTypes = {
  canvas: CanvasEdge,
} as EdgeTypes;

const INITIAL_NODES: CanvasNode[] = [
  {
    id: "node-1",
    type: "generation",
    position: { x: 80, y: 80 },
    data: INITIAL_DATA as unknown as Record<string, unknown>,
  },
];

type MenuState = CanvasMenuState;

type AddMenuState = { x: number; y: number } | null;

function formatGb(bytes?: number) {
  if (!bytes) return "—";
  return (bytes / 1024 ** 3).toFixed(1);
}

export function CanvasWorkspace() {
  const confirmAction = useConfirm();
  const [nodes, setNodes, onNodesChange] = useNodesState<CanvasNode>(INITIAL_NODES);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([]);
  const [models, setModels] = useState<ModelDescriptor[]>(FALLBACK_MODELS);
  const [workflows, setWorkflows] = useState<WorkflowProfile[]>([]);
  const [memory, setMemory] = useState<MemoryStatus | null>(null);
  const [health, setHealth] = useState<{ ok: boolean; comfy: boolean } | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const toastRef = useRef<HTMLDivElement | null>(null);
  const [loaded, setLoaded] = useState(false);
  const loadGuard = useRef(new CanvasLoadGuard());
  const switchingCanvas = useRef(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [loadError, setLoadError] = useState(false);
  const [middlePan, setMiddlePan] = useState(false);
  const [activePanel, setActivePanelState] = useState<
    "home" | "production" | "prompts" | "extensions" | "pipeline" | "editor" | "workbench" | "studio" | "board" | "episodes" | "assets" | "assetHub" | "modelCenter" | "canvas" | "voices" | "agent" | "skills" | "catalog" | "config" | "templates" | "resources" | "director" | "theme" | "about" | "settings" | null
  >(() => {
    if (typeof window === "undefined") return null;
    const panel = new URLSearchParams(window.location.search).get("panel");
    const allowed = ["home", "production", "prompts", "extensions", "pipeline", "editor", "workbench", "studio", "board", "episodes", "assets", "assetHub", "modelCenter", "voices", "agent", "skills", "catalog", "config", "templates", "resources", "director", "theme", "about", "settings"];
    return panel && allowed.includes(panel) ? (panel as "prompts") : null;
  });
  // 从任意面板跳到技能广场时记住来路，关掉广场退回原面板，而不是一路掉回画布。
  const [panelBeforeSkills, setPanelBeforeSkills] = useState<string | null>(null);
  const openSkills = useCallback(() => {
    setPanelBeforeSkills(typeof activePanel === "string" ? activePanel : null);
    setActivePanelState("skills");
  }, [activePanel]);
  const closeSkills = useCallback(() => {
    const back = panelBeforeSkills;
    setPanelBeforeSkills(null);
    setActivePanelState((back ?? null) as Parameters<typeof setActivePanelState>[0]);
  }, [panelBeforeSkills]);
  // 面板切换是整块视图替换：包一次 View Transition，动画结束后把焦点交给主区域。
  const setActivePanel = useCallback((next: Parameters<typeof setActivePanelState>[0]) => {
    const target = typeof next === "function" ? null : next;
    withViewTransition(() => setActivePanelState(next), {
      focusSelector: target === null ? null : "#dg-main",
    });
  }, []);
  // 模型中心的初始 tab（音频工作台跳过来装音乐模型时带「音乐」）；undefined = 默认「全部」。
  const [resourceTab, setResourceTab] = useState<string | undefined>(undefined);
  const openResources = useCallback((tab?: string) => {
    setResourceTab(tab);
    setActivePanel("resources");
  }, [setActivePanel]);
  // 常驻播报区：必须在任何提示出现之前就存在，读屏才会捕获后续文本变化。
  useEffect(() => {
    ensureLiveRegions();
  }, []);
  useEffect(() => {
    if (typeof window === "undefined") return;
    const url = new URL(window.location.href);
    if (activePanel) url.searchParams.set("panel", activePanel);
    else url.searchParams.delete("panel");
    window.history.replaceState(null, "", url.toString());
  }, [activePanel]);
  // 单页应用在面板切换时同步 <title>：浏览器标签与读屏都靠它区分当前页面。
  useEffect(() => {
    if (typeof document === "undefined") return;
    const label = activePanel ? WORKSPACE_LABELS[activePanel] : "自由画布";
    document.title = label ? `${label} · DAGUA工作台` : "DAGUA工作台";
  }, [activePanel]);
  const [studioHandoff, setStudioHandoff] = useState("");
  // 自动保存状态由 useCanvasAutosave 统一管理（保存逻辑与状态机有单测）。
  const [canvasId, setCanvasId] = useState("main");
  const [canvasName, setCanvasName] = useState("画布1");
  const [canvases, setCanvases] = useState<CanvasInfo[]>([]);
  const [canvasMenuOpen, setCanvasMenuOpen] = useState(false);
  const [canvasLibraryOpen, setCanvasLibraryOpen] = useState(false);
  const [zoom, setZoom] = useState(1);
  const directorOpen = activePanel === "director";
  const themeOpen = activePanel === "theme";
  const aboutOpen = activePanel === "about";
  const settingsOpen = activePanel === "settings";
  const directorSave = useRef<(() => Promise<boolean>) | null>(null);
  const workspaceNavigating = useRef(false);
  const [settingsSeen, setSettingsSeen] = useState(() => {
    try {
      return localStorage.getItem("daguahub:settings-seen") === "1";
    } catch {
      return true;
    }
  });
  const [canvasPrefs, setCanvasPrefs] = useState<CanvasPrefs>(() => {
    try {
      const raw = localStorage.getItem("daguahub:canvas-prefs");
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<CanvasPrefs>;
        return {
          minimap: parsed.minimap !== false,
          snap: parsed.snap !== false,
          gridSize: parsed.gridSize === 10 || parsed.gridSize === 40 ? parsed.gridSize : 20,
        };
      }
    } catch {
      // use defaults
    }
    return { minimap: true, snap: true, gridSize: 20 };
  });
  // 依赖数组必须稳定：直接内联新数组会让 effect 每次渲染都重跑，防抖永远等不到静默窗口。
  const autosaveWatch = useMemo(() => [canvasId, canvasName, nodes, edges], [canvasId, canvasName, nodes, edges]);
  const autosave = useCanvasAutosave({
    enabled: loaded,
    canSave: () => loadGuard.current.canSave(canvasId),
    watch: autosaveWatch,
    save: async () => {
      await saveCanvas(stripNodeRuntimeFields(nodes), stripEdgeRuntimeFields(edges), canvasId, canvasName);
    },
  });
  const { saveState, savedAt } = autosave;
  useCanvasLoad({
    canvasId,
    attempt: loadAttempt,
    guard: loadGuard,
    apply: (savedNodes, savedEdges, name) => {
      setNodes(restoreCanvasNodes(savedNodes));
      setEdges(restoreCanvasEdges(savedEdges));
      nextId.current = maxNodeId(savedNodes) + 1;
      setCanvasName(name);
    },
    onStart: () => {
      setLoaded(false);
      setLoadError(false);
    },
    onLoaded: (updatedAt) => {
      autosave.markSaved(updatedAt);
      setLoaded(true);
    },
    onFailed: (message) => {
      autosave.markError();
      setLoadError(true);
      setToast(message);
    },
    rememberAt: (id) => localStorage.setItem("daguahub:active-canvas", id),
  });

  useEffect(() => {
    try {
      localStorage.setItem("daguahub:canvas-prefs", JSON.stringify(canvasPrefs));
    } catch {
      // ignore storage failures
    }
  }, [canvasPrefs]);
  const [dropActive, setDropActive] = useState(false);
  const [lightbox, setLightbox] = useState<{
    outputs: GenerationOutput[];
    index: number;
  } | null>(null);
  const uploadRef = useRef<HTMLInputElement>(null);
  const importRef = useRef<HTMLInputElement>(null);
  const dragDepth = useRef(0);
  const [menu, setMenu] = useState<MenuState>(null);
  const [addMenu, setAddMenu] = useState<AddMenuState>(null);
  const nextId = useRef(2);
  const didFit = useRef(false);
  const { palette } = useTheme();
  const { screenToFlowPosition, fitView, setViewport } = useReactFlow<
    CanvasNode,
    Edge
  >();
  const history = useCanvasHistory(nodes, edges, setNodes, setEdges, loaded);

  const focusNode = useCallback(
    (id: string) => {
      setNodes((current) =>
        current.map((node) => ({ ...node, selected: node.id === id })),
      );
      const node = nodes.find((item) => item.id === id);
      if (node) {
        void fitView({ nodes: [node], padding: 1.1, maxZoom: 1.1, duration: 300 });
      }
      setActivePanel(null);
    },
    [fitView, nodes, setNodes],
  );

  const openLightbox = useCallback(
    (outputs: GenerationOutput[], index = 0) => {
      if (!outputs.length) return;
      setLightbox({ outputs, index });
    },
    [],
  );

  const getConnections = useCallback(
    (nodeId: string) => {
      const sources = edges
        .filter((edge) => edge.target === nodeId)
        .map((edge) => nodes.find((node) => node.id === edge.source))
        .filter((node): node is CanvasNode => Boolean(node));
      const promptNode = sources.find((node) => node.type === "text");
      const target = nodes.find((node) => node.id === nodeId);
      const targetData = target?.data as Record<string, unknown> | undefined;
      const targetIsMusic = targetData?.mode === "t2m" || targetData?.mode === "cover";
      const referenceUrls: string[] = [];
      const referenceVideos: string[] = [];
      const referenceAudios: string[] = [];
      for (const source of sources) {
        const sourceData = source.data as Record<string, unknown>;
        if (source.type === "generation") {
          const outputs = Array.isArray(sourceData.outputs)
            ? (sourceData.outputs as GenerationOutput[])
            : [];
          for (const output of outputs) {
            if (output.kind === "image") referenceUrls.push(output.url);
            if (output.kind === "video") referenceVideos.push(output.url);
            if (output.kind === "audio") referenceAudios.push(output.url);
          }
          if (!outputs.length) {
            if (typeof sourceData.imageUrl === "string") {
              referenceUrls.push(sourceData.imageUrl);
            }
            if (typeof sourceData.videoUrl === "string") {
              referenceVideos.push(sourceData.videoUrl);
            }
          }
        } else if (source.type === "media") {
          if (typeof sourceData.url !== "string") continue;
          if (sourceData.kind === "image") referenceUrls.push(sourceData.url);
          if (sourceData.kind === "video") referenceVideos.push(sourceData.url);
          if (sourceData.kind === "audio") referenceAudios.push(sourceData.url);
        }
      }
      const connectedText =
        typeof promptNode?.data.text === "string"
          ? String(promptNode.data.text)
          : undefined;
      return {
        prompt: targetIsMusic ? undefined : connectedText,
        lyrics: targetIsMusic ? connectedText : undefined,
        referenceUrls: [...new Set(referenceUrls)],
        referenceVideos: [...new Set(referenceVideos)],
        referenceAudios: [...new Set(referenceAudios)],
        sourceIds: sources.map((node) => node.id),
      };
    },
    [edges, nodes],
  );

  const refreshMemory = useCallback(async () => {
    try {
      const [nextMemory, nextHealth] = await Promise.all([
        fetchMemoryStatus(),
        fetchHealth(),
      ]);
      setMemory(nextMemory);
      setHealth(nextHealth);
    } catch {
      setMemory(null);
      setHealth(null);
    }
  }, []);

  useEffect(() => {
    refreshMemory();
  }, [refreshMemory]);
  // 顶栏的内存/健康指示每 2 秒刷一次；页面在后台时没人看，停下别白跑请求。
  useVisibleInterval(refreshMemory, 2_000);

  // ComfyUI 离线时本地生成一律不可用（云端 provider 仍可用）。顶栏那个状态点一下就把便携包拉起来。
  const [comfyStarting, setComfyStarting] = useState(false);
  const startLocalComfy = useCallback(async () => {
    if (comfyStarting) return;
    setComfyStarting(true);
    setToast("正在启动 ComfyUI，第一次加载模型要等一会儿…");
    try {
      const res = await startComfy();
      if (res.already) setToast("ComfyUI 已经在运行。");
    } catch (error) {
      setComfyStarting(false);
      setToast(error instanceof Error ? error.message : "启动 ComfyUI 失败，看一眼数据目录下的 logs。");
      return;
    }
    const began = Date.now();
    const timer = window.setInterval(() => {
      void fetchHealth()
        .then((next) => {
          setHealth(next);
          if (next.comfy) {
            window.clearInterval(timer);
            setComfyStarting(false);
            setToast("ComfyUI 已上线，可以出图了。");
          } else if (Date.now() - began > 120_000) {
            window.clearInterval(timer);
            setComfyStarting(false);
            setToast("ComfyUI 两分钟还没起来，去 logs 目录看启动日志。");
          }
        })
        .catch(() => undefined);
    }, 3_000);
  }, [comfyStarting, setToast]);

  // ComfyUI starts after the Hub. Refresh availability when it comes online,
  // so a model checked during startup does not remain disabled until reload.
  useEffect(() => {    let cancelled = false;
    Promise.all([fetchModels(), fetchWorkflows()]).then(([nextModels, nextWorkflows]) => {
      if (cancelled) return;
      if (nextModels.length) setModels(nextModels);
      setWorkflows(nextWorkflows);
    }).catch(error => {
      if (cancelled) return;
      console.error("模型目录读取失败", error);
      setToast("模型目录暂时无法读取，请检查本机服务后刷新。");
    });
    return () => { cancelled = true; };
  }, [health?.comfy]);

  useEffect(() => {
    let cancelled = false;
    fetchCanvases()
      .then((list) => {
        if (cancelled) return;
        setCanvases(list);
        const stored = localStorage.getItem("daguahub:active-canvas");
        const next = list.find((item) => item.id === stored) ?? list[0];
        if (next) {
          setCanvasId(next.id);
          setCanvasName(next.name);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);


  useEffect(() => {
    const protectUnsaved = (event: BeforeUnloadEvent) => {
      if (shouldProtectUnsaved(loaded, saveState)) event.preventDefault();
    };
    window.addEventListener("beforeunload", protectUnsaved);
    return () => window.removeEventListener("beforeunload", protectUnsaved);
  }, [loaded, saveState]);

  const persistCurrentCanvas = useCallback(async () => {
    await autosave.saveNow();
  }, [autosave]);

  const {
    savingBeforeSwitch,
    switchCanvas,
    createNewCanvas,
    renameAnyCanvas,
    deleteAnyCanvas,
  } = useCanvasActions({
    canvasId,
    canvasName,
    canvases,
    canSave: (id) => loadGuard.current.canSave(id),
    beginGuard: () => loadGuard.current.begin(),
    persist: persistCurrentCanvas,
    markSaveError: autosave.markError,
    setCanvases,
    setLoaded,
    resetFit: () => {
      didFit.current = false;
    },
    closeMenu: () => setCanvasMenuOpen(false),
    toast: setToast,
    activate: (id, name) => {
      setCanvasId(id);
      setCanvasName(name);
    },
    api: { create: createCanvas, rename: renameCanvas, remove: deleteCanvas },
    confirm: confirmAction,
    switchingRef: switchingCanvas,
  });

  useEffect(() => {
    if (!loaded || didFit.current) return;
    didFit.current = true;
    const timer = window.setTimeout(() => {
      void fitView({ padding: 0.22, maxZoom: 1, duration: 250 });
    }, 120);
    return () => window.clearTimeout(timer);
  }, [fitView, loaded]);

  useEffect(() => {
    const down = (event: PointerEvent) => {
      if (event.button === 1) setMiddlePan(true);
    };
    const up = () => setMiddlePan(false);
    window.addEventListener("pointerdown", down, true);
    window.addEventListener("pointerup", up, true);
    window.addEventListener("pointercancel", up, true);
    return () => {
      window.removeEventListener("pointerdown", down, true);
      window.removeEventListener("pointerup", up, true);
      window.removeEventListener("pointercancel", up, true);
    };
  }, []);

  useEffect(() => {
    const el = toastRef.current;
    if (!el) return;
    if (!toast) {
      if (el.matches(":popover-open")) el.hidePopover();
      return;
    }
    // 提示条走 popover="manual"：进 top layer 后不会被对话框盖住 —— 之前它是普通层
    // 的 z-index 90，而模态框在 top layer，一开对话框提示就整个消失。
    // manual 不带 light-dismiss，点别处不会误关，由这个定时器收尾。
    if (!el.matches(":popover-open")) el.showPopover();
    const timer = window.setTimeout(() => setToast(null), 3500);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const { newNode, addNodeAt, addAtCenter, addAssetAt, addNodeAfter } = useCanvasInsert({
    nodes,
    setNodes,
    setEdges,
    nextId,
    screenToFlowPosition,
  });

  const syncTargetMode = useCallback(
    (targetId: string, source: CanvasNode) => {
      const sourceData = source.data as Record<string, unknown>;
      const sourceOutputs = Array.isArray(sourceData.outputs)
        ? (sourceData.outputs as GenerationOutput[])
        : [];
      const hasImage =
        sourceData.kind === "image" ||
        typeof sourceData.imageUrl === "string" ||
        sourceOutputs.some((output) => output.kind === "image");
      const hasVideo =
        sourceData.kind === "video" ||
        typeof sourceData.videoUrl === "string" ||
        sourceOutputs.some((output) => output.kind === "video");
      const hasAudio =
        sourceData.kind === "audio" ||
        sourceOutputs.some((output) => output.kind === "audio");
      setNodes((current) =>
        current.map((node) => {
          if (node.id !== targetId || node.type !== "generation") return node;
          const data = node.data as Record<string, unknown>;
          const mode = String(data.mode ?? "t2i");
          const isVideoTarget =
            mode === "t2v" || mode === "i2v" || mode === "ref2v";
          const isMusicTarget = mode === "t2m" || mode === "cover";
          let nextMode = mode;
          let modelId = String(data.modelId ?? "");
          if (isMusicTarget && hasAudio) {
            nextMode = "cover";
            modelId = "yue2-int8";
          } else if (isVideoTarget && (hasVideo || hasAudio)) {
            nextMode = "ref2v";
            modelId = "h3-ref2v";
          } else if (isVideoTarget && hasImage) {
            if (mode === "t2v") {
              nextMode = "i2v";
              modelId = "h3-t2v";
            } else if (mode === "ref2v") {
              modelId = "h3-ref2v";
            }
          } else if (!isVideoTarget && hasImage && mode === "t2i") {
            nextMode = "i2i";
            modelId = String(data.modelId ?? "").startsWith("moss-")
              ? "moss-edit"
              : "qwen21-edit";
          }
          if (nextMode === mode && modelId === String(data.modelId ?? "")) {
            return node;
          }
          return {
            ...node,
            data: {
              ...data,
              mode: nextMode,
              modelId,
              ...(nextMode === "i2i" && modelId === "moss-edit"
                ? { steps: 30 }
                : {}),
            },
          };
        }),
      );
    },
    [setNodes],
  );

  const referenceNode = useCallback(
    (targetId: string, sourceId: string) => {
      if (targetId === sourceId) return false;
      const source = nodes.find((node) => node.id === sourceId);
      const target = nodes.find((node) => node.id === targetId);
      if (!source || !target || target.type !== "generation") return false;
      if (
        edges.some(
          (edge) => edge.source === sourceId && edge.target === targetId,
        )
      ) {
        syncTargetMode(targetId, source);
        return false;
      }
      const sourceData = source.data as Record<string, unknown>;
      const sourceOutputs = Array.isArray(sourceData.outputs)
        ? (sourceData.outputs as GenerationOutput[])
        : [];
      const kind =
        source.type === "text"
          ? "prompt"
          : sourceData.kind === "image" ||
              typeof sourceData.imageUrl === "string" ||
              sourceOutputs.some((output) => output.kind === "image")
            ? "reference"
            : "reference";
      setEdges((current) =>
        addEdge(
          {
            id: `edge-${sourceId}-${targetId}-${Date.now()}`,
            source: sourceId,
            target: targetId,
            type: "canvas",
            animated: true,
            data: { kind },
            label: kind === "prompt" ? "提示词" : "参考",
            labelStyle: {
              fill: kind === "prompt" ? "#7dd3fc" : "#c4b5fd",
              fontSize: "0.5625rem",
            },
            labelBgStyle: { fill: "#1c1c1c", fillOpacity: 0.92 },
            style:
              kind === "prompt"
                ? {
                    stroke: "#38bdf8",
                    strokeWidth: 1.4,
                    strokeDasharray: "5 5",
                  }
                : { stroke: "#b9a7ff", strokeWidth: 1.5 },
          } as Edge,
          current,
        ),
      );
      syncTargetMode(targetId, source);
      setToast(`已引用「${String((source.data as Record<string, unknown>).title ?? "节点")}」`);
      return true;
    },
    [edges, nodes, setEdges, syncTargetMode],
  );

  const updateNodeData = useCallback(
    (id: string, patch: Record<string, unknown>) => {
      setNodes((current) =>
        current.map((node) =>
          node.id === id ? { ...node, data: { ...node.data, ...patch } } : node,
        ),
      );
    },
    [setNodes],
  );

  const createStoryboardCanvas = useCallback(
    async (shots: StoryboardShot[], storyboard: Storyboard) => {
      if (!shots.length) return;
      try {
        const name = `${storyboard.title || "分镜"} · 分镜画布`;
        const plans = shots.map(shot => storyboardCanvasPlan(shot, storyboard));
        const info = await createCanvas(name);
        const columns = Math.min(4, Math.max(1, shots.length));
        const nodes: CanvasNode[] = [];
        const edges: Edge[] = [];
        shots.forEach((shot, index) => {
          const column = index % columns;
          const row = Math.floor(index / columns);
          const imageId = `node-${index * 2 + 1}`;
          const videoId = `node-${index * 2 + 2}`;
          const x = 80 + column * 500;
          const y = 80 + row * 760;
          const imageData = makeNodeData("generation-image", shot.index) as Record<string, unknown>;
          const videoData = makeNodeData("generation-video", shot.index) as Record<string, unknown>;
          const title = `镜${String(shot.index).padStart(2, "0")} · ${shot.shotSize ?? "分镜"}`;
          nodes.push({
            id: imageId,
            type: "generation",
            position: { x, y },
            data: {
              ...imageData,
              kind: "generation-image",
              title: `${title} · 画面`,
              ...plans[index].image,
              shotIndex: shot.index,
              dialogue: shot.dialogue ?? "",
            },
          } as CanvasNode);
          nodes.push({
            id: videoId,
            type: "generation",
            position: { x, y: y + 360 },
            data: {
              ...videoData,
              kind: "generation-video",
              title: `${title} · 视频`,
              ...plans[index].video,
              shotIndex: shot.index,
              dialogue: shot.dialogue ?? "",
            },
          } as CanvasNode);
          edges.push({
            id: `edge-${imageId}-${videoId}`,
            source: imageId,
            target: videoId,
            type: "canvas",
          });
        });
        await saveCanvas(nodes, edges, info.id, info.name);
        setCanvases((current) => [info, ...current]);
        if (!(await switchCanvas({ ...info, name }))) throw new Error("画布切换失败，原画布仍保留；新草稿已保存到我的画板。");
        setActivePanel(null);
        setToast(`已创建分镜画布：${name}，共 ${shots.length} 个分镜、每镜画面 + 视频节点`);
        window.setTimeout(
          () => void fitView({ padding: 0.18, duration: 300 }),
          300,
        );
      } catch (error) {
        setToast(`创建分镜画布失败：${String(error)}`);
        throw error;
      }
    },
    [fitView, makeNodeData, switchCanvas],
  );

  const importStoryboard = useCallback(
    (shots: StoryboardShot[], storyboard: Storyboard) => {
      if (!shots.length) return;
      const center = screenToFlowPosition({
        x: window.innerWidth / 2,
        y: window.innerHeight / 2,
      });
      const columns = Math.min(4, Math.max(1, shots.length));
      const plans = shots.map(shot => storyboardCanvasPlan(shot, storyboard));
      const created: string[] = [];
      const addedEdges: Edge[] = [];
      shots.forEach((shot, index) => {
        const x = center.x - 480 + index % columns * 500;
        const y = center.y - 300 + Math.floor(index / columns) * 760;
        const image = newNode("generation-image", { x, y });
        const video = newNode("generation-video", { x, y: y + 360 });
        if (!image || !video) throw new Error("创建画布草稿节点失败。");
        created.push(image, video);
        updateNodeData(image, { ...plans[index].image, title: `镜${shot.index} · 画面`, shotIndex: shot.index, dialogue: shot.dialogue ?? "" });
        updateNodeData(video, { ...plans[index].video, title: `镜${shot.index} · 视频`, shotIndex: shot.index, dialogue: shot.dialogue ?? "" });
        addedEdges.push({ id: `edge-${image}-${video}`, source: image, target: video, type: "canvas" });
      });
      setEdges(current => [...current, ...addedEdges]);
      setActivePanel(null);
      setToast(`已追加 ${shots.length} 镜画布草稿（每镜图片 + 静音视频）`);
      window.setTimeout(
        () => void fitView({ nodes: created.map((id) => ({ id })), padding: 0.18, duration: 260 }),
        80,
      );
    },
    [fitView, newNode, screenToFlowPosition, updateNodeData, setEdges],
  );

  const runNode = useCallback(
    (id: string) => {
      updateNodeData(id, { runToken: `${Date.now()}-${Math.random()}` });
    },
    [updateNodeData],
  );

  const stopNode = useCallback(
    (id: string) => {
      updateNodeData(id, { stopToken: `${Date.now()}-${Math.random()}` });
    },
    [updateNodeData],
  );

  const rewriteNode = useCallback(
    (id: string) => {
      updateNodeData(id, { rewriteToken: `${Date.now()}-${Math.random()}` });
    },
    [updateNodeData],
  );

  const deleteNodes = useCallback(
    (ids: string[]) => {
      if (!ids.length) return;
      setNodes((current) => removeNodes(current, [], ids).nodes);
      setEdges((current) => removeNodes([], current, ids).edges);
    },
    [setEdges, setNodes],
  );

  const ungroup = useCallback(
    (groupId: string) => {
      setNodes((current) => ungroupNodes(current, groupId));
      setToast("已解组");
    },
    [setNodes],
  );

  const {
    clipboard,
    duplicateSelected,
    copySelected,
    paste,
    selectAll,
    deleteSelected,
  } = useCanvasClipboard({
    nodes,
    edges,
    setNodes,
    setEdges,
    nextId,
    confirmAction,
    deleteNodes,
    setToast,
  });

  const duplicateNode = useCallback(
    (id: string) => {
      const clone = duplicateNodeFrom(nodes, id, nextId.current);
      if (!clone) return;
      nextId.current += 1;
      setNodes((current) => [...current, clone]);
      setToast("已创建副本");
    },
    [nodes, setNodes],
  );

  const deleteNode = useCallback(
    (id: string) => {
      deleteNodes([id]);
      setToast("已删除节点，可按 Ctrl+Z 撤销");
    },
    [deleteNodes],
  );

  const removeEdge = useCallback(
    (id: string) => {
      setEdges((current) => current.filter((edge) => edge.id !== id));
      setToast("已断开连接，可按 Ctrl+Z 撤销");
    },
    [setEdges],
  );

  const toggleNodeLock = useCallback(
    (id: string) => {
      setNodes((current) => toggleNodeLockNodes(current, id));
      setToast("节点锁定状态已切换");
    },
    [setNodes],
  );

  const toggleNodeHidden = useCallback(
    (id: string) => {
      setNodes((current) => setNodeHidden(current, id));
      setToast("节点显示状态已切换");
    },
    [setNodes],
  );

  const showHiddenNodes = useCallback(() => {
    setNodes((current) => showAllHiddenNodes(current));
    setToast("已显示所有隐藏节点");
  }, [setNodes]);

  const insertNodeOnEdge = useCallback(
    (edgeId: string, position: { x: number; y: number }) => {
      const edge = edges.find((item) => item.id === edgeId);
      if (!edge) return;
      const id = newNode("generation-image", {
        x: position.x - 240,
        y: position.y - 185,
      });
      if (!id) return;
      setEdges((current) => splitEdgeAt(current, edgeId, id, Date.now()));
      setToast("已在连线中插入节点");
    },
    [edges, newNode, setEdges],
  );

  const composerNodeId = useMemo(() => {
    const selected = nodes.filter((node) => node.selected);
    if (selected.length !== 1) return null;
    const selectedNode = selected[0];
    return selectedNode.type === "generation" || selectedNode.type === "text"
      ? selectedNode.id
      : null;
  }, [nodes]);

  const actions = useMemo<CanvasActions>(
    () => ({
      models,
      workflows,
      nodes,
      composerNodeId,
      updateNodeData,
      addNodeAt,
      addAssetAt,
      addNodeAfter,
      deleteNodes,
      duplicateNode,
      deleteNode,
      toggleNodeLock,
      toggleNodeHidden,
      removeEdge,
      insertNodeOnEdge,
      ungroup,
      getConnections,
      openLightbox,
      focusNode,
      runNode,
      stopNode,
      rewriteNode,
      referenceNode,
    }),
    [
      addAssetAt,
      addNodeAfter,
      addNodeAt,
      composerNodeId,
      deleteNode,
      deleteNodes,
      duplicateNode,
      focusNode,
      insertNodeOnEdge,
      toggleNodeHidden,
      toggleNodeLock,
      removeEdge,
      getConnections,
      models,
      nodes,
      openLightbox,
      referenceNode,
      rewriteNode,
      runNode,
      stopNode,
      ungroup,
      updateNodeData,
      workflows,
    ],
  );

  // 排布动作（对齐 / 成组 / 整理 / 解组）在 canvas/useCanvasArrange.ts，
  // 这里只把画布状态与 reactflow 的 fitView 递进去；selectedNodes 由它统一算。
  const {
    selectedNodes,
    alignSelected,
    groupSelected,
    tidyLayout,
    ungroupSelected,
  } = useCanvasArrange({
    nodes,
    edges,
    setNodes,
    nextId,
    fitView,
    ungroup,
    setToast,
  });

  const hiddenCount = useMemo(
    () => nodes.filter((node) => node.hidden).length,
    [nodes],
  );

  const { addReferenceAssetToNode, handleUpload, addFilesAt, handleDrop } =
    useCanvasAssets({
      nodes,
      updateNodeData,
      addAssetAt,
      screenToFlowPosition,
      uploadRef,
      dragDepth,
      setDropActive,
      setToast,
    });

  const { exportCanvas, importCanvas, applyTemplate, applyHardwareRecommendation } =
    useCanvasDocumentActions({
      nodes,
      edges,
      setNodes,
      setEdges,
      selectedNodes,
      confirmAction,
      nextId,
      importRef,
      fitView,
      addAtCenter,
      updateNodeData,
      setActivePanel,
      setToast,
    });

  const insertPrompt = useCallback(
    (text: string) => {
      const target = selectedNodes[0];
      if (!target) {
        setToast("先选中一个文本或图片节点");
        return;
      }
      const data = target.data as Record<string, unknown>;
      if (data.kind === "text") {
        updateNodeData(target.id, { text });
      } else if (data.kind === "generation") {
        updateNodeData(target.id, { prompt: text });
      } else {
        setToast("选中节点不支持提示词");
        return;
      }
      setActivePanel(null);
      setToast("提示词已写入");
    },
    [selectedNodes, updateNodeData],
  );

  // 连线的语义（样式 / 落边 / 能否连）在 canvas/useCanvasConnections.ts
  const { edgeMeta, onConnect, isValidConnection } = useCanvasConnections({
    nodes,
    edges,
    setEdges,
    syncTargetMode,
  });

  const onDoubleClick = useCallback((event: React.MouseEvent) => {
    const target = event.target as HTMLElement;
    if (!target.closest(".react-flow__pane") || target.closest(".react-flow__node")) {
      return;
    }
    event.preventDefault();
    setAddMenu({ x: event.clientX, y: event.clientY });
  }, []);

  const onSelectNodeKind = useCallback(
    (kind: NodeKind) => {
      if (!addMenu) return;
      const position = screenToFlowPosition({ x: addMenu.x, y: addMenu.y });
      const size = nodeSizeForType(nodeTypeForKind(kind));
      addNodeAt(
        { x: position.x - size.width / 2, y: position.y - size.height / 2 },
        kind,
      );
      setAddMenu(null);
    },
    [addMenu, addNodeAt, screenToFlowPosition],
  );

  useCanvasShortcuts({
    enabled: activePanel === null && !switchingCanvas.current && loadGuard.current.canSave(canvasId),
    handlers: {
      escape: () => {
        setMenu(null);
        setAddMenu(null);
      },
      delete: () => deleteSelected(),
      selectAll: () => selectAll(),
      duplicate: () => duplicateSelected(),
      copy: () => copySelected(),
      paste: () => paste(),
      undo: () => history.undo(),
      redo: () => history.redo(),
      fit: () => void fitView({ padding: 0.2, duration: 220 }),
      tidy: () => tidyLayout(),
      group: () => groupSelected(),
      ungroup: () => ungroupSelected(),
    },
  });


  const onCleanup = async () => {
    const okCleanup = await confirmAction({
      title: "卸载模型并释放显存？",
      body: "下次生成需要重新加载模型，会慢十几秒。",
      confirmText: "释放",
    });
    if (!okCleanup) {
      return;
    }
    try {
      await cleanupMemory("hard");
      setToast("已卸载模型，显存正在回收");
      await new Promise((resolve) => window.setTimeout(resolve, 1_200));
      await refreshMemory();
    } catch (error) {
      setToast(`释放失败：${String(error)}`);
    }
  };

  const menuHandlers: ContextMenuHandlers = useCanvasMenuHandlers({
    nodes,
    setNodes,
    setEdges,
    nextId,
    confirmAction,
    deleteNodes,
    updateNodeData,
    screenToFlowPosition,
    addNodeAfter,
    setToast,
    toggleNodeLock,
    toggleNodeHidden,
    showHiddenNodes,
    ungroup,
    groupSelected,
    selectAll,
    fitView,
    setViewport,
    paste,
    setAddMenu,
  });
  const contextItems: ContextMenuItem[] = buildContextMenu({
    menu,
    nodes,
    selectedCount: selectedNodes.length,
    hiddenCount,
    clipboardCount: clipboard.current.nodes.length,
    handlers: menuHandlers,
  });

  const memoryText = memory?.stats
    ? `空闲 ${formatGb(memory.stats.free_bytes)} / ${formatGb(memory.stats.total_bytes)} GB`
    : "—";

  return (
    <CanvasContext.Provider value={actions}>
      <div className="flex h-full min-h-screen flex-col bg-[var(--app-bg)] text-[var(--text)]">
        <a href="#dg-main" className="dg-skip-link">跳到主内容</a>
        {(savingBeforeSwitch || !loaded) && (
          <div className="fixed inset-0 z-[220] grid place-items-center bg-black/65" role="status">
            <div className="rounded-xl border border-white/15 bg-[#171717] p-5 text-sm text-zinc-200">
              {savingBeforeSwitch ? "正在保存当前画布…" : loadError ? "画布加载失败，已暂停保存以保护数据。" : "正在读取画布…"}
              {loadError && <button type="button" className="ml-4 text-blue-300" onClick={() => setLoadAttempt(value => value + 1)}>重试加载</button>}
            </div>
          </div>
        )}
        <CanvasTopBar
          canvasName={canvasName}
          busy={activePanel !== null}
          savedAt={savedAt}
          saveState={saveState}
          memoryText={memoryText}
          comfyOnline={Boolean(health?.comfy)}
          comfyStarting={comfyStarting}
          hiddenCount={hiddenCount}
          onOpenLibrary={() => setCanvasLibraryOpen(true)}
          onOpenAddMenu={setAddMenu}
          onTidy={tidyLayout}
          onShowHidden={showHiddenNodes}
          onStartComfy={() => void startLocalComfy()}
        />

        <div className="workspace-body">
        <WorkspaceNav active={activePanel ?? "canvas"} settingsNew={!settingsSeen} onSelect={async entry => {
          if (workspaceNavigating.current) return;
          if (entry === "cleanup") { void onCleanup(); return; }
          workspaceNavigating.current = true;
          try {
            if (directorOpen && entry !== "director") {
              if (!directorSave.current || !(await directorSave.current())) return;
            }
            setAddMenu(null);
            setMenu(null);
            setCanvasMenuOpen(false);
            if (entry === "settings") {
              setSettingsSeen(true);
              try { localStorage.setItem("daguahub:settings-seen", "1"); }
              catch { setToast("浏览器无法记住设置提示，功能仍可使用。"); }
            }
            setActivePanel(entry === "canvas" ? null : entry);
          } finally { workspaceNavigating.current = false; }
        }} />
        <main
          id="dg-main"
          tabIndex={-1}
          className={`dg-main relative min-w-0 min-h-0 flex-1 ${middlePan ? "is-middle-panning" : ""}`}
          onDoubleClickCapture={event => { if (activePanel === null) onDoubleClick(event); }}
          onAuxClick={(event) => {
            if (event.button === 1) event.preventDefault();
          }}
          onMouseDownCapture={(event) => {
            if (event.button === 1) event.preventDefault();
          }}
          onDragEnter={(event) => {
            if (activePanel !== null) return;
            if (!event.dataTransfer.types.includes("Files")) return;
            event.preventDefault();
            dragDepth.current += 1;
            setDropActive(true);
          }}
          onDragOver={(event) => {
            if (!event.dataTransfer.types.includes("Files")) return;
            event.preventDefault();
            event.dataTransfer.dropEffect = "copy";
          }}
          onDragLeave={(event) => {
            event.preventDefault();
            dragDepth.current = Math.max(0, dragDepth.current - 1);
            if (dragDepth.current === 0) setDropActive(false);
          }}
          onDrop={event => { if (activePanel !== null) { event.preventDefault(); return; } handleDrop(event); }}
        >
          {activePanel === null && <h1 className="dg-sr-only">自由画布</h1>}
          <div className="canvas-surface" inert={activePanel !== null} aria-hidden={activePanel !== null}>
          <ReactFlow
            nodes={nodes}
            edges={edges}
            nodeTypes={nodeTypes}
            edgeTypes={edgeTypes}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onConnect={onConnect}
            isValidConnection={isValidConnection}
            connectionLineStyle={{ stroke: palette.accent, strokeWidth: 1.8 }}
            connectionLineComponent={CanvasConnectionLine}
            connectionRadius={30}
            snapToGrid={canvasPrefs.snap}
            snapGrid={[canvasPrefs.gridSize, canvasPrefs.gridSize]}
            selectionOnDrag
            selectionMode={SelectionMode.Partial}
            panOnDrag={[1]}
            multiSelectionKeyCode={["Control", "Meta", "Shift"]}
            onPaneContextMenu={(event) => {
              event.preventDefault();
              setMenu({ type: "pane", x: event.clientX, y: event.clientY });
            }}
            onNodeContextMenu={(event, node) => {
              event.preventDefault();
              setMenu({
                type: "node",
                x: event.clientX,
                y: event.clientY,
                id: node.id,
              });
            }}
            onEdgeContextMenu={(event, edge) => {
              event.preventDefault();
              setMenu({
                type: "edge",
                x: event.clientX,
                y: event.clientY,
                id: edge.id,
              });
            }}
            deleteKeyCode={null}
            fitView
            fitViewOptions={{ padding: 0.25, maxZoom: 1 }}
            minZoom={0.2}
            maxZoom={1.8}
            proOptions={{ hideAttribution: true }}
            onMove={(_, nextViewport) => setZoom(nextViewport.zoom)}
            defaultEdgeOptions={{
              type: "canvas",
              animated: true,
              style: { stroke: palette.edge, strokeWidth: 1.25, opacity: 0.6 },
            }}
          >
            <Background
              variant={BackgroundVariant.Dots}
              gap={22}
              size={1}
              color={palette.grid}
            />
            {canvasPrefs.minimap && <MiniMap
              className="dagua-minimap"
              position="bottom-right"
              pannable
              zoomable
              nodeColor={(node) => {
                if (node.type === "generation") return palette.accent;
                if (node.type === "text") return "#8fb2ff";
                return palette.grid;
              }}
              maskColor="rgba(8, 12, 18, 0.55)"
            />}
          </ReactFlow>

          <CanvasOverlays
            empty={nodes.length === 0}
            onOpenLibrary={() => setCanvasLibraryOpen(true)}
            onAddAtCenter={addAtCenter}
            canUndo={history.canUndo}
            canRedo={history.canRedo}
            canRun={Boolean(
              nodes.find(
                (node) => node.id === composerNodeId && node.type === "generation",
              ),
            )}
            onUndo={history.undo}
            onRedo={history.redo}
            onOpenAdd={() =>
              setAddMenu({
                x: Math.max(12, window.innerWidth / 2 - 170),
                y: Math.max(12, window.innerHeight / 2 - 260),
              })
            }
            onFit={() => { setActivePanel(null); void fitView({ padding: 0.2, duration: 220 }); }}
            onTidy={() => { setActivePanel(null); tidyLayout(); }}
            onAdd={addAtCenter}
            onOpenPrompt={() => setActivePanel("prompts")}
            onOpenConfig={() => setActivePanel("config")}
            onRun={() => composerNodeId && runNode(composerNodeId)}
            onToggleAssets={() => setActivePanel(activePanel === "assets" ? null : "assets")}
            zoom={zoom}
            dropActive={dropActive}
            selectedCount={selectedNodes.length}
            onAlign={(mode) => alignSelected(mode)}
            onGroup={groupSelected}
          />


          </div>
          <WorkspacePanels
            activePanel={activePanel}
            setActivePanel={setActivePanel}
            nodes={nodes}
            focusNode={focusNode}
            insertPrompt={insertPrompt}
            setStudioHandoff={setStudioHandoff}
            openSkills={openSkills}
            closeSkills={closeSkills}
            panelBeforeSkills={panelBeforeSkills}
            studioHandoff={studioHandoff}
            comfyOnline={Boolean(health?.comfy)}
            applyTemplate={applyTemplate}
            openResources={openResources}
            resourceTab={resourceTab}
            fitView={fitView}
            tidyLayout={tidyLayout}
            onCleanup={onCleanup}
            exportCanvas={exportCanvas}
            importRef={importRef}
            memoryText={memoryText}
            edgeCount={edges.length}
            saveState={saveState}
            savedAt={savedAt}
            importStoryboard={importStoryboard}
            createStoryboardCanvas={createStoryboardCanvas}
            directorSave={directorSave}
            applyHardwareRecommendation={applyHardwareRecommendation}
            canvasPrefs={canvasPrefs}
            setCanvasPrefs={setCanvasPrefs}
          />
          <CanvasDialogs
            toast={toast}
            toastRef={toastRef}
            canvases={canvases}
            canvasId={canvasId}
            libraryOpen={canvasLibraryOpen}
            onCloseLibrary={() => setCanvasLibraryOpen(false)}
            onOpenCanvas={(canvas) => void switchCanvas(canvas)}
            onCreateCanvas={() => void createNewCanvas()}
            onRenameCanvas={(canvas) => void renameAnyCanvas(canvas)}
            onDeleteCanvas={(canvas) => void deleteAnyCanvas(canvas)}
            addMenu={addMenu}
            onSelectNodeKind={onSelectNodeKind}
            onUploadFromMenu={() => uploadRef.current?.click()}
            onCloseAddMenu={() => setAddMenu(null)}
            menu={menu}
            contextItems={contextItems}
            onCloseMenu={() => setMenu(null)}
          />
        </main>
        </div>

        <CanvasFooter
          uploadRef={uploadRef}
          importRef={importRef}
          onUpload={(file) => void handleUpload(file)}
          onImport={(file) => void importCanvas(file)}
          lightbox={lightbox}
          onLightboxIndex={(index) =>
            setLightbox((current) => (current ? { ...current, index } : current))
          }
          onLightboxClose={() => setLightbox(null)}
        />


      </div>
    </CanvasContext.Provider>
  );
}

