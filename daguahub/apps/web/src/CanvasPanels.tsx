import { WorkspacePage } from "./WorkspacePage";
import { useContext, useEffect, useMemo, useRef, useState } from "react";
import { CanvasContext } from "./CanvasContext";
import {
  fetchHardware,
  openAssetLibrary,
  type HardwareInfo,
  type HardwareRecommendation,
} from "./api";
import {
  Copy,
  FolderOpen,
  HeartPulse,
  Image as ImageIcon,
  Info,
  LayoutGrid,
  Maximize2,
  Play,
  Search,
  Sparkles,
  Trash2,
  Upload,
  Video,
  X,
} from "lucide-react";
import { CANVAS_TEMPLATES, type CanvasTemplate } from "./templates";
import type { CanvasNode, GenerationOutput } from "./types";
import { AssetManager } from "./AssetManager";

type PanelProps = {
  onClose: () => void;
};

const PROMPTS = [
  {
    title: "电影感静物",
    text: "A cinematic still of a small ceramic object on a dark walnut table, single soft window light, shallow depth of field, muted colors, no text.",
  },
  {
    title: "干净产品图",
    text: "A clean product photograph on a seamless warm gray background, centered composition, soft studio light, subtle shadow, high detail, no text.",
  },
  {
    title: "角色设定",
    text: "Character design sheet, front and three-quarter view, neutral pose, consistent face and outfit, plain background, soft even lighting, no text.",
  },
  {
    title: "局部修改",
    text: "Change only the specified area. Keep the original composition, lighting, perspective, materials and all unedited content unchanged.",
  },
  {
    title: "镜头运动",
    text: "A slow cinematic push-in, subtle handheld breathing, natural motion blur, consistent subject identity, ambient sound design.",
  },
];

export function PromptPanel({
  onClose,
  onInsert,
}: PanelProps & { onInsert: (text: string) => void }) {
  return (
    <PanelFrame title="提示词" subtitle="写进当前选中的文本或生成节点" onClose={onClose}>
      <div className="workspace-card-grid">
        {PROMPTS.map((item) => (
          <div key={item.title} className="rounded-xl border border-white/8 bg-white/[0.025] p-3">
            <div className="flex items-center justify-between gap-2">
              <div className="text-[0.75rem] font-medium text-zinc-200">{item.title}</div>
              <button
                type="button"
                className="flex items-center gap-1 rounded-md border border-white/10 px-2 py-1 text-[0.75rem] text-zinc-400 hover:border-white/20 hover:text-zinc-100"
                onClick={() => onInsert(item.text)}
              >
                <Copy size={12} />
                插入
              </button>
            </div>
            <p className="mt-2 line-clamp-4 text-[0.75rem] leading-5 text-zinc-500">{item.text}</p>
          </div>
        ))}
      </div>
    </PanelFrame>
  );
}

function nodeOutputs(node: CanvasNode): GenerationOutput[] {
  const data = node.data as Record<string, unknown>;
  if (Array.isArray(data.outputs) && data.outputs.length) {
    return data.outputs as GenerationOutput[];
  }
  if (typeof data.videoUrl === "string") {
    return [{ url: data.videoUrl, kind: "video" }];
  }
  if (typeof data.imageUrl === "string") {
    return [{ url: data.imageUrl, kind: "image" }];
  }
  if (typeof data.url === "string") {
    const kind = data.kind === "video" ? "video" : data.kind === "audio" ? "audio" : "image";
    return [{ url: data.url, kind }];
  }
  return [];
}

export function AssetPanel({
  nodes,
  onClose,
  onFocus,
}: PanelProps & {
  nodes: CanvasNode[];
  onFocus: (id: string) => void;
  onPreview?: (outputs: GenerationOutput[], index: number) => void;
}) {
  return (
    <section className="asset-workspace" aria-labelledby="asset-workspace-title">
      <header className="asset-workspace-header">
        <div><h1 id="asset-workspace-title"><FolderOpen size={20} />资产库</h1><p>浏览生成结果与上传素材，预览、筛选并定位到画布</p></div>
        <button type="button" className="asset-workspace-back" onClick={onClose}>返回画布 <X size={16} /></button>
      </header>
      <AssetManager nodes={nodes} onLocate={onFocus} />
    </section>
  );
}

