import * as TabsPrimitive from "@radix-ui/react-tabs";
import { useEffect, useMemo, useState } from "react";
import { Download, ExternalLink, RefreshCw } from "lucide-react";
import { WorkspacePage } from "./WorkspacePage";
import { CopyButton } from "./ui/CopyButton";
import { ErrorText } from "./ui/ErrorText";
import {
  cancelDownload,
  controlAudioDownload,
  fetchAudioDownloads,
  fetchDownloads,
  fetchModelHub,
  fetchResources,
  installResource,
  startAudioDownload,
  startDownload,
  type AudioDownloadJob,
  type AudioHubRow,
  type HubModel,
  type ModelHubResult,
  type ResourceDownloadJob,
  type ResourceGroup,
  type ResourceItem,
} from "./api";

const TABS = ["全部", "图片", "视频", "音频", "音乐", "文字", "工具"] as const;
type Tab = (typeof TABS)[number];

function gb(bytes: number) {
  if (!bytes) return "—";
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

/** 分类标签小徽章：图片 / 视频 / 音频 / 音乐 / 文字 / 工具。 */
function TagChips({ tags }: { tags: string[] }) {
  if (tags.length === 0) return null;
  return (
    <>
      {tags.map((tag) => (
        <span
          key={tag}
          className="rounded-full border border-[#8fb2ff]/30 px-1.5 text-[0.625rem] text-[#cfe0ff]"
        >
          {tag}
        </span>
      ))}
    </>
  );
}

function StatusBadge({ item }: { item: ResourceItem }) {
  const state = !item.installed ? "missing" : item.sizeMatches ? "ok" : "mismatch";
  const text = state === "ok" ? "已就位" : state === "missing" ? "缺件" : "大小不符";
  const tone =
    state === "ok"
      ? "border-emerald-500/30 text-emerald-300"
      : state === "missing"
        ? "border-rose-500/30 text-rose-300"
        : "border-amber-500/30 text-amber-300";
  return (
    <span className={`shrink-0 rounded-full border px-1.5 py-0.5 text-[0.625rem] ${tone}`}>
      {text}
    </span>
  );
}

function formatSpeed(bytesPerSecond: number) {
  if (!bytesPerSecond) return "—";
  if (bytesPerSecond > 1024 * 1024) return `${(bytesPerSecond / 1024 / 1024).toFixed(1)} MB/s`;
  return `${Math.max(1, Math.round(bytesPerSecond / 1024))} KB/s`;
}

/**
 * 缺件那一行给一个「下载」按钮：点一下服务端就去 HF 拉（失败自动走镜像），
 * 进度、速度、剩余时间都在这里刷；下载完文件已经在模型目录的正确层级里，不用再搬。
 */
function ResourceDownloader({
  item,
  onChanged,
}: {
  item: { id: string; installed: boolean };
  onChanged: () => void;
}) {
  const [job, setJob] = useState<ResourceDownloadJob | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let alive = true;
    const tick = () => {
      void fetchDownloads()
        .then((data) => {
          if (!alive) return;
          const next = data.jobs.find((entry) => entry.id === item.id) ?? null;
          setJob(next);
          if (next?.status === "done") onChanged();
        })
        .catch(() => undefined);
    };
    tick();
    const timer = window.setInterval(tick, 1500);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [item.id, onChanged]);

  const active = job?.status === "downloading" || job?.status === "queued";
  const percent = job && job.total > 0 ? Math.min(100, Math.round((job.received / job.total) * 100)) : null;
  const remain = job && job.speedBps > 0 && job.total > job.received
    ? Math.round((job.total - job.received) / job.speedBps)
    : null;

  const run = async () => {
    setBusy(true);
    setError("");
    try {
      const res = await startDownload(item.id);
      setJob(res.job);
    } catch (reason) {
      setError(String(reason));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-2 flex flex-col gap-1.5">
      <div className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          className="inline-flex min-h-6 items-center gap-1 rounded-md border border-[#8fb2ff]/40 bg-[#8fb2ff]/10 px-2 py-0.5 text-[0.6875rem] text-[#cfe0ff] disabled:opacity-50"
          disabled={busy || active}
          onClick={() => void run()}
        >
          <Download size={12} aria-hidden="true" />
          {active
            ? percent !== null && percent > 0
              ? `${percent}%`
              : job && job.received > 0
                ? `${(job.received / 1048576).toFixed(0)} MB`
                : "连接中…"
            : job?.status === "done"
              ? "已下载"
              : "下载并放好"}
        </button>
        {active && (
          <button
            type="button"
            className="inline-flex min-h-6 items-center gap-1 rounded-md border border-white/10 px-2 py-0.5 text-[0.6875rem] text-zinc-300"
            onClick={() => void cancelDownload(item.id).then(() => setJob(null)).catch(() => undefined)}
          >
            取消
          </button>
        )}
        {job && (job.status === "downloading" || job.status === "queued") && (
          <span className="text-[0.6875rem] text-zinc-500">
            {formatSpeed(job.speedBps)}
            {remain !== null ? ` · 约 ${remain}s` : ""}
            {job.route.includes("hf-mirror") ? " · 镜像" : ""}
          </span>
        )}
      </div>
      {active && (
        <div className="h-1 w-full overflow-hidden rounded-full bg-white/10">
          <div className="h-full rounded-full bg-[#8fb2ff] transition-[width] duration-300" style={{ width: `${percent ?? 3}%` }} />
        </div>
      )}
      {(error || job?.status === "error") && (
        <div role="status" className="text-[0.6875rem] leading-4 text-rose-300">
          {error || job?.error}
        </div>
      )}
    </div>
  );
}

/**
 * 音频模型下载器：下载由 Aixora 自己的下载器执行（断点续传 + 官方/镜像自动切换），
 * 这里只发指令与轮询进度。暂停 / 继续 / 取消都是它的原生能力。
 */
function AudioDownloader({ model, onChanged }: { model: string; onChanged: () => void }) {
  const [job, setJob] = useState<AudioDownloadJob | null>(null);
  const [online, setOnline] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let alive = true;
    const tick = () => {
      void fetchAudioDownloads()
        .then((data) => {
          if (!alive) return;
          setOnline(data.online);
          const next = data.downloads.find((entry) => entry.id === model) ?? null;
          setJob(next);
          if (next?.status === "done") onChanged();
        })
        .catch(() => undefined);
    };
    tick();
    const timer = window.setInterval(tick, 1500);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [model, onChanged]);

  const active =
    job?.status === "downloading" ||
    job?.status === "queued" ||
    job?.status === "running" ||
    job?.status === "verifying" ||
    job?.status === "installing" ||
    job?.status === "pausing";
  const paused = job?.status === "paused";
  const percent = job && job.total > 0 ? Math.min(100, Math.round((job.received / job.total) * 100)) : null;

  const run = async () => {
    setBusy(true);
    setError("");
    try {
      await startAudioDownload(model);
    } catch (reason) {
      setError(String(reason));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-2 flex flex-col gap-1.5">
      <div className="flex flex-wrap items-center gap-1.5">
        {!active && !paused && (
          <button
            type="button"
            className="inline-flex min-h-6 items-center gap-1 rounded-md border border-[#8fb2ff]/40 bg-[#8fb2ff]/10 px-2 py-0.5 text-[0.6875rem] text-[#cfe0ff] disabled:opacity-50"
            disabled={busy || !online}
            onClick={() => void run()}
          >
            <Download size={12} aria-hidden="true" />
            {busy ? "启动中…" : online ? "下载并放好" : "后端离线"}
          </button>
        )}
        {active && (
          <>
            <button
              type="button"
              className="inline-flex min-h-6 items-center rounded-md border border-white/10 px-2 py-0.5 text-[0.6875rem] text-zinc-300"
              onClick={() => void controlAudioDownload(model, "pause").catch(() => undefined)}
            >
              暂停
            </button>
            <button
              type="button"
              className="inline-flex min-h-6 items-center rounded-md border border-white/10 px-2 py-0.5 text-[0.6875rem] text-zinc-300"
              onClick={() => void controlAudioDownload(model, "cancel").catch(() => undefined)}
            >
              取消
            </button>
          </>
        )}
        {paused && (
          <>
            <button
              type="button"
              className="inline-flex min-h-6 items-center rounded-md border border-[#8fb2ff]/40 px-2 py-0.5 text-[0.6875rem] text-[#cfe0ff]"
              onClick={() => void controlAudioDownload(model, "resume").catch(() => undefined)}
            >
              继续
            </button>
            <button
              type="button"
              className="inline-flex min-h-6 items-center rounded-md border border-white/10 px-2 py-0.5 text-[0.6875rem] text-zinc-300"
              onClick={() => void controlAudioDownload(model, "cancel").catch(() => undefined)}
            >
              取消
            </button>
          </>
        )}
        {job && active && (
          <span className="text-[0.6875rem] text-zinc-500">
            {percent !== null && percent > 0 ? `${percent}%` : job.message || "准备中…"}
            {job.route.includes("hf-mirror") ? " · 镜像" : ""}
          </span>
        )}
      </div>
      {active && (
        <div className="h-1 w-full overflow-hidden rounded-full bg-white/10">
          <div className="h-full rounded-full bg-[#8fb2ff] transition-[width] duration-300" style={{ width: `${percent ?? 3}%` }} />
        </div>
      )}
      {job?.status === "done" && (
        <span className="text-[0.6875rem] text-emerald-300">已下载并就位</span>
      )}
      {(error || job?.status === "error") && (
        <div role="status" className="text-[0.6875rem] leading-4 text-rose-300">
          {error || job?.message}
        </div>
      )}
    </div>
  );
}

function ResourceRow({
  item,
  groupName,
  onInstalled,
}: {
  item: ResourceItem;
  groupName: string;
  onInstalled: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const install = async () => {
    setBusy(true);
    setError("");
    try {
      await installResource(item.id);
      window.setTimeout(onInstalled, 1200);
    } catch (reason) {
      setError(String(reason));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded-xl border border-white/8 bg-white/[0.025] p-2.5">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <span className="truncate text-[0.75rem] text-zinc-200" title={item.name}>
              {item.name}
            </span>
            <span className="rounded-full border border-white/10 px-1.5 text-[0.625rem] text-zinc-500">{groupName}</span>
            <TagChips tags={item.tags ?? []} />
          </div>
          <div className="mt-0.5 truncate text-[0.6875rem] text-zinc-500" title={item.license}>
            {item.kind} · {item.source} · {item.license}
          </div>
        </div>
        <StatusBadge item={item} />
      </div>

      <div className="mt-1.5 flex items-start gap-1.5">
        <code
          className="min-w-0 flex-1 break-all rounded bg-black/30 px-1.5 py-1 text-[0.6875rem] leading-4 text-zinc-400"
          title={item.fullPath}
        >
          {item.relativePath}
        </code>
        <CopyButton text={item.relativePath} label={`复制 ${item.name} 的相对路径`}>
          复制
        </CopyButton>
      </div>

      <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[0.6875rem] text-zinc-500">
        <span>
          {item.installed ? `已下载 ${gb(item.size)}` : `需要 ${gb(item.expectedSize)}`}
        </span>
        {item.installed && !item.sizeMatches && (
          <span className="text-amber-300">
            清单期望 {gb(item.expectedSize)}，与实际不符，建议重新下载
          </span>
        )}
        {item.note && <span className="text-zinc-600">{item.note}</span>}
      </div>

      {!item.installed && item.requiredFor.length > 0 && (
        <div className="mt-1 text-[0.6875rem] leading-4 text-amber-300/70">
          影响功能：{item.requiredFor.join(" / ")}
        </div>
      )}

      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        {item.downloads.map((download) => (
          <a
            key={`${item.id}-${download.label}`}
            href={download.url}
            target="_blank"
            rel="noreferrer noopener"
            className="inline-flex min-h-6 items-center gap-1 rounded-md border border-white/10 px-2 py-0.5 text-[0.6875rem] text-zinc-300 hover:border-[#8fb2ff]/50 hover:text-[#cfe0ff]"
            title={download.url}
          >
            <ExternalLink size={12} aria-hidden="true" />
            {download.label}
            {download.note && <span className="text-zinc-600"> · {download.note}</span>}
          </a>
        ))}
        {!item.installed && <ResourceDownloader item={item} onChanged={onInstalled} />}
        {item.installable && !item.installed && (
          <button
            type="button"
            className="inline-flex min-h-6 items-center gap-1 rounded-md border border-[#8fb2ff]/30 px-2 py-0.5 text-[0.6875rem] text-[#cfe0ff] disabled:opacity-50"
            disabled={busy || item.installStatus === "downloading"}
            onClick={() => void install()}
          >
            <Download size={12} aria-hidden="true" />
            {busy || item.installStatus === "downloading" ? "下载中…" : "应用内下载"}
          </button>
        )}
      </div>

      {(error || (item.installStatus === "error" && item.installError)) && (
        <div role="status" className="mt-1 text-[0.6875rem] leading-4 text-rose-300">
          {error || item.installError}
        </div>
      )}
    </div>
  );
}

/** 精选模型卡（ComfyUI / 文本后端）：标签 + 介绍 + 就位状态 + 一键下载。 */
function HubCard({ model, onInstalled }: { model: HubModel; onInstalled: () => void }) {
  return (
    <div className="rounded-lg border border-white/8 bg-white/[0.02] px-3 py-2">
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
        <span className="text-[0.8125rem] text-zinc-100">{model.name}</span>
        <span className="text-[0.6875rem] text-zinc-500">{model.vendor}</span>
        <TagChips tags={model.tags} />
        {model.installed && (
          <span className="rounded-full border border-emerald-500/30 px-1.5 text-[0.625rem] text-emerald-300">已装</span>
        )}
        {model.recommended && !model.installed && (
          <span className="rounded-full border border-[#8fb2ff]/40 px-1.5 text-[0.625rem] text-[#cfe0ff]">适配本机</span>
        )}
        {model.runtime === "llm" && (
          <span className="rounded-full border border-white/10 px-1.5 text-[0.625rem] text-zinc-400">文本后端</span>
        )}
      </div>
      <div className="mt-0.5 text-[0.6875rem] dg-hub-muted">
        {model.sizeGiB.toFixed(2)} GB · 建议 {model.minVramGiB} GB 显存 · {model.license}
      </div>
      <div className="mt-1 text-[0.6875rem] leading-4">{model.note}</div>
      <div className="mt-1 text-[0.6875rem] leading-4 dg-hub-muted">{model.reason}</div>
      <code className="mt-1 block truncate text-[0.625rem] dg-hub-muted" title={model.relativePath}>
        {model.relativePath}
      </code>
      {model.installableNow && !model.installed && (
        <ResourceDownloader item={{ id: model.id, installed: model.installed }} onChanged={onInstalled} />
      )}
    </div>
  );
}

/** 音频模型卡（Aixora）：中文「能干什么 / 适合做什么」+ 就位状态 + 它自带的下载器。 */
function AudioCard({
  row,
  aixoraOnline,
  onInstalled,
}: {
  row: AudioHubRow;
  aixoraOnline: boolean;
  onInstalled: () => void;
}) {
  return (
    <div className="rounded-lg border border-white/8 bg-white/[0.02] px-3 py-2">
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
        <span className="text-[0.8125rem] text-zinc-100">{row.name}</span>
        <span className="text-[0.6875rem] text-zinc-500">{row.id}</span>
        <TagChips tags={row.tags} />
        {row.installed ? (
          <span className="rounded-full border border-emerald-500/30 px-1.5 text-[0.625rem] text-emerald-300">已装</span>
        ) : row.known ? (
          row.incomplete && (
            <span className="rounded-full border border-amber-500/30 px-1.5 text-[0.625rem] text-amber-300">装了一半</span>
          )
        ) : (
          <span className="rounded-full border border-white/10 px-1.5 text-[0.625rem] text-zinc-500">未核对</span>
        )}
      </div>
      <div className="mt-1 text-[0.6875rem] leading-4">{row.intro}</div>
      <div className="mt-0.5 text-[0.6875rem] leading-4 dg-hub-muted">适合：{row.usage}</div>
      <div className="mt-1 flex flex-wrap gap-1">
        {row.tasks.slice(0, 5).map((task) => (
          <span key={task} className="rounded-full border border-white/10 px-1.5 py-0.5 text-[0.625rem] text-zinc-400">
            {task}
          </span>
        ))}
        {row.languages.includes("zh") && (
          <span className="rounded-full border border-white/10 px-1.5 py-0.5 text-[0.625rem] text-zinc-400">中文</span>
        )}
      </div>
      <div className="mt-1 text-[0.6875rem] dg-hub-muted">
        {row.sizeBytes ? `${gb(row.sizeBytes)} · ` : ""}
        {row.minVramGb ? `建议 ${row.minVramGb} GB 显存 · ` : ""}
        Aixora 音频工作台
      </div>
      {!row.installed &&
        (aixoraOnline ? (
          <AudioDownloader model={row.id} onChanged={onInstalled} />
        ) : (
          <div className="mt-1 text-[0.6875rem] dg-hub-muted">
            启动音频后端后可一键下载（角色音色页右上角，或设置里开自动启动）。
          </div>
        ))}
    </div>
  );
}

type Entry =
  | { kind: "workflow"; item: ResourceItem; groupOrder: number }
  | { kind: "hub"; model: HubModel }
  | { kind: "audio"; row: AudioHubRow };

function entryTags(entry: Entry): string[] {
  if (entry.kind === "workflow") return entry.item.tags ?? [];
  if (entry.kind === "hub") return entry.model.tags;
  return entry.row.tags;
}

export function ResourcePanel({ onClose, initialTab }: { onClose: () => void; initialTab?: string }) {
  const [items, setItems] = useState<ResourceItem[]>([]);
  const [groups, setGroups] = useState<ResourceGroup[]>([]);
  const [modelsRoot, setModelsRoot] = useState("");
  const [missing, setMissing] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [onlyMissing, setOnlyMissing] = useState(false);
  const [hub, setHub] = useState<ModelHubResult | null>(null);
  // 深链初始 tab（如音频工作台跳过来装音乐模型：?panel=resources&tab=音乐）。
  const initial = TABS.includes(initialTab as Tab) ? (initialTab as Tab) : "全部";
  const [tab, setTab] = useState<Tab>(initial);

  const load = async () => {
    setLoading(true);
    setError("");
    try {
      const [data, hubData] = await Promise.all([fetchResources(), fetchModelHub().catch(() => null)]);
      if (hubData) setHub(hubData);
      setItems(data.items);
      setGroups(data.groups ?? []);
      setModelsRoot(data.modelsRoot);
      setMissing(data.missing);
    } catch (reason) {
      setError(String(reason));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const groupName = useMemo(() => {
    const byId = new Map(groups.map((group) => [group.id, group.name] as const));
    return (id: string) => byId.get(id) ?? id;
  }, [groups]);

  const entries = useMemo<Entry[]>(() => {
    const groupOrder = new Map(groups.map((group, index) => [group.id, index] as const));
    const workflow: Entry[] = items.map((item) => ({
      kind: "workflow",
      item,
      groupOrder: groupOrder.get(item.group) ?? 99,
    }));
    const hubList: Entry[] = (hub?.models ?? []).map((model) => ({ kind: "hub", model }));
    const audio: Entry[] = (hub?.audio ?? []).map((row) => ({ kind: "audio", row }));
    return [...workflow, ...hubList, ...audio];
  }, [items, groups, hub]);

  const tabCounts = useMemo(() => {
    const counts = new Map<Tab, number>();
    for (const entry of entries) {
      const tags = entryTags(entry);
      for (const entryTab of TABS) {
        if (entryTab === "全部" || tags.includes(entryTab)) {
          counts.set(entryTab, (counts.get(entryTab) ?? 0) + 1);
        }
      }
    }
    return counts;
  }, [entries]);

  const visible = useMemo(() => {
    const passTab = (entry: Entry) => tab === "全部" || entryTags(entry).includes(tab);
    const passMissing = (entry: Entry) => {
      if (!onlyMissing) return true;
      if (entry.kind === "workflow") return !entry.item.installed;
      if (entry.kind === "hub") return !entry.model.installed;
      return !entry.row.installed;
    };
    return entries.filter((entry) => passTab(entry) && passMissing(entry));
  }, [entries, tab, onlyMissing]);

  const workflowVisible = visible.filter((entry): entry is Extract<Entry, { kind: "workflow" }> => entry.kind === "workflow");
  const hubVisible = visible.filter((entry): entry is Extract<Entry, { kind: "hub" }> => entry.kind === "hub");
  const audioVisible = visible.filter((entry): entry is Extract<Entry, { kind: "audio" }> => entry.kind === "audio");
  const aixoraOnline = hub?.runtime.aixora.online ?? false;

  const audioInstalled = hub?.audio.filter((row) => row.installed).length ?? 0;
  const subtitle = loading
    ? "正在检查依赖…"
    : `${missing} / ${items.length} 个工作流文件缺失` +
      (hub?.audio && hub.audio.length > 0 ? ` · 音频模型 ${audioInstalled} / ${hub.audio.length}` : "");

  return (
    <WorkspacePage title="模型中心" subtitle={subtitle} onClose={onClose}>
      {hub && (
        <div className="mb-3 rounded-lg border border-[#8fb2ff]/25 bg-[#8fb2ff]/[0.06] px-3 py-2">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-[0.75rem]">
            <span className="font-medium">本机配置</span>
            <span>{hub.hardware.gpuName || "未检测到独显"}</span>
            <span className="dg-hub-muted">
              {hub.hardware.vramMiB ? `${(hub.hardware.vramMiB / 1024).toFixed(1)} GB` : "—"} 显存
            </span>
            <span className="dg-hub-muted">{hub.hardware.cpuName}</span>
            <span className="dg-hub-muted">
              {hub.hardware.ramMiB ? `${Math.round(hub.hardware.ramMiB / 1024)} GB` : "—"} 内存
            </span>
            <span className="text-[0.6875rem] text-[#cfe0ff]">{hub.tierLabel}</span>
          </div>
          <div className="mt-1 flex flex-wrap gap-x-4 text-[0.6875rem] dg-hub-muted">
            <span>
              {hub.runtime.comfyui.online
                ? "ComfyUI 在线：装完的文件会立刻出现在画布节点的模型下拉里。"
                : "ComfyUI 离线：可以先下载，等它上线后画布就能选到。"}
            </span>
            {hub.runtime.aixora.dir && (
              <span>
                {aixoraOnline
                  ? "音频工作台在线：音频模型可直接下载与加载。"
                  : "音频工作台离线：先在音频工作台（创作菜单）启动，音频模型就能一键下载。"}
              </span>
            )}
          </div>
        </div>
      )}

      <div className="mb-3 rounded-lg border border-white/8 bg-white/[0.025] px-2.5 py-2 text-[0.6875rem] leading-5 text-zinc-400">
        全部模型按 <strong className="text-zinc-200">图片 / 视频 / 音频 / 音乐 / 文字 / 工具</strong>{" "}
        分栏；工作流那 27 个文件没有网盘也能装（点开 HuggingFace / 魔塔链接按文件名下载，
        放到标注的相对路径），音频模型由音频工作台自己下载安装。仓库根目录的{" "}
        <code className="text-zinc-300">MODELS.md</code> 有完整清单与网盘分发说明。
      </div>

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <span className="min-w-0 flex-1 truncate text-[0.6875rem] text-zinc-600" title={modelsRoot}>
          模型根目录：{modelsRoot || "读取中…"}
        </span>
        <div role="group" aria-label="显示范围" className="flex items-center gap-1">
          <button
            type="button"
            aria-pressed={!onlyMissing}
            className={`min-h-6 rounded-md border px-2 py-0.5 text-[0.6875rem] ${
              onlyMissing ? "border-white/10 text-zinc-400" : "border-[#8fb2ff]/40 text-[#cfe0ff]"
            }`}
            onClick={() => setOnlyMissing(false)}
          >
            全部
          </button>
          <button
            type="button"
            aria-pressed={onlyMissing}
            className={`min-h-6 rounded-md border px-2 py-0.5 text-[0.6875rem] ${
              onlyMissing ? "border-[#8fb2ff]/40 text-[#cfe0ff]" : "border-white/10 dg-rs-filter-idle"
            }`}
            onClick={() => setOnlyMissing(true)}
          >
            只看缺件
          </button>
        </div>
        <button
          type="button"
          className="inline-flex min-h-6 items-center gap-1 rounded-lg border border-white/10 px-2 py-0.5 text-[0.6875rem] text-zinc-300 hover:border-[#8fb2ff]/50"
          onClick={() => void load()}
        >
          <RefreshCw size={12} aria-hidden="true" />
          重新检查
        </button>
      </div>

      <TabsPrimitive.Root value={tab} onValueChange={value => setTab(value as Tab)}>
        <TabsPrimitive.List aria-label="模型分类" className="mb-3 flex flex-wrap items-center gap-1.5">
          {TABS.map((entryTab) => {
            const count = tabCounts.get(entryTab) ?? 0;
            const activeTab = tab === entryTab;
            return (
              <TabsPrimitive.Trigger
                key={entryTab}
                value={entryTab}
                className={`min-h-6 rounded-md border px-2 py-0.5 text-[0.6875rem] ${
                  activeTab ? "border-[#8fb2ff]/40 text-[#cfe0ff]" : "border-white/10 text-zinc-400 hover:border-white/25"
                }`}
              >
                {entryTab}
                {count > 0 && <span className="ml-1 opacity-60">{count}</span>}
              </TabsPrimitive.Trigger>
            );
          })}
        </TabsPrimitive.List>
      </TabsPrimitive.Root>

      {loading ? (
        <div className="py-10 text-center text-[0.75rem] text-zinc-500">正在检查依赖…</div>
      ) : error ? (
        <ErrorText message={error} as="div" className="rounded-lg border border-rose-500/20 bg-rose-500/10 p-2 text-[0.75rem] text-rose-200" urgent />
      ) : visible.length === 0 ? (
        <div className="py-10 text-center text-[0.75rem] text-zinc-500">
          {onlyMissing ? "这一栏没有缺件" : "这一栏还没有模型"}
        </div>
      ) : (
        <div className="space-y-4">
          {workflowVisible.length > 0 && (
            <section aria-label="工作流依赖">
              <h3 className="mb-1.5 text-[0.75rem] text-zinc-300">
                工作流依赖（{workflowVisible.length}）
              </h3>
              <div className="grid gap-2 md:grid-cols-2">
                {workflowVisible.map((entry) => (
                  <ResourceRow
                    key={entry.item.id}
                    item={entry.item}
                    groupName={groupName(entry.item.group)}
                    onInstalled={() => void load()}
                  />
                ))}
              </div>
            </section>
          )}
          {hubVisible.length > 0 && (
            <section aria-label="精选模型">
              <h3 className="mb-1.5 text-[0.75rem] text-zinc-300">
                精选模型（{hubVisible.length}）
              </h3>
              <div className="grid gap-2 md:grid-cols-2">
                {hubVisible.map((entry) => (
                  <HubCard key={entry.model.id} model={entry.model} onInstalled={() => void load()} />
                ))}
              </div>
            </section>
          )}
          {audioVisible.length > 0 && (
            <section aria-label="音频模型">
              <h3 className="mb-1.5 text-[0.75rem] text-zinc-300">
                音频模型 · Aixora（{audioVisible.length}）
              </h3>
              <div className="grid gap-2 md:grid-cols-2">
                {audioVisible.map((entry) => (
                  <AudioCard
                    key={entry.row.id}
                    row={entry.row}
                    aixoraOnline={aixoraOnline}
                    onInstalled={() => void load()}
                  />
                ))}
              </div>
            </section>
          )}
        </div>
      )}
    </WorkspacePage>
  );
}
