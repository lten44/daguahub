import { Select } from "./ui/Select";
import { useContext, useEffect, useMemo, useRef, useState } from "react";
import { Modal } from "./ui/Modal";
import { miniMaxImage, miniMaxImageIssue } from "@daguahub/core";
import {
  ArrowUp,
  AudioLines,
  Check,
  Crop,
  Grid2X2,
  Image as ImageIcon,
  Layers,
  Link2,
  Loader2,
  Maximize2,
  Play,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Square,
  Upload,
  Video,
  X,
} from "lucide-react";
import {
  fetchRewriteRules,
  fetchRewriteSettings,
  rewritePrompt,
  saveRewriteSettings,
  uploadAsset,
  type RewriteRule,
  type RewriteSettings,
} from "./api";
import { CanvasContext } from "./CanvasContext";
import { ComposerSelect } from "./ComposerSelect";
import { referenceIssue } from "./referenceValidation";
import { sliderStyle } from "./ui/slider";
import { SafeImg } from "./ui/SafeImg";
import { useVisibleInterval } from "./ui/useVisibleInterval";
import { GridSplitDialog } from "./GridSplitDialog";
import { ImageCropDialog } from "./ImageCropDialog";
import { MaskEditDialog } from "./MaskEditDialog";
import { OutpaintDialog } from "./OutpaintDialog";
import { MentionTextarea, type MentionItem, type MentionKind } from "./MentionTextarea";
import type { CanvasNode, GenerationData, GenerationOutput, MediaDerivation, TextData } from "./types";
import { ErrorText } from "./ui/ErrorText";

const VIDEO_RESOLUTIONS = {
  "480P": { width: 864, height: 480 },
  "720P": { width: 1280, height: 720 },
  "768P": { width: 1344, height: 768 },
  "1080P": { width: 1920, height: 1080 },
} as const;

type VideoResolution = keyof typeof VIDEO_RESOLUTIONS;

function videoResolutionOf(width: number, height: number): VideoResolution {
  const longest = Math.max(width, height);
  if (longest >= 1920) return "1080P";
  if (longest >= 1344) return "768P";
  if (longest >= 1280) return "720P";
  return "480P";
}

function videoSizeFor(
  resolution: VideoResolution,
  portrait: boolean,
): { width: number; height: number } {
  const size = VIDEO_RESOLUTIONS[resolution];
  return portrait
    ? { width: size.height, height: size.width }
    : { width: size.width, height: size.height };
}

function outputKind(node: CanvasNode): "image" | "video" | "audio" | "text" | null {
  const data = node.data as Record<string, unknown>;
  if (node.type === "text") return "text";
  if (data.kind === "image" || data.kind === "video" || data.kind === "audio") {
    return data.kind;
  }
  const outputs = Array.isArray(data.outputs)
    ? (data.outputs as GenerationOutput[])
    : [];
  if (outputs.some((output) => output.kind === "video")) return "video";
  if (outputs.some((output) => output.kind === "audio")) return "audio";
  if (outputs.some((output) => output.kind === "image")) return "image";
  if (typeof data.videoUrl === "string") return "video";
  if (typeof data.imageUrl === "string") return "image";
  return null;
}

function previewUrl(node: CanvasNode): string | null {
  const data = node.data as Record<string, unknown>;
  const outputs = Array.isArray(data.outputs)
    ? (data.outputs as GenerationOutput[])
    : [];
  const first = outputs[0];
  return (
    first?.url ??
    (typeof data.imageUrl === "string" ? data.imageUrl : null) ??
    (typeof data.url === "string" ? data.url : null) ??
    (typeof data.videoUrl === "string" ? data.videoUrl : null)
  );
}

export function NodeComposer({
  position,
  embedded = false,
}: {
  position?: { left: number; top: number } | null;
  embedded?: boolean;
}) {
  const ctx = useContext(CanvasContext);
  if (!ctx) return null;
  const { composerNodeId, nodes } = ctx;
  const node = nodes.find((item) => item.id === composerNodeId);
  if (!node) return null;
  return (
    <ComposerBody
      key={node.id}
      node={node}
      position={position ?? null}
      embedded={embedded}
    />
  );
}