export function ConfigPanel({
  onClose,
  onFit,
  onTidy,
  onCleanup,
  onExport,
  onImport,
  memoryText,
  comfyOnline,
  nodeCount,
  edgeCount,
  saveState,
  savedAt,
}: PanelProps & {
  onFit: () => void;
  onTidy: () => void;
  onCleanup: () => void;
  onExport: () => void;
  onImport: () => void;
  memoryText: string;
  comfyOnline: boolean;
  nodeCount: number;
  edgeCount: number;
  saveState: "idle" | "saving" | "saved" | "error";
  savedAt: number | null;
}) {
  return (
    <PanelFrame title="画布配置" subtitle="当前画布与本地运行状态" onClose={onClose}>
      <div className="space-y-2">
        <div className="rounded-xl border border-white/8 bg-white/[0.025] p-3 text-[0.6875rem]">
          <StatusRow label="ComfyUI" value={comfyOnline ? "在线" : "离线"} good={comfyOnline} />
          <StatusRow label="VRAM" value={memoryText} />
          <StatusRow label="节点" value={`${nodeCount} 个`} />
          <StatusRow label="连线" value={`${edgeCount} 条`} />
          <StatusRow
            label="保存"
            value={
              saveState === "saving"
                ? "保存中…"
                : saveState === "error"
                  ? "保存失败"
                  : savedAt
                    ? new Date(savedAt).toLocaleTimeString()
                    : "已保存"
            }
            good={saveState !== "error"}
          />
        </div>

        <div className="grid grid-cols-2 gap-2">
          <button type="button" className="panel-action justify-center" onClick={onFit}>
            <HeartPulse size={14} /> 适应
          </button>
          <button type="button" className="panel-action justify-center" onClick={onTidy}>
            <LayoutGrid size={14} /> 整理
          </button>
          <button type="button" className="panel-action justify-center" onClick={onExport}>
            <Upload size={14} /> 导出
          </button>
          <button type="button" className="panel-action justify-center" onClick={onImport}>
            <FolderOpen size={14} /> 导入
          </button>
        </div>
        <button type="button" className="panel-action" onClick={onCleanup}>
          <Trash2 size={14} /> 卸载模型 / 释放显存
        </button>

        <div className="rounded-xl border border-white/8 bg-white/[0.025] p-3">
          <div className="flex items-center gap-1.5 text-[0.6875rem] font-medium text-zinc-300">
            <Info size={12} /> 快捷键
          </div>
          <div className="mt-2 grid grid-cols-2 gap-y-1 text-[0.75rem] text-zinc-500">
            <span>框选多选</span><span>左键拖拽</span>
            <span>平移画布</span><span>按住中键</span>
            <span>成组</span><span>G</span>
            <span>解组</span><span>Shift + G</span>
            <span>整理布局</span><span>T</span>
            <span>适应画布</span><span>F</span>
            <span>撤销</span><span>Ctrl + Z</span>
            <span>重做</span><span>Ctrl + Shift + Z</span>
            <span>复制 / 粘贴</span><span>Ctrl + C / V</span>
            <span>再制</span><span>Ctrl + D</span>
            <span>全选 / 删除</span><span>Ctrl + A / Del</span>
          </div>
        </div>

        <div className="rounded-xl border border-white/8 bg-white/[0.025] p-3 text-[0.75rem] leading-5 text-zinc-500">
          <div className="mb-1 flex items-center gap-1.5 text-[0.6875rem] text-zinc-300">
            <ImageIcon size={12} /> 连线规则
          </div>
          文本连到生成节点会作为提示词；图片连到生成节点会作为参考图。边上的颜色区分提示词和参考。
        </div>

        <div className="rounded-xl border border-white/8 bg-white/[0.025] p-3 text-[0.75rem] leading-5 text-zinc-500">
          <div className="mb-1 flex items-center gap-1.5 text-[0.6875rem] text-zinc-300">
            <Sparkles size={12} /> 本地优先
          </div>
          画布数据保存在本机 SQLite；生成结果通过 ComfyUI 预览接口直接读取。把整个页面关掉后，重新打开会恢复。
        </div>
      </div>
    </PanelFrame>
  );
}

