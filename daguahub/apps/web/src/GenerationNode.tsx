import { useContext, useEffect, useMemo, useRef, useState } from "react";
import { Handle, Position, type NodeProps } from "@xyflow/react";
import {
  AlertCircle,
  AudioLines,
  Copy,
  Download,
  History,
  Image as ImageIcon,
  ImageOff,
  Layers,
  Loader2,
  Maximize2,
  Music2,
  Play,
  Trash2,
  Video,
} from "lucide-react";
import type { JobSnapshot } from "@daguahub/core";
import { miniMaxImage, miniMaxImageIssue } from "@daguahub/core";
import {
  cancelJob,
  cleanupMemory,
  fetchHardware,
  fetchJob,
  submitGeneration,
} from "./api";
import { CanvasContext } from "./CanvasContext";
import { NodeActions } from "./NodeActions";
import { referenceIssue } from "./referenceValidation";
import { NodeComposer } from "./NodeComposer";
import { NodePlus } from "./NodePlus";
import { NodeTitle } from "./NodeTitle";
import { useTheme } from "./theme";
import { announce } from "./ui/live";
import { useVisibleInterval } from "./ui/useVisibleInterval";
import type { CanvasNode, GenerationData, GenerationOutput } from "./types";
import { useConfirm } from "./ui/ConfirmDialog";
import { useScrollableHints } from "./ui/scrollHints";

function asOutputs(data: GenerationData, isVideo: boolean): GenerationOutput[] {
  if (Array.isArray(data.outputs) && data.outputs.length) {
    return data.outputs as GenerationOutput[];
  }
  if (data.videoUrl) return [{ url: data.videoUrl, kind: "video" }];
  if (data.imageUrl) {
    return [{ url: data.imageUrl, kind: isVideo ? "video" : "image" }];
  }
  return [];
}

function toOutputs(job: JobSnapshot): GenerationOutput[] {
  return (job.outputs ?? []).map((output) => {
    const kind =
      output.kind ??
      (/\.(mp4|webm|mov|mkv)$/i.test(output.filename)
        ? "video"
        : /\.(mp3|wav|flac|m4a|ogg)$/i.test(output.filename)
          ? "audio"
          : "image");
    return {
      url: output.url,
      kind,
      filename: output.filename,
      width: output.width,
      height: output.height,
      duration: output.duration,
      fps: output.fps,
      frameCount: output.frameCount,
    };
  });
}