function ComposerBody({
  node,
  position,
  embedded,
}: {
  node: CanvasNode;
  position: { left: number; top: number } | null;
  embedded: boolean;
}) {
  const ctx = useContext(CanvasContext)!;
  const {
    models,
    workflows,
    nodes,
    updateNodeData,
    getConnections,
    runNode,
    stopNode,
    referenceNode,
    focusNode,
  } = ctx;
  const isText = node.type === "text";
  const textData = node.data as unknown as TextData;
  const data = node.data as unknown as GenerationData;
  const mode = data.mode ?? "t2i";
  const isVideo = mode === "t2v" || mode === "i2v" || mode === "ref2v";
  const isReferenceVideo = mode === "ref2v";
  const isEdit = mode === "i2i";
  const isMusic = mode === "t2m" || mode === "cover";
  const isCover = mode === "cover";
  const needsReference = isEdit || mode === "i2v" || isReferenceVideo || isCover;
  const connections = getConnections(node.id);
  const manualRefs = Array.isArray(data.referenceUrls) ? data.referenceUrls : [];
  const manualVideos = Array.isArray(data.referenceVideos) ? data.referenceVideos : [];
  const manualAudios = Array.isArray(data.referenceAudios) ? data.referenceAudios : [];
  const refImages = manualRefs.length ? manualRefs : connections.referenceUrls;
  const refVideos = manualVideos.length ? manualVideos : connections.referenceVideos;
  const refAudios = manualAudios.length ? manualAudios : connections.referenceAudios;
  const refCount = refImages.length + refVideos.length + refAudios.length;
  const isMiniMaxImage = data.modelId === miniMaxImage.id;
  const referenceError = isText ? undefined : referenceIssue(mode, data.modelId, data.prompt ?? "", { images: refImages, videos: refVideos, audios: refAudios }) ??
    (isMiniMaxImage ? miniMaxImageIssue({ ...data, referenceImageUrls: refImages, referenceVideoUrls: refVideos, referenceAudioUrls: refAudios }) : undefined);
  const model = models.find((item) => item.id === data.modelId);
  const canRun = Boolean(
    model?.available && !referenceError &&
      (!needsReference ||
        (isCover ? refAudios.length > 0 : isReferenceVideo ? refCount > 0 : refImages.length > 0)),
  );
  const status = data.status;
  const imageOutputs = Array.isArray(data.outputs)
    ? (data.outputs as GenerationOutput[])
    : [];
  const selectedOutput = imageOutputs[Math.max(0, Math.min(imageOutputs.length - 1, Number(data.activeOutput) || 0))];
  const imageEditUrl =
    (selectedOutput?.kind === "image" ? selectedOutput.url : undefined) ??
    (typeof data.imageUrl === "string" ? data.imageUrl : undefined) ??
    refImages[0];
  const canEditImage = !isText && !isVideo && !isMusic && Boolean(imageEditUrl);
  const [clock, setClock] = useState(Date.now());
  const [paramsOpen, setParamsOpen] = useState(false);
  const [refsOpen, setRefsOpen] = useState(false);
  const [imageMenuOpen, setImageMenuOpen] = useState(false);
  const [gridOpen, setGridOpen] = useState(false);
  const [imageCropOpen, setImageCropOpen] = useState(false);
  const [maskOpen, setMaskOpen] = useState(false);
  const [outpaintOpen, setOutpaintOpen] = useState(false);
  const [imageBusy, setImageBusy] = useState(false);
  const composerRootRef = useRef<HTMLDivElement>(null);
  const [uploading, setUploading] = useState(false);
  const [rewriteOpen, setRewriteOpen] = useState(false);
  const [rewriteRules, setRewriteRules] = useState<RewriteRule[]>([]);
  const [rewriteText, setRewriteText] = useState("");
  const [rewriteBusy, setRewriteBusy] = useState(false);
  const [rewriteError, setRewriteError] = useState<string | null>(null);
  const [rewriteSettingsOpen, setRewriteSettingsOpen] = useState(false);
  const [rewriteSettings, setRewriteSettings] = useState<RewriteSettings | null>(
    null,
  );
  const [rewriteKey, setRewriteKey] = useState("");
  const [rewriteBase, setRewriteBase] = useState("https://api.deepseek.com/v1");
  const [rewriteModel, setRewriteModel] = useState("deepseek-flash");
  const [rewriteSettingsBusy, setRewriteSettingsBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!paramsOpen && !refsOpen && !imageMenuOpen) return;
    const closePopovers = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (target && composerRootRef.current?.contains(target)) return;
      setParamsOpen(false);
      setRefsOpen(false);
      setImageMenuOpen(false);
    };
    window.addEventListener("pointerdown", closePopovers, true);
    return () => window.removeEventListener("pointerdown", closePopovers, true);
  }, [paramsOpen, refsOpen, imageMenuOpen]);

  // 生成中才需要每秒刷新已运行时长；页面切后台就停，否则对着看不见的面板每秒重渲染。
  useVisibleInterval(() => setClock(Date.now()), 1000, !isText && (status === "running" || status === "queued"));

  useEffect(() => {
    if (rewriteRules.length === 0) {
      fetchRewriteRules().then(setRewriteRules).catch(() => undefined);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const elapsed = data.startedAt
    ? Math.max(0, (clock - Number(data.startedAt)) / 1000)
    : Number(data.elapsed ?? 0);

  const modelOptions = useMemo(
    () => models.filter((item) => item.available && item.modes.includes(mode)),
    [mode, models],
  );
  const currentFamily = useMemo(
    () =>
      workflows.find((item) => item.modelId === data.modelId)?.family ??
      workflows.find((item) => item.id === data.workflowId)?.family,
    [data.modelId, data.workflowId, workflows],
  );
  const workflowOptions = useMemo(
    () =>
      workflows.filter(
        (item) =>
          item.modes.includes(mode) &&
          (!currentFamily || item.family === currentFamily),
      ),
    [currentFamily, mode, workflows],
  );
  const activeWorkflow = useMemo(() => {
    const saved = workflows.find((item) => item.id === data.workflowId);
    if (saved && saved.modes.includes(mode)) return saved;
    return workflows.find(
      (item) => item.modelId === data.modelId && item.modes.includes(mode),
    );
  }, [data.modelId, data.workflowId, mode, workflows]);
  const workflowFamilies = useMemo(() => {
    const groups = new Map<string, typeof workflowOptions>();
    for (const item of workflowOptions) {
      groups.set(item.family, [...(groups.get(item.family) ?? []), item]);
    }
    return [...groups.entries()];
  }, [workflowOptions]);

  const modeOptions = isMusic
    ? [
        { id: "t2m", label: "文生音乐" },
        { id: "cover", label: "参考翻唱" },
      ]
    : isVideo
      ? [
          { id: "t2v", label: "文生视频" },
          { id: "i2v", label: "首帧视频" },
          { id: "ref2v", label: "全能参考" },
        ]
      : [
          { id: "t2i", label: "文生图" },
          { id: "i2i", label: "图生图" },
        ];

  const setMode = (next: string) => {
    const modelId =
      isMiniMaxImage && (next === "t2i" || next === "i2i") ? miniMaxImage.id : next === "t2m" || next === "cover"
        ? "yue2-int8"
        : next === "ref2v"
          ? "h3-ref2v"
          : next === "t2v" || next === "i2v"
            ? "h3-t2v"
            : next === "i2i"
              ? "qwen21-edit"
              : "qwen21-pro";
    const workflow = workflows.find(
      (item) => item.modelId === modelId && item.modes.some((mode) => mode === next),
    );
    updateNodeData(node.id, {
      mode: next,
      modelId,
      workflowId: workflow?.id,
      steps: modelId === miniMaxImage.id ? 6 : next === "t2m" || next === "cover" ? 32 : next === "ref2v" ? 8 : next === "t2v" || next === "i2v" ? 8 : 20,
      ...(modelId === miniMaxImage.id ? { width: next === "i2i" ? 2048 : 1024, height: next === "i2i" ? 2048 : 1024,
        aspect: "1:1", resolution: next === "i2i" ? "2K" : "1K", n: 1 } : {}),
      ...(next === "t2m" ? { maxDuration: data.maxDuration ?? 120 } : {}),
    });
  };

  const selectWorkflow = (workflowId: string) => {
    const next = workflows.find((item) => item.id === workflowId);
    if (!next) {
      updateNodeData(node.id, { workflowId: undefined });
      return;
    }
    updateNodeData(node.id, {
      workflowId: next.id,
      modelId: next.modelId,
      ...(typeof next.steps === "number" ? { steps: next.steps } : {}),
      ...(next.modelId === miniMaxImage.id ? { width: mode === "i2i" ? 2048 : 1024, height: mode === "i2i" ? 2048 : 1024,
        aspect: "1:1", resolution: mode === "i2i" ? "2K" : "1K", n: 1 } : {}),
    });
  };

  const insertToken = (token: string) => {
    if (isText) {
      const original = String(textData.text ?? "");
      if (!original.includes(token)) {
        updateNodeData(node.id, {
          text: original.trim() ? `${original} ${token}` : token,
        });
      }
      return;
    }
    const original = String(data.prompt ?? "");
    if (original.includes(token)) return;
    updateNodeData(node.id, {
      prompt: original.trim() ? `${original} ${token}` : token,
    });
  };

  const referenceChips = isReferenceVideo
    ? [
        ...refImages.map((url, index) => ({
          url,
          label: `图片 ${index + 1}`,
          token: `<Picture ${index + 1}>`,
          kind: "image" as const,
        })),
        ...refVideos.map((url, index) => ({
          url,
          label: `视频 ${index + 1}`,
          token: `<Video ${index + 1}>`,
          kind: "video" as const,
        })),
        ...refAudios.map((url, index) => ({
          url,
          label: `音频 ${index + 1}`,
          token: `<Audio ${index + 1}>`,
          kind: "audio" as const,
        })),
      ]
    : refImages.map((url, index) => ({
        url,
        label: `参考图 ${index + 1}`,
        token: "",
        kind: "image" as const,
      }));

  const addReference = async (file: File | undefined) => {
    if (!file) return;
    setUploading(true);
    try {
      const asset = await uploadAsset(file);
      if (asset.kind !== "image" && !isVideo) return;
      if (asset.kind === "image") {
        if (data.mode === "t2i") {
          updateNodeData(node.id, {
            mode: "i2i",
            modelId: "qwen21-edit",
            referenceUrls: [...manualRefs, asset.url],
          });
        } else if (data.mode === "t2v") {
          updateNodeData(node.id, {
            mode: "i2v",
            modelId: "h3-t2v",
            referenceUrls: [...manualRefs, asset.url],
          });
        } else {
          updateNodeData(node.id, {
            referenceUrls: [...manualRefs, asset.url],
          });
        }
      } else if (asset.kind === "video") {
        updateNodeData(node.id, {
          mode: "ref2v",
          modelId: "h3-ref2v",
          referenceVideos: [...manualVideos, asset.url],
        });
      } else {
        updateNodeData(node.id, {
          mode: "ref2v",
          modelId: "h3-ref2v",
          referenceAudios: [...manualAudios, asset.url],
        });
      }
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const candidates = nodes
    .filter((item) => item.id !== node.id)
    .map((item) => ({ item, kind: outputKind(item), preview: previewUrl(item) }))
    .filter((entry) => entry.kind)
    .slice(0, 18);

  const mentionItems: MentionItem[] = [];
  // A source node can have several outputs. Number the actual submitted media,
  // not source nodes or unselected candidates from the canvas.
  const mediaMentions: { kind: MentionKind; urls: string[]; label: string }[] = [
    { kind: "image", urls: refImages, label: "图片" },
    { kind: "video", urls: isReferenceVideo ? refVideos : [], label: "视频" },
    { kind: "audio", urls: isReferenceVideo || isCover ? refAudios : [], label: "音频" },
  ];
  for (const group of mediaMentions) group.urls.forEach((url, index) => {
    const source = nodes.find(item => previewUrl(item) === url ||
      (Array.isArray(item.data.outputs) && item.data.outputs.some(output => typeof output === "object" && output !== null && "url" in output && output.url === url)));
    mentionItems.push({ nodeId: source?.id ?? `reference-${group.kind}-${index}`, kind: group.kind,
      label: `${group.label} ${index + 1}`, title: String(source?.data.title ?? "已选素材"), previewUrl: url, connected: true });
  });
  for (const [index, candidate] of candidates.filter(item => item.kind === "text").entries())
    mentionItems.push({ nodeId: candidate.item.id, kind: "text", label: `文本 ${index + 1}`,
      title: String(candidate.item.data.title ?? candidate.item.id), connected: connections.sourceIds.includes(candidate.item.id) });

  const pickMention = (item: MentionItem) => {
    if (!item.connected) referenceNode(node.id, item.nodeId);
  };

  const requestRewrite = async (ruleId: string) => {
    setRewriteBusy(true);
    setRewriteError(null);
    try {
      const rules = rewriteRules.length ? rewriteRules : await fetchRewriteRules();
      setRewriteRules(rules);
      const preferred = rules.find((item) => item.id === ruleId) ?? rules[0];
      if (!preferred) return;
      const text = await rewritePrompt(String(data.prompt ?? ""), preferred.id);
      setRewriteText(text);
    } catch (error) {
      setRewriteError(String(error));
    } finally {
      setRewriteBusy(false);
    }
  };

  const openRewrite = async () => {
    const rule = isEdit ? "qwen-i2i" : "qwen-t2i";
    setRewriteOpen(true);
    setRewriteError(null);
    setRewriteText("");
    try {
      const settings = await fetchRewriteSettings();
      setRewriteSettings(settings);
      setRewriteBase(settings.baseUrl);
      setRewriteModel(settings.model);
      if (!settings.hasKey && !settings.local) {
        setRewriteSettingsOpen(true);
        setRewriteError("先填写 AI 扩写 API Key（本地 Ollama 模型可留空）。");
        return;
      }
      await requestRewrite(rule);
    } catch (error) {
      setRewriteError(String(error));
    }
  };

  const saveRewriteConfig = async () => {
    setRewriteSettingsBusy(true);
    setRewriteError(null);
    try {
      const settings = await saveRewriteSettings({
        apiKey: rewriteKey.trim() || undefined,
        baseUrl: rewriteBase.trim(),
        model: rewriteModel.trim(),
      });
      setRewriteSettings(settings);
      setRewriteKey("");
      setRewriteSettingsOpen(false);
      await requestRewrite(isEdit ? "qwen-i2i" : "qwen-t2i");
    } catch (error) {
      setRewriteError(String(error));
    } finally {
      setRewriteSettingsBusy(false);
    }
  };

  const addComposerImage = async (blob: Blob, fileName: string, offset: number, derivation?: MediaDerivation, offsetY = 28) => {
    const asset = await uploadAsset(new File([blob], fileName, { type: "image/png" }));
    ctx.addAssetAt(
      { x: node.position.x + offset, y: node.position.y + offsetY },
      "image",
      { title: fileName, url: asset.url, fileName: asset.fileName, derivation },
    );
  };

  const loadComposerImage = (url: string) =>
    new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.crossOrigin = "anonymous";
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error("图片加载失败"));
      image.src = url;
    });

  const composerBlob = (canvas: HTMLCanvasElement) =>
    new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (blob) => (blob ? resolve(blob) : reject(new Error("编码失败"))),
        "image/png",
      );
    });

  const cropComposerSquare = async () => {
    if (!imageEditUrl) return;
    setImageMenuOpen(false);
    setImageBusy(true);
    try {
      const image = await loadComposerImage(imageEditUrl);
      const side = Math.min(image.naturalWidth, image.naturalHeight);
      const canvas = document.createElement("canvas");
      canvas.width = side;
      canvas.height = side;
      const context = canvas.getContext("2d");
      if (!context) throw new Error("浏览器不支持 Canvas");
      context.drawImage(
        image,
        (image.naturalWidth - side) / 2,
        (image.naturalHeight - side) / 2,
        side,
        side,
        0,
        0,
        side,
        side,
      );
      await addComposerImage(await composerBlob(canvas), "crop-square.png", 320);
    } catch (error) {
      setRewriteError(`裁剪失败：${String(error)}`);
    } finally {
      setImageBusy(false);
    }
  };

  const runImageEdit = async (
    prompt: string,
    maskBlob: Blob,
    sourceUrl: string,
    width: number,
    height: number,
  ) => {
    setImageBusy(true);
    try {
      const mask = await uploadAsset(
        new File([maskBlob], "mask.png", { type: "image/png" }),
      );
      updateNodeData(node.id, {
        prompt,
        mode: "i2i",
        modelId: "qwen21-edit",
        workflowId: "qwen-edit",
        referenceUrls: [sourceUrl],
        maskImageUrl: mask.url,
        width,
        height,
        steps: Math.max(15, Number(data.steps ?? 20)),
        n: 1,
      });
      window.setTimeout(() => runNode(node.id), 80);
    } catch (error) {
      setRewriteError(`图片编辑失败：${String(error)}`);
    } finally {
      setImageBusy(false);
    }
  };

  const applyMaskEdit = async ({
    prompt,
    mask,
  }: {
    prompt: string;
    mask: Blob;
  }) => {
    if (!imageEditUrl) return;
    const image = await loadComposerImage(imageEditUrl);
    await runImageEdit(
      prompt,
      mask,
      imageEditUrl,
      image.naturalWidth,
      image.naturalHeight,
    );
  };

  const applyOutpaint = async ({
    prompt,
    image,
    mask,
    width,
    height,
  }: {
    prompt: string;
    image: Blob;
    mask: Blob;
    width: number;
    height: number;
  }) => {
    setImageBusy(true);
    try {
      const source = await uploadAsset(
        new File([image], "outpaint-source.png", { type: "image/png" }),
      );
      const maskAsset = await uploadAsset(
        new File([mask], "outpaint-mask.png", { type: "image/png" }),
      );
      updateNodeData(node.id, {
        prompt,
        mode: "i2i",
        modelId: "qwen21-edit",
        workflowId: "qwen-edit",
        referenceUrls: [source.url],
        maskImageUrl: maskAsset.url,
        width,
        height,
        steps: Math.max(15, Number(data.steps ?? 20)),
        n: 1,
      });
      window.setTimeout(() => runNode(node.id), 80);
    } catch (error) {
      setRewriteError(`扩图失败：${String(error)}`);
    } finally {
      setImageBusy(false);
    }
  };

  const run = () => {
    if (isText || !canRun) return;
    runNode(node.id);
  };

  const imageExpandRules = rewriteRules.filter((rule) => rule.mode !== "video");
  const videoExpandRules = rewriteRules.filter((rule) => rule.mode === "video" && rule.id !== "reference-video");
  const defaultExpandRule = isReferenceVideo ? "reference-video" : isVideo ? "wan-video" : "general";

  return (
    <>
      <div
        ref={composerRootRef}
        className={`composer nowheel ${embedded ? "is-embedded" : ""}`}
        style={
          !embedded && position
            ? { left: position.left, top: position.top, bottom: "auto" }
            : undefined
        }
        onPointerDown={(event) => event.stopPropagation()}
        onKeyDown={event => { if (event.key === "Escape") { setParamsOpen(false); setRefsOpen(false); setImageMenuOpen(false); event.stopPropagation(); } }}
        onPointerDownCapture={(event) => {
          const target = event.target as Element | null;
          if (target?.closest(".composer-select-wrap")) {
            setParamsOpen(false);
            setRefsOpen(false);
            setImageMenuOpen(false);
          }
        }}
      >
        <div className="composer-tools">
          {!isText && (
            <>
              <button type="button" className="composer-tool" onClick={() => fileRef.current?.click()}>
                {uploading ? <Loader2 size={14} className="animate-spin" /> : <Upload size={14} />}
                上传
              </button>
              <button
                type="button"
                className={`composer-tool ${refsOpen ? "is-active" : ""}`}
                onClick={() => { setRefsOpen(value => !value); setParamsOpen(false); setImageMenuOpen(false); }}
              >
                <Layers size={14} /> 画布参考
              </button>
              {connections.prompt && (
                <button
                  type="button"
                  className="composer-tool"
                  onClick={() => updateNodeData(node.id, { prompt: connections.prompt })}
                >
                  <Link2 size={14} /> 连线文本
                </button>
              )}
              {!isVideo && (
                <button type="button" className="composer-tool" onClick={() => void openRewrite()}>
                  <Sparkles size={14} /> AI 扩写
                </button>
              )}
              <button
                type="button"
                className={`composer-tool ${data.expandPrompt ? "is-active" : ""}`}
                title={isReferenceVideo ? "参考图视频（i2v/ref2v）：自动英译+细节增强，并锁定参考图人物/服装/场景（不改写）" : "生成前用规则自动扩写提示词（本地/云端 AI，可选）"}
                onClick={() => updateNodeData(node.id, { expandPrompt: !data.expandPrompt })}
              >
                <Sparkles size={14} /> 生成时扩写
              </button>
              {data.expandPrompt && !isReferenceVideo && (
                <Select
                  ariaLabel="扩写规则"
                  className="composer-tool nodrag"
                  value={String(data.expandRule ?? defaultExpandRule)}
                  onValueChange={(value) => updateNodeData(node.id, { expandRule: value })}
                  options={
                    (isVideo ? videoExpandRules : imageExpandRules).length === 0
                      ? [{ value: defaultExpandRule, label: "默认" }]
                      : (isVideo ? videoExpandRules : imageExpandRules).map((rule) => ({ value: rule.id, label: rule.name }))
                  }
                />
              )}
              <button
                type="button"
                className={`composer-tool ${paramsOpen ? "is-active" : ""}`}
                onClick={() => { setParamsOpen(value => !value); setRefsOpen(false); setImageMenuOpen(false); }}
              >
                <SlidersHorizontal size={14} /> 参数
              </button>
            </>
          )}
          {isText && <span className="composer-tool is-static">文本节点</span>}
          <div className="flex-1" />
          <button
            type="button"
            className="composer-tool"
            title="定位节点"
            onClick={() => focusNode(node.id)}
          >
            <Maximize2 size={14} />
          </button>
        </div>

        <div className="composer-main">
          {referenceChips.length > 0 && (
            <div className="composer-refs">
              {referenceChips.map((chip) => (
                <button
                  key={`${chip.kind}-${chip.url}`}
                  type="button"
                  className="composer-ref-chip"
                  title={chip.token ? `插入 ${chip.token}` : chip.label}
                  onClick={() => chip.token && insertToken(chip.token)}
                >
                  {chip.kind === "image" ? (
                    <SafeImg src={chip.url} width={20} height={20} />
                  ) : chip.kind === "video" ? (
                    <Video size={12} />
                  ) : (
                    <AudioLines size={12} />
                  )}
                  <span>{chip.label}</span>
                </button>
              ))}
            </div>
          )}
          {isText ? (
            <textarea
              className="nodrag composer-textarea"
              value={textData.text}
              onChange={(event) => updateNodeData(node.id, { text: event.target.value })}
              placeholder="写下你想讲的故事、场景或角色设定。"
              rows={3}
            />
          ) : isMusic ? (
            <>
              <MentionTextarea
                value={data.prompt}
                onChange={(prompt) => updateNodeData(node.id, { prompt })}
                references={mentionItems}
                onPick={pickMention}
                placeholder="描述音乐风格，例如：Chinese pop, warm piano, female vocal, 90 BPM"
                rows={2}
              />
              <textarea
                className="nodrag composer-textarea composer-lyrics"
                value={data.lyrics ?? ""}
                onChange={(event) => updateNodeData(node.id, { lyrics: event.target.value })}
                placeholder="歌词（支持 [Verse] / [Chorus] 段落标记）"
                rows={4}
              />
            </>
          ) : (
            <>
              <MentionTextarea
                value={data.prompt}
                onChange={(prompt) => updateNodeData(node.id, { prompt })}
                references={mentionItems}
                onPick={pickMention}
                placeholder={
                  isReferenceVideo
                    ? "输入 @ 引用图片/视频/音频，或直接写 <Picture 1> / <Video 1> / <Audio 1>"
                    : isVideo
                      ? "描述画面，输入 @ 引用画布素材"
                      : isEdit
                        ? "描述要修改的内容，输入 @ 引用参考图"
                        : "描述画面，输入 @ 引用画布素材"
                }
                rows={3}
              />
              {isVideo ? (
                <>
                  <textarea
                    className="nodrag composer-textarea composer-lyrics"
                    value={data.negativePrompt ?? ""}
                    onChange={(event) => updateNodeData(node.id, { negativePrompt: event.target.value })}
                    placeholder="负向提示（规避词，可选）：如 mosaic, censorship, watermark, blurry, extra fingers"
                    rows={2}
                  />
                  <label className="nodrag" style={{ display: "flex", alignItems: "center", gap: 8, fontSize: "0.75rem", marginTop: 4 }}>
                    <input
                      type="checkbox"
                      checked={data.h3Nsfw === true}
                      onChange={(event) => updateNodeData(node.id, { h3Nsfw: event.target.checked })}
                    />
                    使用 NSFW 模型（b25-49 int8 检查点，成人向；中文提示词自动英译）
                  </label>
                  <label className="nodrag" style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: "0.75rem", marginTop: 6 }}>
                    <span>视频检查点（高阶，按已下载权重切换）</span>
                    <Select
                      ariaLabel="视频检查点"
                      className="nodrag"
                      value={data.h3Unet ?? ""}
                      onValueChange={(value) => updateNodeData(node.id, { h3Unet: value || undefined })}
                      options={[
                        { value: "", label: "默认（官方 fl2va / ref2va w4a8）" },
                        { value: "minimax_h3_hybrid_fl2va_ref2va_b25-49-int8.safetensors", label: "混合 b25-49 int8（成人向推荐）" },
                        { value: "10Eros_Max_h3_hybrid_beta5_w4a8_14gb_optimized.safetensors", label: "10Eros 混合 w4a8（成人向）" },
                      ]}
                    />
                  </label>
                </>
              ) : null}
            </>
          )}
        </div>

        {!isText && referenceError && <ErrorText message={referenceError} className="composer-error" as="div" />}
        {!embedded && !isText && data.error && (
          <div className="composer-error">{data.error}</div>
        )}

        <div className="composer-bottom">
          {isText ? (
            <>
              <span className="composer-meta">{textData.text.length} 字</span>
              <div className="flex-1" />
              <span className="composer-meta">选中后在画布上双击可继续编辑</span>
            </>
          ) : (
            <>
              <ComposerSelect
                value={data.modelId}
                emptyLabel={model ? `${model.name}（暂不可用）` : "请选择模型"}
                label="模型"
                searchable
                title={model?.tagline ?? model?.description}
                options={modelOptions.map((item) => ({
                  value: item.id,
                  label: item.name,
                  hint: item.tagline,
                }))}
                onChange={(modelId) => {
                  const nextSteps =
                    modelId === miniMaxImage.id ? 6 : modelId === "yue2-int8"
                      ? 32
                      : modelId === "qwen21-pro"
                        ? 20
                        : modelId === "qwen21-fast" || modelId === "moss-sft-8step" || modelId === "moss-sft-int8-8step"
                          ? 8
                          : modelId === "moss-sft-4step"
                            ? 4
                            : modelId === "moss-turbo-15step" || modelId === "moss-turbo-15step-fp8"
                              ? 15
                              : modelId === "moss-sft-50step"
                                ? 50
                                : modelId === "moss-edit"
                                  ? 30
                                  : data.steps;
                  const matching = workflows.find(
                    (item) => item.modelId === modelId && item.modes.includes(mode),
                  );
                  updateNodeData(node.id, {
                    modelId,
                    workflowId: matching?.id,
                    steps: nextSteps,
                    ...(modelId === miniMaxImage.id ? { width: mode === "i2i" ? 2048 : 1024, height: mode === "i2i" ? 2048 : 1024,
                      aspect: "1:1", resolution: mode === "i2i" ? "2K" : "1K", n: 1 } : {}),
                    ...(modelId.startsWith("moss-") && mode === "t2i"
                      ? { mode: "t2i" }
                      : {}),
                  });
                }}
              />

              {workflowOptions.length > 1 && (
                <ComposerSelect
                  label="工作流"
                  searchable
                  className="composer-workflow-select"
                  value={activeWorkflow?.id ?? ""}
                  title={activeWorkflow?.description ?? "选择工作流优化"}
                  emptyLabel="默认工作流"
                  groups={workflowFamilies.map(([family, items]) => ({
                    label: family,
                    options: items.map((item) => ({
                      value: item.id,
                      label: item.name,
                      hint: item.tag,
                    })),
                  }))}
                  onChange={selectWorkflow}
                />
              )}

              <ComposerSelect
                value={mode}
                label="生成方式"
                options={modeOptions.map((item) => ({
                  value: item.id,
                  label: item.label,
                }))}
                onChange={setMode}
              />

              <button
                type="button"
                className="composer-param-chip"
                onClick={() => { setParamsOpen(value => !value); setRefsOpen(false); setImageMenuOpen(false); }}
              >
                {isMusic
                  ? `${data.maxDuration ?? 120}s · ${data.steps}步`
                  : isVideo
                    ? `目标 ${data.duration ?? 5}s · ${data.fps ?? 24}fps · ${data.width > data.height ? "16:9" : "9:16"} · ${videoResolutionOf(data.width, data.height)}${data.generateAudio === false ? " · 静音" : " · 有声"}`
                    : isMiniMaxImage ? `${data.width}×${data.height} · 1张` : `${data.aspect} · ${data.resolution} · ${data.n ?? 1}张`}
              </button>

              {canEditImage && (
                <div className="composer-image-edit-wrap">
                  <button
                    type="button"
                    className={`composer-param-chip composer-image-edit ${
                      imageMenuOpen ? "is-active" : ""
                    }`}
                    disabled={imageBusy}
                    onClick={() => { setImageMenuOpen(value => !value); setParamsOpen(false); setRefsOpen(false); }}
                  >
                    <Crop size={12} /> 图片修改
                  </button>
                  {imageMenuOpen && (
                    <div className="composer-image-menu">
                      <button
                        type="button"
                        onClick={() => {
                          setImageMenuOpen(false);
                          setImageCropOpen(true);
                        }}
                      >
                        <Crop size={12} /> 自由裁剪
                      </button>
                      <button
                        type="button"
                        onClick={() => void cropComposerSquare()}
                      >
                        <Crop size={12} /> 居中裁成 1:1
                      </button>
                      <button
                        type="button"
                        onClick={() => { setImageMenuOpen(false); setGridOpen(true); }}
                      >
                        <Grid2X2 size={12} /> 宫格拆分…
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setImageMenuOpen(false);
                          setMaskOpen(true);
                        }}
                      >
                        <Crop size={12} /> 蒙版重绘
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setImageMenuOpen(false);
                          setOutpaintOpen(true);
                        }}
                      >
                        <Maximize2 size={12} /> 智能扩图
                      </button>
                      {data.maskImageUrl && (
                        <button
                          type="button"
                          onClick={() => {
                            setImageMenuOpen(false);
                            updateNodeData(node.id, { maskImageUrl: undefined });
                          }}
                        >
                          <RotateCcw size={12} /> 清除蒙版
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}

              <div className="flex-1" />

              {!model?.available && <span className="composer-hint">模型暂不可用</span>}
              {needsReference && (isCover ? !refAudios.length : isReferenceVideo ? !refCount : !refImages.length) && (
                <span className="composer-hint">
                  {isCover
                    ? "先加人声参考"
                    : isReferenceVideo
                      ? "先加参考素材"
                      : "先加参考图"}
                </span>
              )}
              <span className={`composer-status ${status === "failed" ? "is-error" : ""}`}>
                {status === "running" || status === "queued"
                  ? status === "queued"
                    ? "排队中"
                    : `生成中 ${Math.floor(elapsed)}s`
                  : status === "succeeded"
                    ? "完成"
                    : status === "failed"
                      ? "失败"
                      : "就绪"}
              </span>

              {status === "running" || status === "queued" ? (
                <button type="button" className="composer-run is-stop" title="停止生成" aria-label="停止生成" onClick={() => stopNode(node.id)}>
                  <Square size={14} />
                </button>
              ) : (
                <button
                  type="button"
                  className="composer-run"
                  disabled={!canRun}
                  onClick={run}
                  title="运行"
                >
                  <ArrowUp size={18} />
                </button>
              )}
            </>
          )}
        </div>

        {paramsOpen && !isText && (
          <div className="composer-pop" onPointerDown={(event) => event.stopPropagation()}>
            {isMusic ? (
              <>
                <div className="composer-pop-title">时长</div>
                <div className="composer-grid4">
                  {[60, 120, 180, 300].map((value) => (
                    <button
                      key={value}
                      className={`composer-chip ${(data.maxDuration ?? 120) === value ? "is-active" : ""}`}
                      onClick={() => updateNodeData(node.id, { maxDuration: value, duration: value })}
                    >
                      {value}s
                    </button>
                  ))}
                </div>
                <div className="composer-range-row mt-2">
                  <span className="composer-meta">8s</span>
                  <input
                    className="nodrag composer-range"
                    type="range"
                    min={8}
                    max={600}
                    step={1}
                    value={data.maxDuration ?? 120}
                    style={sliderStyle(data.maxDuration ?? 120, 8, 600)}
                    onPointerDown={(event) => event.stopPropagation()}
                    onChange={(event) => {
                      const value = Math.max(8, Math.min(600, Number(event.target.value) || 120));
                      updateNodeData(node.id, { maxDuration: value, duration: value });
                    }}
                  />
                  <span className="composer-range-value">{data.maxDuration ?? 120}s</span>
                </div>
                <div className="composer-pop-title mt-3">步数 / 种子</div>
                <div className="composer-inline">
                  <input
                    className="composer-input"
                    type="number"
                    min={4}
                    max={64}
                    value={data.steps}
                    onChange={(event) =>
                      updateNodeData(node.id, {
                        steps: Math.max(4, Math.min(64, Number(event.target.value) || 32)),
                      })
                    }
                  />
                  <input
                    className="composer-input flex-1"
                    type="number"
                    value={data.seed}
                    onChange={(event) =>
                      updateNodeData(node.id, { seed: Number(event.target.value) || 0 })
                    }
                  />
                  <button
                    type="button"
                    className="composer-chip"
                    onClick={() =>
                      updateNodeData(node.id, { seed: Math.floor(Math.random() * 2 ** 32) })
                    }
                  >
                    随机
                  </button>
                </div>
              </>
            ) : isVideo ? (
              <>
                <div className="composer-pop-title">目标时长</div>
                <div className="composer-grid4">
                  {[5, 8, 10, 15].map((value) => (
                    <button
                      key={value}
                      className={`composer-chip ${(data.duration ?? 5) === value ? "is-active" : ""}`}
                      onClick={() => updateNodeData(node.id, { duration: value })}
                    >
                      {value}s
                    </button>
                  ))}
                </div>
                <div className="composer-range-row mt-2">
                  <span className="composer-meta">1s</span>
                  <input
                    className="nodrag composer-range"
                    type="range"
                    min={1}
                    max={15}
                    step={1}
                    value={data.duration ?? 5}
                    style={sliderStyle(data.duration ?? 5, 1, 15)}
                    onPointerDown={(event) => event.stopPropagation()}
                    onChange={(event) =>
                      updateNodeData(node.id, {
                        duration: Math.max(1, Math.min(15, Number(event.target.value) || 5)),
                      })
                    }
                  />
                  <span className="composer-range-value">{data.duration ?? 5}s</span>
                </div>
                <p className="composer-meta mt-2">结果按 {data.fps ?? 24}fps 交付，时长对齐到最近一帧；完成后显示实测时长。</p>
                <div className="composer-pop-title mt-3">画幅 / 清晰度</div>
                <div className="composer-grid2">
                  {(["16:9", "9:16"] as const).map((aspect) => (
                    <button
                      key={aspect}
                      className={`composer-chip ${(data.width > data.height ? "16:9" : "9:16") === aspect ? "is-active" : ""}`}
                      onClick={() => {
                        const size = videoSizeFor(
                          videoResolutionOf(data.width, data.height),
                          aspect === "9:16",
                        );
                        updateNodeData(node.id, size);
                      }}
                    >
                      {aspect === "16:9" ? "横屏" : "竖屏"}
                    </button>
                  ))}
                </div>
                <div className="composer-grid2 mt-1">
                  {(["480P", "720P", "768P", "1080P"] as const).map((resolution) => (
                    <button
                      key={resolution}
                      className={`composer-chip ${
                        videoResolutionOf(data.width, data.height) === resolution
                          ? "is-active"
                          : ""
                      }`}
                      onClick={() => {
                        const size = videoSizeFor(
                          resolution,
                          data.width < data.height,
                        );
                        updateNodeData(node.id, size);
                      }}
                    >
                      {resolution}
                    </button>
                  ))}
                </div>
                {videoResolutionOf(data.width, data.height) === "1080P" && (
                  <div className="composer-video-warning">
                    1080P 需要 24GB 以上显存；12GB 显卡可能 OOM，建议先试 720P。
                  </div>
                )}
                {videoResolutionOf(data.width, data.height) === "720P" && (
                  <div className="composer-video-warning">
                    720P 比 480P 更吃显存，建议先跑 3–5 秒测试。
                  </div>
                )}
                <div className="composer-audio-row">
                  <span className="composer-audio-copy">
                    <span>生成音频</span>
                    <small>关闭后输出无声视频，只要画面</small>
                  </span>
                  <button
                    type="button"
                    // role="switch" + aria-checked 才是开关语义，否则读屏只念「按钮」。
                    // 名字用固定的 aria-label：title 原先是随状态变的「关闭音频/开启音频」，
                    // 名字变来变去，读屏会当成两个不同的控件。
                    role="switch"
                    aria-checked={data.generateAudio !== false}
                    aria-label="生成音频"
                    className={`composer-switch ${data.generateAudio !== false ? "is-on" : ""}`}
                    title={data.generateAudio !== false ? "关闭音频" : "开启音频"}
                    onClick={() =>
                      updateNodeData(node.id, {
                        generateAudio: data.generateAudio === false,
                      })
                    }
                  >
                    <span aria-hidden="true" />
                  </button>
                </div>
              </>
            ) : isMiniMaxImage ? (
              <>
                <div className="composer-pop-title">MiniMax图像 · 已验证设置</div>
                <p className="composer-meta">原生生成、6步、每次1张。4K方图4096×4096，本机单张样本约63秒；编辑仍使用2048。</p>
                <div className="composer-grid2">
                  {(isEdit ? [2048] : [1024, 2048, 4096]).map(size => <button key={size} type="button"
                    className={`composer-chip ${data.width === size && data.height === size ? "is-active" : ""}`}
                    onClick={() => updateNodeData(node.id, { width: size, height: size, steps: 6, n: 1, aspect: "1:1", resolution: size === 4096 ? "4K" : size === 2048 ? "2K" : "1K" })}>
                    {size}×{size}
                  </button>)}
                </div>
                <p className="composer-meta mt-2">本地Community License模型。1024编辑画质未通过，暂不开放。</p>
              </>
            ) : (
              <>
                <div className="composer-pop-title">比例</div>
                <div className="composer-grid5">
                  {["1:1", "16:9", "9:16", "4:3", "3:4"].map((aspect) => (
                    <button
                      key={aspect}
                      className={`composer-chip ${data.aspect === aspect ? "is-active" : ""}`}
                      onClick={() => {
                        const [a, b] = aspect.split(":").map(Number);
                        const base = data.resolution === "2K" ? 1536 : 1024;
                        const width = a > b ? base : Math.round((base * a) / b);
                        const height = b > a ? base : Math.round((base * b) / a);
                        updateNodeData(node.id, {
                          aspect,
                          width: Math.round(width / 16) * 16,
                          height: Math.round(height / 16) * 16,
                        });
                      }}
                    >
                      {aspect}
                    </button>
                  ))}
                </div>
                <div className="composer-pop-title mt-3">清晰度 / 张数</div>
                <div className="composer-grid2">
                  {(["1K", "2K"] as const).map((resolution) => (
                    <button
                      key={resolution}
                      className={`composer-chip ${data.resolution === resolution ? "is-active" : ""}`}
                      onClick={() => {
                        const base = resolution === "2K" ? 1536 : 1024;
                        const [a, b] = data.aspect.split(":").map(Number);
                        updateNodeData(node.id, {
                          resolution,
                          width: Math.round((a > b ? base : (base * a) / b) / 16) * 16,
                          height: Math.round((b > a ? base : (base * b) / a) / 16) * 16,
                        });
                      }}
                    >
                      {resolution}
                    </button>
                  ))}
                </div>
                <div className="composer-grid4 mt-1">
                  {[1, 2, 3, 4].map((value) => (
                    <button
                      key={value}
                      className={`composer-chip ${(data.n ?? 1) === value ? "is-active" : ""}`}
                      onClick={() => updateNodeData(node.id, { n: value })}
                    >
                      {value}张
                    </button>
                  ))}
                </div>
              </>
            )}
            <details className="composer-advanced"><summary>高级参数 · 步数与种子</summary>
            <div className="composer-pop-title mt-3">步数 / 种子</div>
            <div className="composer-inline">
              <input
                className="composer-input"
                type="number"
                min={1}
                max={60}
                value={data.steps}
                disabled={isMiniMaxImage}
                onChange={(event) =>
                  updateNodeData(node.id, {
                    steps: Math.max(1, Math.min(60, Number(event.target.value) || 1)),
                  })
                }
              />
              <input
                className="composer-input flex-1"
                type="number"
                value={data.seed}
                onChange={(event) =>
                  updateNodeData(node.id, { seed: Number(event.target.value) || 0 })
                }
              />
              <button
                type="button"
                className="composer-chip"
                onClick={() => updateNodeData(node.id, { seed: Math.floor(Math.random() * 2 ** 32) })}
              >
                随机
              </button>
            </div></details>
          </div>
        )}

        {refsOpen && !isText && (
          <div className="composer-pop is-refs" onPointerDown={(event) => event.stopPropagation()}>
            <div className="composer-pop-title">从画布引用已有节点</div>
            <div className="composer-ref-list">
              {candidates.length === 0 && (
                <div className="composer-empty">画布里还没有可引用的图片、视频或音频节点。</div>
              )}
              {candidates.map(({ item, kind, preview }) => (
                <button
                  key={item.id}
                  type="button"
                  className="composer-candidate"
                  onClick={() => {
                    const added = referenceNode(node.id, item.id);
                    if (
                      added &&
                      (isReferenceVideo ||
                        (isVideo && (kind === "video" || kind === "audio")))
                    ) {
                      if (kind === "image") {
                        insertToken(`<Picture ${refImages.length + 1}>`);
                      } else if (kind === "video") {
                        insertToken(`<Video ${refVideos.length + 1}>`);
                      } else if (kind === "audio") {
                        insertToken(`<Audio ${refAudios.length + 1}>`);
                      }
                    }
                    setRefsOpen(false);
                  }}
                >
                  <span className="composer-candidate-thumb">
                    {preview && kind === "image" ? (
                      <SafeImg src={preview} width={28} height={28} />
                    ) : kind === "video" ? (
                      <Video size={14} />
                    ) : kind === "audio" ? (
                      <AudioLines size={14} />
                    ) : (
                      <Link2 size={14} />
                    )}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-left">
                    {String((item.data as Record<string, unknown>).title ?? item.id)}
                  </span>
                  <span className="composer-candidate-kind">{kind}</span>
                  <Check size={12} className="text-[#6ee7ff]" />
                </button>
              ))}
            </div>
          </div>
        )}

        <input
          ref={fileRef}
          className="hidden"
          type="file"
          accept={isVideo ? "image/*,video/*,audio/*" : "image/*"}
          onChange={(event) => void addReference(event.target.files?.[0])}
        />
      </div>

      {rewriteOpen && (
        <Modal
          open
          onClose={() => setRewriteOpen(false)}
          label={`AI ${isEdit ? "编辑" : "图片"}扩写`}
          className="dg-modal-mid"
        >
            <div className="flex max-h-[82vh] w-full flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#202020] shadow-2xl">
              <div className="flex items-center gap-2 border-b border-white/8 px-4 py-3">
                <Sparkles size={14} className="text-[#6ee7ff]" />
                <div className="flex-1 text-[0.8125rem] text-zinc-100">
                  AI {isEdit ? "编辑" : "图片"}扩写
                </div>
                <button
                  type="button"
                  className="rounded-lg px-2 py-1 text-[0.625rem] text-zinc-400 hover:bg-white/8 hover:text-zinc-100"
                  onClick={() => setRewriteSettingsOpen((value) => !value)}
                >
                  API 设置
                </button>
                <button className="grid h-7 w-7 place-items-center rounded-lg text-zinc-500 hover:bg-white/8" onClick={() => setRewriteOpen(false)}>
                  <X size={14} />
                </button>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto p-4">
                {rewriteSettingsOpen ? (
                  <div className="space-y-3">
                    <p className="text-[0.625rem] leading-4 text-zinc-500">
                      API Key 只保存在本机，不会写进画布。支持 OpenAI 兼容接口。
                    </p>
                    <label className="block text-[0.625rem] text-zinc-400">
                      API Key
                      <input
                        className="mt-1 h-8 w-full rounded-lg border border-white/10 bg-[#181818] px-2 text-[0.6875rem] text-zinc-200 outline-none focus:border-[#6ee7ff]/60"
                        type="password"
                        value={rewriteKey}
                        onChange={(event) => setRewriteKey(event.target.value)}
                        placeholder={
                          rewriteSettings?.hasKey
                            ? "已设置，留空则保持不变"
                            : "sk-..."
                        }
                      />
                    </label>
                    <label className="block text-[0.625rem] text-zinc-400">
                      Base URL
                      <input
                        className="mt-1 h-8 w-full rounded-lg border border-white/10 bg-[#181818] px-2 text-[0.6875rem] text-zinc-200 outline-none focus:border-[#6ee7ff]/60"
                        value={rewriteBase}
                        onChange={(event) => setRewriteBase(event.target.value)}
                      />
                    </label>
                    <label className="block text-[0.625rem] text-zinc-400">
                      模型
                      <input
                        className="mt-1 h-8 w-full rounded-lg border border-white/10 bg-[#181818] px-2 text-[0.6875rem] text-zinc-200 outline-none focus:border-[#6ee7ff]/60"
                        value={rewriteModel}
                        onChange={(event) => setRewriteModel(event.target.value)}
                      />
                    </label>
                    {rewriteError && (
                      <div className="rounded-lg border border-rose-500/20 bg-rose-500/10 px-2.5 py-2 text-[0.625rem] text-rose-200">
                        {rewriteError}
                      </div>
                    )}
                  </div>
                ) : (
                  <>
                    <textarea
                      className="min-h-[260px] w-full resize-y rounded-xl border border-white/10 bg-[#181818] px-3 py-2.5 text-[0.75rem] leading-5 text-zinc-200 outline-none"
                      value={rewriteText}
                      onChange={(event) => setRewriteText(event.target.value)}
                      placeholder="DeepSeek 会按 Qwen 规则输出最终 Prompt…"
                    />
                    {rewriteError && (
                      <div className="mt-2 rounded-lg border border-rose-500/20 bg-rose-500/10 px-2.5 py-2 text-[0.625rem] text-rose-200">
                        {rewriteError}
                      </div>
                    )}
                  </>
                )}
              </div>
              <div className="flex justify-end gap-2 border-t border-white/8 px-4 py-3">
                <button className="rounded-lg px-3 py-1.5 text-[0.6875rem] text-zinc-400 hover:bg-white/8" onClick={() => setRewriteOpen(false)}>
                  丢弃
                </button>
                {rewriteSettingsOpen ? (
                  <button
                    className="rounded-lg bg-[#6ee7ff] px-3 py-1.5 text-[0.6875rem] font-semibold text-zinc-900 disabled:opacity-40"
                    disabled={rewriteSettingsBusy}
                    onClick={() => void saveRewriteConfig()}
                  >
                    {rewriteSettingsBusy ? "保存中…" : "保存并扩写"}
                  </button>
                ) : (
                  <button
                    className="rounded-lg bg-[#6ee7ff] px-3 py-1.5 text-[0.6875rem] font-semibold text-zinc-900 disabled:opacity-40"
                    disabled={!rewriteText.trim() || rewriteBusy}
                    onClick={() => {
                      updateNodeData(node.id, { prompt: rewriteText.trim() });
                      setRewriteOpen(false);
                    }}
                  >
                    应用
                  </button>
                )}
              </div>
            </div>
        </Modal>
      )}
      {gridOpen && imageEditUrl && <GridSplitDialog url={imageEditUrl} onClose={() => setGridOpen(false)}
        onApply={async (blob, region, rows, columns) => {
          await addComposerImage(blob, `split-${region.row + 1}-${region.column + 1}.png`,
            (region.column + 1) * 300,
            { kind: "grid", sourceNodeId: node.id, sourceUrl: imageEditUrl, rows, columns, ...region },
            (region.row + 1) * 240);
        }} />}
      {imageCropOpen && imageEditUrl && (
        <ImageCropDialog
          url={imageEditUrl}
          onClose={() => setImageCropOpen(false)}
          onApply={async (blob) => {
            setImageBusy(true);
            try {
              await addComposerImage(blob, "crop.png", 320);
            } finally {
              setImageBusy(false);
            }
          }}
        />
      )}
      {maskOpen && imageEditUrl && (
        <MaskEditDialog
          url={imageEditUrl}
          onClose={() => setMaskOpen(false)}
          onApply={applyMaskEdit}
        />
      )}
      {outpaintOpen && imageEditUrl && (
        <OutpaintDialog
          url={imageEditUrl}
          onClose={() => setOutpaintOpen(false)}
          onApply={applyOutpaint}
        />
      )}
    </>
  );
}