export function HardwarePanel({
  onClose,
  onApply,
}: PanelProps & {
  onApply: (recommendation: HardwareRecommendation, kind: "video" | "image") => void;
}) {
  const [info, setInfo] = useState<HardwareInfo | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    fetchHardware()
      .then((data) => {
        if (alive) setInfo(data);
      })
      .catch((reason) => {
        if (alive) setError(String(reason));
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, []);

  return (
    <PanelFrame title="机器检测" subtitle="按本机显存推荐模型和参数" onClose={onClose}>
      {loading ? (
        <div className="py-10 text-center text-[0.75rem] text-zinc-500">正在检测硬件…</div>
      ) : error ? (
        <div className="rounded-lg border border-rose-500/20 bg-rose-500/10 p-2 text-[0.75rem] text-rose-200">
          {error}
        </div>
      ) : info ? (
        <div className="space-y-3">
          <div className="rounded-xl border border-white/8 bg-white/[0.025] p-3">
            <div className="text-[0.75rem] text-zinc-500">显卡</div>
            <div className="mt-1 text-[0.75rem] text-zinc-200">
              {info.primaryGpu?.name ?? "未检测到 NVIDIA 显卡"}
            </div>
            {info.primaryGpu && (
              <div className="mt-1 text-[0.75rem] text-zinc-400">
                显存 {Math.round(info.primaryGpu.totalMiB / 1024)} GB · 空闲{" "}
                {Math.round(info.primaryGpu.freeMiB / 1024)} GB · 驱动 {info.primaryGpu.driver}
              </div>
            )}
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div className="rounded-xl border border-white/8 bg-white/[0.025] p-2.5">
              <div className="text-[0.6875rem] text-zinc-600">内存</div>
              <div className="mt-1 text-[0.6875rem] text-zinc-300">
                {Math.round(info.memory.totalGb)} GB
              </div>
              <div className="text-[0.6875rem] text-zinc-600">
                空闲 {Math.round(info.memory.freeGb)} GB
              </div>
            </div>
            <div className="rounded-xl border border-white/8 bg-white/[0.025] p-2.5">
              <div className="text-[0.6875rem] text-zinc-600">磁盘</div>
              <div className="mt-1 text-[0.6875rem] text-zinc-300">
                空闲 {Math.round(info.disk.freeGb)} GB
              </div>
              <div className="text-[0.6875rem] text-zinc-600">共 {Math.round(info.disk.totalGb)} GB</div>
            </div>
          </div>

          <div className="rounded-xl border border-white/8 bg-white/[0.025] p-2.5">
            <div className="text-[0.6875rem] text-zinc-600">CPU</div>
            <div className="mt-1 text-[0.75rem] text-zinc-300">{info.cpu.model}</div>
            <div className="text-[0.6875rem] text-zinc-600">{info.cpu.cores} 线程</div>
          </div>

          <div className="rounded-xl border border-[#8fb2ff]/20 bg-[#8fb2ff]/[0.06] p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[0.6875rem] font-medium text-[#cfe0ff]">
                {info.recommendation.label}
              </span>
              <span className="text-[0.6875rem] text-[#9fb8e8]">
                上限 {info.recommendation.limits.maxWidth}×
                {info.recommendation.limits.maxHeight}
              </span>
            </div>
            <p className="mt-1 text-[0.75rem] leading-4 text-zinc-400">
              {info.recommendation.headline}
            </p>
            {info.recommendation.video && (
              <div className="mt-2 rounded-lg border border-white/8 bg-black/10 p-2">
                <div className="text-[0.6875rem] text-zinc-500">推荐视频</div>
                <div className="mt-0.5 text-[0.75rem] text-zinc-300">
                  {info.recommendation.video.workflowId} · {info.recommendation.video.width}×
                  {info.recommendation.video.height} · {info.recommendation.video.duration}s
                </div>
                <button
                  type="button"
                  className="mt-1.5 rounded-md border border-[#8fb2ff]/30 px-2 py-0.5 text-[0.6875rem] text-[#cfe0ff]"
                  onClick={() => onApply(info.recommendation, "video")}
                >
                  套用视频参数
                </button>
              </div>
            )}
            <div className="mt-2 rounded-lg border border-white/8 bg-black/10 p-2">
              <div className="text-[0.6875rem] text-zinc-500">推荐图片</div>
              <div className="mt-0.5 text-[0.75rem] text-zinc-300">
                {info.recommendation.image.workflowId} · {info.recommendation.image.width}×
                {info.recommendation.image.height} · {info.recommendation.image.steps} 步
              </div>
              <button
                type="button"
                className="mt-1.5 rounded-md border border-[#8fb2ff]/30 px-2 py-0.5 text-[0.6875rem] text-[#cfe0ff]"
                onClick={() => onApply(info.recommendation, "image")}
              >
                套用图片参数
              </button>
            </div>
            {info.recommendation.notes.map((note) => (
              <div key={note} className="mt-1.5 text-[0.6875rem] leading-4 text-amber-300/70">
                {note}
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </PanelFrame>
  );
}

export { ResourcePanel } from "./ResourceCenter";


const IMPORTED_TEMPLATES_KEY = "daguahub:imported-templates";

function loadImportedTemplates(): CanvasTemplate[] {
  try {
    const raw = localStorage.getItem(IMPORTED_TEMPLATES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as CanvasTemplate[]) : [];
  } catch {
    return [];
  }
}

export function TemplatePanel({
  onClose,
  onApply,
}: PanelProps & { onApply: (template: CanvasTemplate) => void }) {
  const ctx = useContext(CanvasContext);
  const [category, setCategory] = useState("全部");
  const [imported, setImported] = useState<CanvasTemplate[]>(loadImportedTemplates);
  const [importError, setImportError] = useState("");
  const importRef = useRef<HTMLInputElement>(null);
  const allTemplates = [...CANVAS_TEMPLATES, ...imported];
  const categories = ["全部", ...new Set(allTemplates.map((item) => item.category))];
  const visible = allTemplates.filter(
    (item) => category === "全部" || item.category === category,
  );
  const workflowReady = (template: CanvasTemplate) => {
    if (!template.workflowId || !ctx?.workflows.length) return true;
    return ctx.workflows.some(
      (workflow) => workflow.id === template.workflowId,
    );
  };

  const importTemplates = async (file: File | undefined) => {
    if (!file) return;
    setImportError("");
    try {
      const parsed = JSON.parse(await file.text());
      const list = (Array.isArray(parsed) ? parsed : [parsed]) as CanvasTemplate[];
      const next = list.filter(
        (item) =>
          item &&
          typeof item.id === "string" &&
          typeof item.title === "string" &&
          typeof item.prompt === "string",
      );
      if (!next.length) {
        setImportError("没有识别到有效模板");
        return;
      }
      setImported((current) => {
        const merged = [...current.filter((item) => !next.some((newItem) => newItem.id === item.id)), ...next];
        try {
          localStorage.setItem(IMPORTED_TEMPLATES_KEY, JSON.stringify(merged));
        } catch {
          // ignore storage failures
        }
        return merged;
      });
      setImportError(`已导入 ${next.length} 个模板`);
    } catch (error) {
      setImportError(`导入失败：${String(error)}`);
    } finally {
      if (importRef.current) importRef.current.value = "";
    }
  };

  return (
    <PanelFrame title="模板库" subtitle="套用预设提示词、模型和参数" onClose={onClose}>
      <input
        ref={importRef}
        type="file"
        accept="application/json,.json"
        className="hidden"
        onChange={(event) => void importTemplates(event.target.files?.[0])}
      />
      <div className="mb-3 flex items-center justify-between gap-2">
        <button
          type="button"
          className="rounded-lg border border-white/10 px-2.5 py-1 text-[0.75rem] text-zinc-300 hover:border-[#8fb2ff]/50 hover:text-white"
          onClick={() => importRef.current?.click()}
        >
          导入模板 JSON
        </button>
        <span className="text-[0.6875rem] text-zinc-600">{allTemplates.length} 个模板</span>
      </div>
      {importError && (
        <div className="mb-2 rounded-lg border border-white/8 bg-white/[0.03] px-2 py-1.5 text-[0.6875rem] text-zinc-400">
          {importError}
        </div>
      )}
      <div className="mb-3 flex flex-wrap gap-1.5">
        {categories.map((item) => (
          <button
            key={item}
            type="button"
            className={`rounded-full border px-2.5 py-1 text-[0.75rem] ${
              category === item
                ? "border-[#8fb2ff]/50 bg-[#8fb2ff]/10 text-[#cfe0ff]"
                : "border-white/8 text-zinc-500 hover:text-zinc-300"
            }`}
            onClick={() => setCategory(item)}
          >
            {item}
          </button>
        ))}
      </div>
      <div className="workspace-card-grid">
        {visible.map((template) => (
          <div
            key={template.id}
            className="rounded-xl border border-white/8 bg-white/[0.025] p-3"
          >
            {template.preview && (
              <video
                className="template-preview"
                src={template.preview}
                muted
                loop
                autoPlay
                playsInline
              />
            )}
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-[0.75rem] font-medium text-zinc-200">
                  {template.kind === "generation-image" ? (
                    <ImageIcon size={12} className="text-cyan-300" />
                  ) : (
                    <Video size={12} className="text-violet-300" />
                  )}
                  {template.title}
                </div>
                <p className="mt-1 text-[0.75rem] leading-4 text-zinc-500">
                  {template.description}
                </p>
              </div>
              <div className="flex shrink-0 flex-col items-end gap-1">
                {template.badge && (
                  <span className="rounded-full border border-white/10 px-1.5 py-0.5 text-[0.625rem] text-zinc-400">
                    {template.badge}
                  </span>
                )}
                {!workflowReady(template) && (
                  <span className="rounded-full border border-rose-500/30 px-1.5 py-0.5 text-[0.625rem] text-rose-300">
                    缺工作流
                  </span>
                )}
              </div>
            </div>
            <p className="mt-2 line-clamp-3 text-[0.6875rem] leading-4 text-zinc-600">
              {template.prompt}
            </p>
            <div className="mt-2 flex items-center justify-between">
              <span className="text-[0.6875rem] text-zinc-600">
                {template.duration ? `${template.duration}s · ` : ""}
                {template.width}×{template.height}
              </span>
              <button
                type="button"
                className="flex items-center gap-1 rounded-lg border border-white/10 px-2 py-1 text-[0.75rem] text-zinc-300 hover:border-[#8fb2ff]/50 hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
                disabled={!workflowReady(template)}
                title={
                  workflowReady(template)
                    ? "套用模板"
                    : "缺少对应工作流，请先在资源中心补齐"
                }
                onClick={() => onApply(template)}
              >
                <Play size={10} />
                套用
              </button>
            </div>
          </div>
        ))}
      </div>
    </PanelFrame>
  );
}

function StatusRow({ label, value, good }: { label: string; value: string; good?: boolean }) {
  return (
    <div className="flex items-center justify-between border-b border-white/5 py-1.5 last:border-0">
      <span className="text-zinc-500">{label}</span>
      <span className={good === undefined ? "text-zinc-300" : good ? "text-emerald-300" : "text-rose-300"}>{value}</span>
    </div>
  );
}

function PanelFrame({
  title,
  subtitle,
  onClose,
  children,
}: {
  title: string;
  subtitle: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  return <WorkspacePage title={title} subtitle={subtitle} onClose={onClose}>{children}</WorkspacePage>;
}