function seconds(value?: number) {
  if (!value || value < 0) return "0:00";
  const total = Math.round(value);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

export function GenerationNode({ id, data: rawData }: NodeProps<CanvasNode>) {
  const data = rawData as unknown as GenerationData;
  const { progressSkin } = useTheme();
  const mode = data.mode ?? "t2i";
  const isReferenceVideo = mode === "ref2v";
  const isVideo = mode === "t2v" || mode === "i2v" || isReferenceVideo;
  const isEdit = mode === "i2i";
  const isMusic = mode === "t2m" || mode === "cover";
  const isCover = mode === "cover";
  const needsReference = isEdit || mode === "i2v" || isReferenceVideo || isCover;
  const ctx = useContext(CanvasContext);
  const confirmAction = useConfirm();
  const [busy, setBusy] = useState(false);
  const [canceling, setCanceling] = useState(false);
  const [elapsed, setElapsed] = useState(() => {
    const startedAt = Number(data.startedAt ?? 0);
    return startedAt ? Math.max(0, (Date.now() - startedAt) / 1000) : 0;
  });
  const previewVideo = useRef<HTMLVideoElement>(null);
  const mounted = useRef(true);
  const cancelRequested = useRef(false);
  const stopping = useRef(false);
  const cancelWarning = useRef<string | undefined>(undefined);
  const lastRunToken = useRef(String(data.runToken ?? ""));
  const lastStopToken = useRef(String(data.stopToken ?? ""));
  const resumeStarted = useRef(false);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  if (!ctx) throw new Error("CanvasContext missing");
  const { models, workflows, updateNodeData, getConnections, openLightbox } = ctx;
  const model = models.find((item) => item.id === data.modelId);
  const nodeHidden = Boolean(ctx.nodes.find((item) => item.id === id)?.hidden);
  const status = data.status;
  const outputs = asOutputs(data, isVideo);
  const resultsRef = useRef<HTMLDivElement>(null);
  useScrollableHints(resultsRef, outputs.length);
  const history = Array.isArray(data.history)
    ? (data.history as GenerationOutput[])
    : outputs;
  const olderHistory = history.filter(
    (item) => !outputs.some((current) => current.url === item.url),
  );
  const activeIndex = Math.min(
    Math.max(0, data.activeOutput ?? 0),
    Math.max(0, outputs.length - 1),
  );
  const active = outputs[activeIndex];
  // 媒体文件被移走（清理过 output 目录）或服务没起来时，<img>/<video> 会直接
  // 显示浏览器破图标，节点上那点尺寸里根本看不出这是「文件没了」还是「还在转」。
  // 按 url 记，切输出、切历史都不串。
  const [broken, setBroken] = useState<Set<string>>(new Set());
  const markBroken = (url: string) => {
    setBroken((prev) => {
      if (prev.has(url)) return prev;
      const next = new Set(prev);
      next.add(url);
      return next;
    });
  };
  const activeBroken = active ? broken.has(active.url) : false;
  // While a (re)generation is queued/running, stop the previously generated clip
  // from looping underneath the progress mask (pause + rewind, and drop `loop` below).
  const videoBusy = status === "running" || status === "queued";
  // 生成失败条原来是条件渲染的 role="alert"（读屏读不到）。视觉照旧渲染在节点上，
  // 播报交给常驻区域，带上节点标题便于在长画布里定位是哪一张。
  const failText = status === "failed" && data.error ? String(data.error) : "";
  useEffect(() => {
    if (!failText) return;
    announce(`生成失败：${failText}`, { urgent: true });
  }, [failText]);
  useEffect(() => {
    const video = previewVideo.current;
    if (!video) return;
    if (videoBusy) {
      try { video.pause(); } catch { /* ignore */ }
      try { video.currentTime = 0; } catch { /* ignore */ }
    }
  }, [videoBusy]);
  const connections = getConnections(id);
  const manualReferenceCount =
    (Array.isArray(data.referenceUrls) ? data.referenceUrls.length : 0) +
    (Array.isArray(data.referenceVideos) ? data.referenceVideos.length : 0) +
    (Array.isArray(data.referenceAudios) ? data.referenceAudios.length : 0);
  const refImageCount = data.referenceUrls?.length
    ? data.referenceUrls.length
    : connections.referenceUrls.length;
  const refVideoCount = data.referenceVideos?.length
    ? data.referenceVideos.length
    : connections.referenceVideos.length;
  const refAudioCount = data.referenceAudios?.length
    ? data.referenceAudios.length
    : connections.referenceAudios.length;
  const referenceCount = manualReferenceCount
    ? manualReferenceCount
    : refImageCount + refVideoCount + refAudioCount;
  const missingReference = needsReference && referenceCount === 0;
  const referenceError = referenceIssue(mode, data.modelId, data.prompt ?? "", {
    images: data.referenceUrls?.length ? data.referenceUrls : connections.referenceUrls,
    videos: data.referenceVideos?.length ? data.referenceVideos : connections.referenceVideos,
    audios: data.referenceAudios?.length ? data.referenceAudios : connections.referenceAudios,
  }) ?? (data.modelId === miniMaxImage.id ? miniMaxImageIssue({ ...data,
    referenceImageUrls: data.referenceUrls?.length ? data.referenceUrls : connections.referenceUrls,
    referenceVideoUrls: data.referenceVideos?.length ? data.referenceVideos : connections.referenceVideos,
    referenceAudioUrls: data.referenceAudios?.length ? data.referenceAudios : connections.referenceAudios,
  }) : undefined);
  const canRun = Boolean(model?.available && !missingReference && !referenceError);

  const update = (patch: Partial<GenerationData>) =>
    updateNodeData(id, patch as Record<string, unknown>);

  // 运行中每秒刷新计时；整页在后台时不刷，省掉没人看的重渲染。
  const countingStartedAt = Number(data.startedAt ?? Date.now());
  useVisibleInterval(
    () => setElapsed(Math.max(0, (Date.now() - countingStartedAt) / 1000)),
    1000,
    status === "running" || status === "queued",
  );


  const applyJob = (job: JobSnapshot) => {
    if (job.finishedAt) cancelWarning.current = undefined;
    if (job.status === "canceled") {
      update({ status: "idle", error: job.error === "已取消" ? undefined : job.error, elapsed: 0, startedAt: undefined });
      return;
    }
    if (job.status === "failed") {
      update({
        status: "failed",
        error: job.error ?? "生成失败，查看 ComfyUI 日志。",
        elapsed: job.finishedAt ? (job.finishedAt - job.startedAt) / 1000 : elapsed,
        startedAt: undefined,
      });
      return;
    }
    if (job.status !== "succeeded") return;
    const next = toOutputs(job);
    if (!next.length) {
      update({ status: "failed", error: "ComfyUI 没有返回任何结果。", startedAt: undefined });
      return;
    }
    const firstImage = next.find((item) => item.kind === "image");
    const firstVideo = next.find((item) => item.kind === "video");
    const previousOutputs = Array.isArray(data.outputs)
      ? (data.outputs as GenerationOutput[])
      : [];
    const previousHistory = [
      ...(Array.isArray(data.history)
        ? (data.history as GenerationOutput[])
        : []),
      ...previousOutputs,
    ];
    const nextUrls = new Set(next.map((item) => item.url));
    const history = [
      ...next,
      ...previousHistory.filter((item) => !nextUrls.has(item.url)),
    ].slice(0, 24);
    update({
      status: "succeeded",
      outputs: next,
      history,
      imageUrl: firstImage?.url,
      videoUrl: firstVideo?.url,
      activeOutput: 0,
      error: job.error,
      elapsed: job.finishedAt ? (job.finishedAt - job.startedAt) / 1000 : undefined,
      startedAt: undefined,
    });
  };

  const pollJob = async (jobId: string) => {
    const timeoutMinutes = isMusic ? 60 : isVideo ? 90 : 30;
    const deadline = Date.now() + timeoutMinutes * 60_000;
    while (mounted.current && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 2000));
      if (!mounted.current || cancelRequested.current) return;
      try {
        const job = await fetchJob(jobId);
        if (job.status === "succeeded" || job.status === "failed" || job.status === "canceled") {
          applyJob(job);
          return;
        }
        update({
          status: job.status === "running" ? "running" : "queued",
          startedAt: job.startedAt,
          error: [job.error, cancelWarning.current].filter(Boolean).join("\n") || undefined,
        });
      } catch (error) {
        if (String(error).includes("HTTP 404")) {
          update({
            status: "failed",
            error: "任务记录已丢失，请重新运行。",
            startedAt: undefined,
          });
          return;
        }
        // transient hub / comfy hiccup
      }
    }
    if (mounted.current) {
      update({
        status: "failed",
        error: `等待超时（${timeoutMinutes} 分钟）。`,
        startedAt: undefined,
      });
    }
  };

  const applyExistingJob = async (jobId: string) => {
    const job = await fetchJob(jobId);
    if (job.status === "succeeded" || job.status === "failed" || job.status === "canceled") {
      applyJob(job);
      setBusy(false);
      return;
    }
    setBusy(true);
    update({ status: job.status, startedAt: job.startedAt, error: job.error });
    await pollJob(job.id);
    if (mounted.current) setBusy(false);
  };

  useEffect(() => {
    if (resumeStarted.current) return;
    if (!data.jobId || (status !== "running" && status !== "queued")) return;
    resumeStarted.current = true;
    void applyExistingJob(data.jobId).catch(() => {
      if (!mounted.current) return;
      update({
        status: "idle",
        jobId: undefined,
        error: "上次任务已中断，请重新生成。",
        startedAt: undefined,
      });
      setBusy(false);
    });
  }, []);

  const highResolutionPreflight = async (): Promise<string | null> => {
    if (!isVideo) return null;
    const longest = Math.max(Number(data.width ?? 0), Number(data.height ?? 0));
    if (longest < 1280) return null;
    try {
      let hardware = await fetchHardware();
      if ((hardware.primaryGpu?.freeMiB ?? 0) < 2500) {
        await cleanupMemory("soft").catch(() => undefined);
        await new Promise((resolve) => setTimeout(resolve, 1500));
        hardware = await fetchHardware();
      }
      const totalGb = (hardware.primaryGpu?.totalMiB ?? 0) / 1024;
      const freeGb = (hardware.primaryGpu?.freeMiB ?? 0) / 1024;
      const is1080 = longest >= 1920;
      const threshold = is1080 ? 24 : 12;
      if (totalGb > 0 && totalGb < threshold) {
        const ok = await confirmAction({
          title: `${is1080 ? "1080P" : "720P"} 在这张显卡上很可能爆显存`,
          body:
            `总显存约 ${Math.round(totalGb)}GB，当前空闲约 ${Math.round(freeGb)}GB。` +
            (is1080 ? "已自动释放一次显存。" : "建议先跑 3 秒以内的短片段。"),
          confirmText: "仍然继续",
          danger: true,
        });
        if (!ok) return "已取消高分辨率生成。";
      }
      return null;
    } catch {
      return null;
    }
  };

  const run = async () => {
    if (referenceError) { update({ error: referenceError }); return; }
    if (!canRun) return;
    const prompt =
      String(data.prompt ?? "").trim() ||
      String(connections.prompt ?? "").trim();
    const lyrics = isMusic
      ? String(data.lyrics ?? "").trim() || String(connections.lyrics ?? "").trim()
      : undefined;
    if (!prompt) {
      update({ status: "failed", error: "先写提示词，再运行。" });
      return;
    }
    if (missingReference) {
      update({
        status: "failed",
        error: isCover
          ? "先加一段音频作为人声参考。"
          : isReferenceVideo
            ? "先加参考素材。"
            : "先加参考图。",
      });
      return;
    }
    const preflightError = await highResolutionPreflight();
    if (preflightError) {
      update({ status: "idle", error: preflightError });
      return;
    }
    cancelRequested.current = false;
    cancelWarning.current = undefined;
    setBusy(true);
    setElapsed(0);
    update({
      status: "running",
      error: undefined,
      jobId: undefined,
      startedAt: Date.now(),
      elapsed: 0,
    });
    try {
      const effectiveWorkflow = workflows.find(
        (item) => item.id === data.workflowId && item.modes.includes(mode),
      );
      const job = await submitGeneration({
        productionMode: data.productionMode,
        prompt,
        negativePrompt: typeof data.negativePrompt === "string" ? data.negativePrompt : undefined,
        h3Nsfw: isVideo && data.h3Nsfw === true ? true : undefined,
        h3Unet: isVideo && typeof data.h3Unet === "string" && data.h3Unet ? data.h3Unet : undefined,
        expandPrompt: data.expandPrompt === true ? true : undefined,
        expandRule: data.expandPrompt === true && typeof data.expandRule === "string" && data.expandRule ? data.expandRule : undefined,
        mode,
        modelId: data.modelId,
        workflowId: effectiveWorkflow?.id,
        h3Profile: isVideo ? data.h3Profile : undefined,
        width: data.width,
        height: data.height,
        steps: data.steps,
        seed: data.seed,
        n: data.n ?? 1,
        duration: isVideo ? (data.duration ?? 5) : undefined,
        fps: isVideo ? (data.fps ?? 24) : undefined,
        generateAudio: isVideo ? data.generateAudio !== false : undefined,
        musicStyle: isMusic ? prompt : undefined,
        lyrics: isMusic ? lyrics : undefined,
        cot: isMusic ? data.cot ?? "off" : undefined,
        maxDuration: isMusic ? (data.maxDuration ?? 120) : undefined,
        referenceImageUrls: needsReference
          ? data.referenceUrls?.length
            ? data.referenceUrls
            : connections.referenceUrls
          : undefined,
        maskImageUrl: data.maskImageUrl,
        referenceVideoUrls: isReferenceVideo
          ? data.referenceVideos?.length
            ? data.referenceVideos
            : connections.referenceVideos
          : undefined,
        referenceAudioUrls:
          isReferenceVideo || isCover
            ? data.referenceAudios?.length
              ? data.referenceAudios
              : connections.referenceAudios
            : undefined,
      });
      update({
        jobId: job.id,
        status: job.status === "canceled" ? "idle" : job.status,
        startedAt: job.startedAt,
        error: job.error,
      });
      await pollJob(job.id);
    } catch (error) {
      update({ status: "failed", error: String(error), startedAt: undefined });
    } finally {
      if (mounted.current) setBusy(false);
    }
  };

  const stop = async () => {
    if (stopping.current) return;
    if (!data.jobId) {
      update({ error: "任务正在提交，取得任务编号后才能确认停止。" });
      return;
    }
    stopping.current = true;
    setCanceling(true);
    try {
      const job = await cancelJob(data.jobId);
      if (!job.finishedAt) throw new Error("尚未确认任务已停止");
      cancelRequested.current = true;
      applyJob(job);
      setBusy(false);
    } catch {
      cancelWarning.current = "停止未获确认，任务仍在跟踪。请稍后重试，不要重复提交。";
      update({ error: cancelWarning.current });
    } finally {
      stopping.current = false;
      if (mounted.current) setCanceling(false);
    }
  };

  useEffect(() => {
    const token = String(data.runToken ?? "");
    if (!token || token === lastRunToken.current) return;
    lastRunToken.current = token;
    void run();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data.runToken]);

  useEffect(() => {
    const token = String(data.stopToken ?? "");
    if (!token || token === lastStopToken.current) return;
    lastStopToken.current = token;
    void stop();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data.stopToken]);

  const switchMode = (next: string) => {
    const modelId =
      next === "ref2v"
        ? "h3-ref2v"
        : next === "t2m" || next === "cover"
          ? "yue2-int8"
          : next === "t2v" || next === "i2v"
            ? "h3-t2v"
            : next === "i2i"
              ? "qwen21-edit"
              : "qwen21-pro";
    const workflow = workflows.find(
      (item) => item.modelId === modelId && item.modes.some((itemMode) => itemMode === next),
    );
    update({
      mode: next as GenerationData["mode"],
      modelId,
      workflowId: workflow?.id,
      steps: next === "t2m" || next === "cover" ? 32 : next === "ref2v" || next === "t2v" || next === "i2v" ? 8 : 20,
    });
  };

  const suggestions = useMemo(() => {
    if (isMusic) {
      return [];
    }
    if (isVideo) {
      return [
        { label: "文生视频", mode: "t2v" },
        { label: "首帧视频", mode: "i2v" },
        { label: "全能参考", mode: "ref2v" },
      ].filter((item) => item.mode !== mode);
    }
    if (isEdit) {
      return [
        { label: "图生图", mode: "i2i" },
        { label: "文生图", mode: "t2i" },
      ].filter((item) => item.mode !== mode);
    }
    return [
      { label: "文生图", mode: "t2i" },
      { label: "图片编辑", mode: "i2i" },
    ].filter((item) => item.mode !== mode);
  }, [isEdit, isMusic, isVideo, mode]);

  const statusLabel = !model?.available
    ? "不可用"
    : missingReference
      ? isCover
        ? "待音频"
        : isReferenceVideo
          ? "待素材"
          : "待参考"
      : status === "running"
        ? "生成中"
        : status === "queued"
          ? "排队中"
          : status === "succeeded"
            ? "完成"
            : status === "failed"
              ? "失败"
              : "就绪";
  const statusColor =
    status === "failed"
      ? "is-error"
      : status === "running" || status === "queued"
        ? "is-running"
        : status === "succeeded"
          ? "is-done"
          : "";
  const modeText = isCover
    ? "参考翻唱"
    : isMusic
      ? "音乐"
      : isReferenceVideo
      ? "全能参考"
      : mode === "i2v"
        ? "首帧视频"
        : mode === "t2v"
          ? "文生视频"
          : mode === "i2i"
            ? "图生图"
            : "文生图";

  return (
    <div
      className={`node-shell progress-${progressSkin} ${
        status === "running" || status === "queued" ? "is-busy" : ""
      }`}
    >
      <div className="node-titlebar">
        <span className="node-type-icon">
          {isMusic ? <Music2 size={14} /> : isVideo ? <Video size={14} /> : <ImageIcon size={14} />}
        </span>
        <NodeTitle value={data.title} onChange={(title) => update({ title })} />
        <span className={`node-status ${statusColor}`}>{statusLabel}</span>
        <NodeActions
          getVideoElement={() => previewVideo.current}
          nodeId={id}
          data={data as unknown as Record<string, unknown>}
          hidden={nodeHidden}
        />
      </div>

      {status === "failed" && data.error && (
        <div className="node-fail-strip" title={String(data.error)}>
          <AlertCircle size={12} />
          <span>{String(data.error)}</span>
          <button
            type="button"
            className="nodrag node-fail-retry"
            onClick={() => void run()}
          >
            重试
          </button>
        </div>
      )}

      <div className={`node-card ${data.locked ? "is-locked" : ""}`}>
        <Handle type="target" position={Position.Left} className="daguahub-handle" />
        <Handle type="source" position={Position.Right} className="daguahub-handle" />
        <NodePlus nodeId={id} side="left" />
        <NodePlus nodeId={id} side="right" />

        {active ? (
          <div className="node-media">
            {activeBroken && active.kind !== "audio" ? (
              // 音频不换占位：<audio> 自带控件会显示「无法播放」，盖住它反而更糟。
              <div className="node-broken" title={active.url}>
                <ImageOff size={24} />
                <span>{active.kind === "video" ? "视频加载失败" : "图片加载失败"}</span>
              </div>
            ) : active.kind === "video" ? (
              <video
                ref={previewVideo}
                src={active.url}
                controls
                loop={!videoBusy}
                playsInline
                preload="metadata"
                onError={() => markBroken(active.url)}
                className="nodrag h-full w-full bg-black object-contain"
              />
            ) : active.kind === "audio" ? (
              <div className="node-audio-preview">
                <AudioLines size={32} className="text-emerald-300/80" />
                <audio
                  src={active.url}
                  controls
                  preload="none"
                  onError={() => markBroken(active.url)}
                  className="nodrag w-[88%]"
                />
              </div>
            ) : (
              <button
                type="button"
                className="block h-full w-full cursor-grab active:cursor-grabbing"
                title="双击放大预览"
                onDoubleClick={() => openLightbox(outputs, activeIndex)}
              >
                <img
                  src={active.url}
                  alt={data.prompt}
                  loading="lazy"
                  decoding="async"
                  draggable={false}
                  onDragStart={(event) => event.preventDefault()}
                  onError={() => markBroken(active.url)}
                  className="h-full w-full object-contain"
                />
              </button>
            )}
          </div>
        ) : (
          <div className="node-empty">
            <div className="node-empty-icon">
              {isMusic ? (
                <Music2 size={44} />
              ) : isVideo ? (
                <Video size={44} />
              ) : (
                <ImageIcon size={44} />
              )}
            </div>
            <div className="node-try">
              <div className="node-try-label">{isMusic ? "音乐:" : "尝试:"}</div>
              {isMusic ? (
                <span className="node-try-hint">填写风格与歌词，或在下方选择模型</span>
              ) : null}
              {suggestions.map((item) => (
                <button
                  key={item.mode}
                  type="button"
                  className="nodrag node-try-item"
                  onClick={() => switchMode(item.mode)}
                >
                  {item.mode === "ref2v" ? <Layers size={14} /> : <Play size={14} />}
                  {item.label}
                </button>
              ))}
            </div>
          </div>
        )}

        {(status === "running" || status === "queued") && (
          <div className="node-running-mask">
            <div className="node-running-pill">
              <Loader2 size={14} className="animate-spin" aria-hidden="true" />
              {status === "queued" ? "排队中…" : `${modeText}生成中…`}
            </div>
            {/* 计时每秒变一次，读屏用户聚焦节点时会被这串数字打断，视觉保留但朗读忽略。 */}
            <div className="node-running-time" aria-hidden="true">{seconds(elapsed)}</div>
            <button type="button" className="node-stop-button nodrag" disabled={canceling || !data.jobId}
              onClick={() => void stop()}>
              {canceling ? "正在确认停止…" : "停止此任务"}
            </button>
          </div>
        )}

        {status !== "running" && status !== "queued" && (
          <div className="node-hover-actions">
            {active && active.kind !== "audio" && (
              <>
                <button
                  type="button"
                  className="nodrag node-icon-btn"
                  title="放大预览"
                  onClick={() => openLightbox(outputs, activeIndex)}
                >
                  <Maximize2 size={14} />
                </button>
                <a href={active.url} download className="nodrag node-icon-btn" title="下载">
                  <Download size={14} />
                </a>
              </>
            )}
            <button
              type="button"
              className="nodrag node-icon-btn"
              title="创建副本"
              onClick={() => ctx.duplicateNode(id)}
            >
              <Copy size={14} />
            </button>
            <button
              type="button"
              className="nodrag node-icon-btn node-icon-danger"
              title="删除节点"
              onClick={() => ctx.deleteNode(id)}
            >
              <Trash2 size={14} />
            </button>
          </div>
        )}

        {outputs.length > 1 && (
          <div className="node-results" ref={resultsRef}>
            {outputs.map((output, index) => (
              <button
                key={`${output.url}-${index}`}
                type="button"
                className={`nodrag node-result ${index === activeIndex ? "is-active" : ""}`}
                onClick={() => update({ activeOutput: index })}
              >
                {broken.has(output.url) ? (
                  // 缩略图一格才几十像素，破图标会被压成一团黑，换成统一占位
                  // 还能一眼数出哪个输出坏了。
                  <span className="node-result-broken">
                    <ImageOff size={14} />
                  </span>
                ) : output.kind === "video" ? (
                  <video
                    src={output.url}
                    muted
                    preload="metadata"
                    onError={() => markBroken(output.url)}
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <img
                    src={output.url}
                    alt=""
                    loading="lazy"
                    decoding="async"
                    onError={() => markBroken(output.url)}
                    className="h-full w-full object-cover"
                  />
                )}
              </button>
            ))}
          </div>
        )}

        {data.error && status !== "failed" && (
          <div className="node-error nodrag" role="status" aria-live="polite" title={String(data.error)}>
            <AlertCircle size={12} /> {String(data.error)}
          </div>
        )}

        <div className="node-footer">
          <span>{model?.name ?? "本地模型"}</span>
          {olderHistory.length > 0 && (
            <button
              type="button"
              className="nodrag node-history-link"
              title="查看历史结果"
              onClick={() => openLightbox(history, 0)}
            >
              <History size={10} /> 历史 {history.length}
            </button>
          )}
          <span>
            {isMusic
              ? `${data.maxDuration ?? 120}s · ${data.steps}步`
              : isVideo && status === "succeeded" && active?.duration && active.fps && active.frameCount
                ? `${active.width ?? data.width}×${active.height ?? data.height} · 实测 ${Number(active.duration.toFixed(3))}s · ${active.fps}fps`
                : `${data.width}×${data.height}${isVideo ? ` · 目标 ${data.duration ?? 5}s` : ""}`}
          </span>
          {referenceCount > 0 && (
            <span className="node-ref-count">
              {refImageCount > 0 && (
                <span>
                  <ImageIcon size={10} /> {refImageCount}
                </span>
              )}
              {refVideoCount > 0 && (
                <span>
                  <Video size={10} /> {refVideoCount}
                </span>
              )}
              {refAudioCount > 0 && (
                <span>
                  <AudioLines size={10} /> {refAudioCount}
                </span>
              )}
            </span>
          )}
        </div>
      </div>
      {ctx.composerNodeId === id && <NodeComposer embedded />}
    </div>
  );
}
