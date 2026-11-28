import { Select } from "./ui/Select";
import {
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Modal } from "./ui/Modal";
import { announce } from "./ui/live";
import { CopyButton } from "./ui/CopyButton";
import { FileName } from "./ui/FileName";
import {
  AlertTriangle,
  Check,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  Download,
  FolderOpen,
  Image as ImageIcon,
  ImageOff,
  LayoutGrid,
  List,
  Loader2,
  MapPin,
  Music2,
  RefreshCw,
  RotateCcw,
  Search,
  Square,
  Trash2,
  Video,
  X,
} from "lucide-react";
import {
  deleteLibraryBatch,
  emptyTrash,
  fetchLibrary,
  fetchTrash,
  openAssetLibrary,
  restoreTrash,
  type LibraryItem,
  type TrashEntry,
} from "./api";
import type { CanvasNode } from "./types";
import { useConfirm } from "./ui/ConfirmDialog";

type KindFilter = "all" | "image" | "video" | "audio";
type SourceFilter = "all" | "generate" | "upload";
type UsageFilter = "all" | "used" | "unused";
type SortMode = "newest" | "oldest" | "largest" | "name";
const SORT_LABELS: Record<SortMode, string> = {
  newest: "最新优先",
  oldest: "最早优先",
  largest: "体积最大",
  name: "名称排序",
};

function formatBytes(size: number): string {
  if (!size) return "0 B";
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  if (size < 1024 * 1024 * 1024) return `${(size / 1024 / 1024).toFixed(1)} MB`;
  return `${(size / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

function formatTime(ms: number): string {
  if (!ms) return "";
  return new Date(ms).toLocaleString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function kindIcon(kind: LibraryItem["kind"]) {
  if (kind === "video") return <Video size={12} />;
  if (kind === "audio") return <Music2 size={12} />;
  return <ImageIcon size={12} />;
}

function nodeIdForAsset(item: LibraryItem, nodes?: CanvasNode[]): string | null {
  if (!nodes?.length) return null;
  const needle = item.name;
  for (const node of nodes) {
    if (!node.data) continue;
    try {
      if (JSON.stringify(node.data).includes(needle)) return node.id;
    } catch {
      // ignore nodes with circular data
    }
  }
  return null;
}

export function AssetManager({
  compact = false,
  nodes,
  onLocate,
}: {
  compact?: boolean;
  nodes?: CanvasNode[];
  onLocate?: (nodeId: string) => void;
}) {
  const confirmAction = useConfirm();
  const [items, setItems] = useState<LibraryItem[]>([]);
  const [trashCount, setTrashCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [openingFolder, setOpeningFolder] = useState(false);
  const [folderPath, setFolderPath] = useState("");

  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<KindFilter>("all");
  const [source, setSource] = useState<SourceFilter>("all");
  const [usage, setUsage] = useState<UsageFilter>("all");
  const [sort, setSort] = useState<SortMode>("newest");
  const [view, setView] = useState<"grid" | "list">("grid");
  const [limit, setLimit] = useState(compact ? 40 : 60);

  // 排序 / 筛选是一次用户动作，只播报一次结果条数。
  // 列表本身不能放 aria-live：重排会移动几十个节点，逐个播报会把读屏冲垮。
  const [filterSeq, setFilterSeq] = useState(0);
  const lastChangeRef = useRef<"sort" | "filter">("filter");
  const bumpFilter = (kindOfChange: "sort" | "filter") => {
    lastChangeRef.current = kindOfChange;
    setFilterSeq((n) => n + 1);
  };

  const [selected, setSelected] = useState<Set<string>>(new Set());
  const lastSelected = useRef<number | null>(null);

  // 预览图走 /api/preview 代理 ComfyUI；ComfyUI 离线时接口返回 500，
  // 浏览器会把 alt 文本摊在卡片上，观感很差。记下加载失败的 id 换成占位。
  const [broken, setBroken] = useState<Set<string>>(new Set());
  const markBroken = (id: string) => {
    setBroken((prev) => {
      if (prev.has(id)) return prev;
      const next = new Set(prev);
      next.add(id);
      return next;
    });
  };

  const [previewIndex, setPreviewIndex] = useState<number | null>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteMode, setDeleteMode] = useState<"trash" | "permanent">("trash");
  const [deleteForce, setDeleteForce] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [trashOpen, setTrashOpen] = useState(false);
  const [trashItems, setTrashItems] = useState<TrashEntry[]>([]);
  const [trashLoading, setTrashLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const data = await fetchLibrary();
      setItems(data.items);
      setTrashCount(data.trash);
      setSelected((current) => {
        const valid = new Set(data.items.map((item) => item.id));
        return new Set([...current].filter((id) => valid.has(id)));
      });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // 项目删除后会搬走一批生成文件；素材库若同时开着，必须重读，不能停在旧列表上。
  useEffect(() => {
    const onChange = () => { void load(); };
    window.addEventListener("daguahub:library-changed", onChange);
    return () => window.removeEventListener("daguahub:library-changed", onChange);
  }, [load]);

  const counts = useMemo(
    () => ({
      all: items.length,
      image: items.filter((item) => item.kind === "image").length,
      video: items.filter((item) => item.kind === "video").length,
      audio: items.filter((item) => item.kind === "audio").length,
      bytes: items.reduce((sum, item) => sum + item.size, 0),
      used: items.filter((item) => item.referencedBy.length > 0).length,
    }),
    [items],
  );

  // 搜索框逐字符更新，过滤 + 排序 + 重渲染整个网格都跟着走，资产多时会顶住输入。
  // 用 useDeferredValue 让输入框先用原始 query 即时回显，网格延后一帧用 deferredQuery 算。
  // 不用防抖：防抖会把 value={query} 一起拖慢，输入框自己就卡了。
  const deferredQuery = useDeferredValue(query);

  const visible = useMemo(() => {
    const needle = deferredQuery.trim().toLowerCase();
    const filtered = items.filter((item) => {
      if (kind !== "all" && item.kind !== kind) return false;
      if (source !== "all" && item.source !== source) return false;
      if (usage === "used" && item.referencedBy.length === 0) return false;
      if (usage === "unused" && item.referencedBy.length > 0) return false;
      if (needle && !item.name.toLowerCase().includes(needle)) return false;
      return true;
    });
    filtered.sort((a, b) => {
      if (sort === "oldest") return a.mtimeMs - b.mtimeMs;
      if (sort === "largest") return b.size - a.size;
      if (sort === "name") return a.name.localeCompare(b.name, "zh-CN");
      return b.mtimeMs - a.mtimeMs;
    });
    return filtered;
  }, [items, kind, source, usage, deferredQuery, sort]);

  // 播报结果而不是机制：说清当前是按什么排的、一共多少项、屏幕上给了多少。
  const visibleCountRef = useRef(0);
  visibleCountRef.current = visible.length;
  useEffect(() => {
    if (filterSeq === 0) return;
    const count = visibleCountRef.current;
    const tail = count > limit ? `，当前显示 ${limit} 项` : "";
    announce(
      lastChangeRef.current === "sort"
        ? `按${SORT_LABELS[sort]}排序，共 ${count} 项${tail}`
        : `筛选后共 ${count} 项${tail}`,
    );
  }, [filterSeq, sort, limit]);

  useEffect(() => {
    if (previewIndex === null) return;
    // 关闭（含 Esc）交给 <dialog> 自己处理，这里只保留左右翻页。
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "ArrowLeft") {
        setPreviewIndex((current) =>
          current !== null && current > 0 ? current - 1 : current,
        );
      }
      if (event.key === "ArrowRight") {
        setPreviewIndex((current) =>
          current !== null && current < visible.length - 1 ? current + 1 : current,
        );
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [previewIndex, visible.length]);

  const selectedItems = useMemo(
    () => items.filter((item) => selected.has(item.id)),
    [items, selected],
  );
  const selectedBytes = selectedItems.reduce((sum, item) => sum + item.size, 0);
  const selectedReferenced = selectedItems.filter(
    (item) => item.referencedBy.length > 0,
  );

  const allVisibleSelected =
    visible.length > 0 && visible.every((item) => selected.has(item.id));

  const toggleItem = useCallback(
    (item: LibraryItem, index: number, event: React.MouseEvent) => {
      const shift = event.shiftKey;
      const append = event.ctrlKey || event.metaKey;
      setSelected((current) => {
        const next = new Set(current);
        if (shift && lastSelected.current !== null) {
          const from = Math.min(lastSelected.current, index);
          const to = Math.max(lastSelected.current, index);
          for (let i = from; i <= to; i += 1) {
            const target = visible[i];
            if (target) next.add(target.id);
          }
        } else if (append) {
          if (next.has(item.id)) next.delete(item.id);
          else next.add(item.id);
        } else if (next.has(item.id)) {
          next.delete(item.id);
        } else {
          next.add(item.id);
        }
        return next;
      });
      lastSelected.current = index;
    },
    [visible],
  );

  const selectAllVisible = () => {
    setSelected((current) => {
      const next = new Set(current);
      if (allVisibleSelected) {
        for (const item of visible) next.delete(item.id);
      } else {
        for (const item of visible) next.add(item.id);
      }
      return next;
    });
  };

  const clearSelection = () => {
    setSelected(new Set());
    lastSelected.current = null;
  };

  const openPreview = (item: LibraryItem) => {
    // 图已经加载失败时不开灯箱：里面只会再失败一次，用户还不知道是自己点坏了
    // 还是文件坏了。直接说明。
    if (broken.has(item.id)) {
      announce(`${item.name} 预览不可用`);
      return;
    }
    const index = visible.findIndex((entry) => entry.id === item.id);
    setPreviewIndex(index >= 0 ? index : 0);
  };

  const previewItem =
    previewIndex !== null ? visible[previewIndex] ?? null : null;

  // 翻页按钮直接改 previewIndex，绕过了 openPreview 的守卫。坏图在视觉上有占位块，
  // 读屏却只会听到一个空舞台 —— 说一声。
  useEffect(() => {
    if (!previewItem || previewItem.kind === "audio") return;
    if (!broken.has(previewItem.id)) return;
    announce(`${previewItem.name} 加载失败`);
  }, [previewItem, broken]);

  const download = (item: LibraryItem) => {
    const anchor = document.createElement("a");
    anchor.href = item.url;
    anchor.download = item.name;
    anchor.target = "_blank";
    anchor.rel = "noreferrer";
    anchor.click();
  };

  const locate = (item: LibraryItem) => {
    const nodeId = nodeIdForAsset(item, nodes);
    if (nodeId && onLocate) onLocate(nodeId);
    else setNotice("当前画板里没有找到引用这个文件的节点");
  };

  const requestDelete = () => {
    if (!selected.size) return;
    setDeleteMode("trash");
    setDeleteForce(false);
    setDeleteOpen(true);
  };

  const confirmDelete = async () => {
    if (!selectedItems.length) return;
    setDeleting(true);
    setError("");
    try {
      const result = await deleteLibraryBatch(
        selectedItems.map((item) => ({
          source: item.source,
          path: item.relativePath,
        })),
        { mode: deleteMode, force: deleteForce },
      );
      const deletedIds = new Set(result.deleted.map((entry) => entry.id));
      setItems((current) => current.filter((item) => !deletedIds.has(item.id)));
      setSelected((current) => {
        const next = new Set(current);
        for (const id of deletedIds) next.delete(id);
        return next;
      });
      setTrashCount(result.trashCount);
      setDeleteOpen(false);
      const skippedText = result.skipped.length
        ? `，跳过 ${result.skipped.length} 项`
        : "";
      setNotice(
        `已删除 ${result.deleted.length} 项，释放 ${formatBytes(result.bytesFreed)}${skippedText}${
          deleteMode === "trash" ? "（可在回收站恢复）" : ""
        }`,
      );
      if (result.skipped.length) {
        setError(
          result.skipped
            .slice(0, 4)
            .map((entry) => `${entry.name}：${entry.reason}`)
            .join("；"),
        );
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setDeleting(false);
    }
  };

  const openTrash = async () => {
    setTrashOpen(true);
    setTrashLoading(true);
    setError("");
    try {
      const data = await fetchTrash();
      setTrashItems(data.items);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setTrashLoading(false);
    }
  };

  const restoreSelectedTrash = async (entry: TrashEntry) => {
    try {
      const result = await restoreTrash([entry.id]);
      if (result.restored.length) {
        setTrashItems((current) => current.filter((item) => item.id !== entry.id));
        setNotice(`已恢复：${entry.relativePath}`);
        await load();
      } else {
        setError(result.failed[0]?.reason ?? "恢复失败");
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  };

  const purgeTrash = async () => {
    const ok = await confirmAction({
      title: "彻底清空回收站？",
      body: "里面的资产会被真正删除，磁盘上的文件也一起清掉，无法恢复。",
      confirmText: "清空",
      danger: true,
    });
    if (!ok) return;
    try {
      await emptyTrash();
      setTrashItems([]);
      setTrashCount(0);
      setNotice("回收站已清空");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  };

  const openFolder = async () => {
    if (openingFolder) return;
    setOpeningFolder(true); setNotice(""); setError("");
    try {
      const result = await openAssetLibrary();
      setFolderPath(result.path);
      setNotice(
        result.opened
          ? `${result.foreground ? "资源管理器已打开资产文件夹。" : "已确认资产文件夹窗口，如未置前请查看任务栏。"}${result.failed ? ` ${result.failed} 项未能加入文件夹，仍可在此浏览。` : ""}`
          : "未确认文件夹窗口已打开。可复制下方路径打开；请使用项目的启动入口重启桌面助手后重试。",
      );
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally { setOpeningFolder(false); }
  };

  const kindLabels: { id: KindFilter; label: string; count: number }[] = [
    { id: "all", label: "全部", count: counts.all },
    { id: "image", label: "图片", count: counts.image },
    { id: "video", label: "视频", count: counts.video },
    { id: "audio", label: "音频", count: counts.audio },
  ];

  return (
    <div className={`asset-manager ${compact ? "is-compact" : ""}`}>
      <div className="asset-toolbar">
        <search className="asset-search" aria-label="搜索资产">
          <Search size={14} />
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="搜索文件名…"
            aria-label="搜索资产文件名"
            spellCheck={false}
            autoCorrect="off"
            autoCapitalize="off"
            enterKeyHint="search"
            autoFocus={!compact}
          />
          {query && (
            <button type="button" className="asset-search-clear" onClick={() => setQuery("")}>
              <X size={12} />
            </button>
          )}
        </search>
        <div className="asset-tabs" role="group" aria-label="素材类型">
          {kindLabels.map((entry) => (
            <button
              key={entry.id}
              type="button"
              className={kind === entry.id ? "is-active" : ""}
              aria-pressed={kind === entry.id}
              onClick={() => {
                setKind(entry.id);
                bumpFilter("filter");
              }}
            >
              {entry.label} {entry.count}
            </button>
          ))}
        </div>
      </div>

      <div className="asset-filterbar">
        <Select
          ariaLabel="素材来源"
          value={source}
          onValueChange={(value) => {
            setSource(value as SourceFilter);
            bumpFilter("filter");
          }}
          options={[
            { value: "all", label: "全部来源" },
            { value: "generate", label: "生成" },
            { value: "upload", label: "上传" },
          ]}
        />
        <Select
          ariaLabel="素材使用状态"
          value={usage}
          onValueChange={(value) => {
            setUsage(value as UsageFilter);
            bumpFilter("filter");
          }}
          options={[
            { value: "all", label: "全部状态" },
            { value: "used", label: "画布 / 导演项目在用" },
            { value: "unused", label: "未使用" },
          ]}
        />
        <Select
          ariaLabel="素材排序"
          value={sort}
          onValueChange={(value) => {
            setSort(value as SortMode);
            bumpFilter("sort");
          }}
          options={[
            { value: "newest", label: "最新优先" },
            { value: "oldest", label: "最早优先" },
            { value: "largest", label: "体积最大" },
            { value: "name", label: "名称排序" },
          ]}
        />
        <div className="asset-view-toggle" role="group" aria-label="素材视图">
          <button
            type="button"
            className={view === "grid" ? "is-active" : ""}
            title="网格视图"
            aria-label="网格视图"
            aria-pressed={view === "grid"}
            onClick={() => setView("grid")}
          >
            <LayoutGrid size={12} />
          </button>
          <button
            type="button"
            className={view === "list" ? "is-active" : ""}
            title="列表视图"
            aria-label="列表视图"
            aria-pressed={view === "list"}
            onClick={() => setView("list")}
          >
            <List size={12} />
          </button>
        </div>
        <div className="flex-1" />
        <button type="button" className="asset-tool-btn" disabled={openingFolder} onClick={() => void openFolder()}>
          {openingFolder ? <Loader2 size={14} className="animate-spin" /> : <FolderOpen size={14} />} {openingFolder ? "正在打开…" : "打开文件夹"}
        </button>
        <button type="button" className="asset-tool-btn" onClick={() => void openTrash()}>
          <RotateCcw size={12} /> 回收站
          {trashCount > 0 && <span className="asset-tool-count">{trashCount}</span>}
        </button>
        <button
          type="button"
          className="asset-tool-btn"
          title="刷新"
          onClick={() => void load()}
        >
          <RefreshCw size={12} className={loading ? "animate-spin" : ""} />
        </button>
        <div className="asset-selection-top">
          {selected.size > 0 ? (
            <>
              <span title={selectedReferenced.length ? `${selectedReferenced.length} 项仍被项目引用` : undefined}>
                已选 <strong>{selected.size}</strong> 项 · {formatBytes(selectedBytes)}
                {selectedReferenced.length > 0 && (
                  <em>{selectedReferenced.length} 项被引用</em>
                )}
              </span>
              <button
                type="button"
                className="asset-selection-clear"
                onClick={clearSelection}
              >
                取消
              </button>
            </>
          ) : null}
          <button
            type="button"
            className="asset-tool-btn is-danger"
            disabled={selected.size === 0}
            title={selected.size ? `删除选中的 ${selected.size} 项` : "勾选资产后可删除"}
            onClick={requestDelete}
          >
            <Trash2 size={12} /> 删除
          </button>
        </div>
      </div>

      <div className="asset-stats">
        <span>
          {visible.length} / {counts.all} 项
        </span>
        <span>{formatBytes(counts.bytes)}</span>
        <span>{counts.used} 项被项目引用</span>
        <div className="flex-1" />
        <button type="button" className="asset-link-btn" onClick={selectAllVisible}>
          {allVisibleSelected ? "取消全选" : "全选"}
        </button>
      </div>

      {notice && <div className="asset-banner">{notice}</div>}
      {error && <div className="asset-banner is-error">{error}</div>}
      {folderPath && <div className="asset-folder-path"><span title={folderPath}>{folderPath}</span><CopyButton text={folderPath}>复制路径</CopyButton></div>}

      <div className={`asset-body ${compact ? "is-compact" : ""}`}>
        {/* 一张卡四个焦点位，968 张要按近四千次 Tab 才走得出去（WCAG 2.4.1）。
            平时用负位移藏到视口外、保留在 Tab 序列里，聚焦才显形。
            注意别放在网格内部：position:static 时它会被网格拉成一整格（实测 228×238）。 */}
        {!loading && visible.length > 0 && (
          <a href="#dg-assets-end" className="asset-skip-link">跳过资产列表</a>
        )}
        {loading ? (
          <div className="asset-empty" role="status">
            <Loader2 size={20} className="animate-spin" aria-hidden="true" />
            正在读取资产…
          </div>
        ) : visible.length === 0 ? (
          // 空态也是 role="status"：live region 只在内容变化时播报，初次渲染不念。
          // 搜索/筛选把结果筛没了的时候，焦点还在搜索框上，不播报用户就不知道
          // 下面是「没有结果」还是「还没加载完」。
          <div className="asset-empty" role="status">
            <FolderOpen size={24} />
            没有匹配的素材
          </div>
        ) : view === "grid" ? (
          <div className="asset-grid">
            {visible.slice(0, limit).map((item, index) => {
              const active = selected.has(item.id);
              return (
                <article
                  key={item.id}
                  className={`asset-card ${active ? "is-selected" : ""}`}
                  // 卡片的可访问名直接给文件名。原来靠下面那个 <h2> 当名字，但 968 张卡
                  // 就是 968 条 h2 —— 读屏用标题列表跳转时全被文件名淹没，真正的面板标题
                  // 反而找不到了。aria-label 只覆盖 article 自己的名字，里面的
                  // 「时间 · 大小」和按钮不会被隐藏，进去照样读得到。
                  aria-label={item.name}
                >
                  {/* 卡片整体是预览热区、角上是独立的选择按钮；外层不能是 <button>（会嵌套按钮）。
                      用 div + role="button" + Enter/Space 处理，保持键盘可达。 */}
                  <div
                    className={`asset-preview ${broken.has(item.id) ? "cursor-not-allowed" : "cursor-zoom-in"}`}
                    role="button"
                    tabIndex={0}
                    // 图坏掉后按钮不能还叫「预览」—— 兜底文字在按钮内部，
                    // 而 role="button" 的可访问名只取 aria-label，读屏根本听不到。
                    title={broken.has(item.id) ? "预览不可用" : "点击预览"}
                    aria-label={broken.has(item.id) ? `${item.name}，预览不可用` : `预览 ${item.name}`}
                    onClick={() => openPreview(item)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault();
                        openPreview(item);
                      }
                    }}
                  >
                    {broken.has(item.id) ? (
                      <div className="asset-audio-preview">
                        <ImageOff size={24} />
                        <span className="asset-broken-note">预览不可用</span>
                      </div>
                    ) : item.kind === "image" ? (
                      <img
                        src={item.url}
                        alt={item.name}
                        loading="lazy"
                        decoding="async"
                        // 列表第一张是最可能的首屏大图，给它最高优先级；其余保持 lazy 不抢带宽
                        fetchPriority={index === 0 ? "high" : undefined}
                        width={240}
                        height={152}
                        onError={() => markBroken(item.id)}
                      />
                    ) : item.kind === "video" ? (
                      <video
                        src={item.url}
                        muted
                        preload="metadata"
                        width={240}
                        height={152}
                        onError={() => markBroken(item.id)}
                      />
                    ) : (
                      <div className="asset-audio-preview">
                        <Music2 size={24} />
                      </div>
                    )}
                    <span className={`asset-kind asset-kind-${item.kind}`}>
                      {kindIcon(item.kind)}
                      {item.source === "generate" ? "生成" : "上传"}
                    </span>
                    {item.referencedBy.length > 0 && (
                      <span className="asset-used" title={item.referencedBy.map((ref) => ref.name).join(" / ")}>
                        在用
                      </span>
                    )}
                  </div>
                  {/* 选择按钮挂在 article 上，不进上面的预览热区：热区是 role="button"，
                      而按钮是叶子角色，里面再嵌一个 <button> 时读屏进不去、也念不出这是两个控件。
                      定位仍相对卡片左上角（.asset-card 现在也是定位容器），视觉位置不变。 */}
                  <button
                    type="button"
                    className={`asset-check ${active ? "is-on" : ""}`}
                    title={active ? "取消选择" : "选择"}
                    aria-label={active ? `取消选择 ${item.name}` : `选择 ${item.name}`}
                    aria-pressed={active}
                    onClick={(event) => {
                      event.stopPropagation();
                      toggleItem(item, index, event);
                    }}
                  >
                    {active ? <CheckSquare size={14} /> : <Square size={14} />}
                  </button>
                  <div className="asset-meta">
                    <div className="asset-name" title={item.relativePath}>
                      <FileName name={item.name} />
                    </div>
                    <div className="asset-sub">
                      {formatTime(item.mtimeMs)} · {formatBytes(item.size)}
                    </div>
                  </div>
                  <footer className="asset-card-actions">
                    {onLocate && (
                      <button
                        type="button"
                        title="定位到画布节点"
                        aria-label={`定位 ${item.name} 到画布节点`}
                        onClick={() => locate(item)}
                      >
                        <MapPin size={12} />
                      </button>
                    )}
                    <button type="button" title="下载" aria-label={`下载 ${item.name}`} onClick={() => download(item)}>
                      <Download size={12} />
                    </button>
                    <button
                      type="button"
                      className="asset-delete"
                      title="删除"
                      aria-label={`删除 ${item.name}`}
                      onClick={() => {
                        setSelected(new Set([item.id]));
                        setDeleteMode("trash");
                        setDeleteForce(false);
                        setDeleteOpen(true);
                      }}
                    >
                      <Trash2 size={12} />
                    </button>
                  </footer>
                </article>
              );
            })}
          </div>
        ) : (
          <div className="asset-list">
            {visible.slice(0, limit).map((item, index) => {
              const active = selected.has(item.id);
              return (
                <div key={item.id} className={`asset-row ${active ? "is-selected" : ""}`}>
                  <button
                    type="button"
                    className={`asset-check ${active ? "is-on" : ""}`}
                    aria-label={active ? `取消选择 ${item.name}` : `选择 ${item.name}`}
                    aria-pressed={active}
                    onClick={(event) => toggleItem(item, index, event)}
                  >
                    {active ? <CheckSquare size={14} /> : <Square size={14} />}
                  </button>
                  <button
                    type="button"
                    className="asset-row-thumb"
                    title={broken.has(item.id) ? "预览不可用" : "点击预览"}
                    aria-label={broken.has(item.id) ? `${item.name}，预览不可用` : `预览 ${item.name}`}
                    onClick={() => openPreview(item)}
                  >
                    {broken.has(item.id) ? (
                      <span className="asset-row-icon">
                        <ImageOff size={14} />
                      </span>
                    ) : item.kind === "image" ? (
                      <img
                        src={item.url}
                        alt=""
                        loading="lazy"
                        decoding="async"
                        width={38}
                        height={38}
                        onError={() => markBroken(item.id)}
                      />
                    ) : (
                      <span className="asset-row-icon">{kindIcon(item.kind)}</span>
                    )}
                  </button>
                  <div className="min-w-0 flex-1">
                    <div className="asset-name" title={item.relativePath}>
                      <FileName name={item.name} />
                    </div>
                    <div className="asset-sub">
                      {item.source === "generate" ? "生成" : "上传"} ·{" "}
                      {formatTime(item.mtimeMs)} · {formatBytes(item.size)}
                      {item.referencedBy.length > 0
                        ? ` · 在用（${item.referencedBy.map((ref) => ref.name).join(" / ")}）`
                        : ""}
                    </div>
                  </div>
                  {onLocate && (
                    <button type="button" className="asset-row-btn" onClick={() => locate(item)}>
                      <MapPin size={12} />
                    </button>
                  )}
                  <button type="button" className="asset-row-btn" onClick={() => download(item)}>
                    <Download size={12} />
                  </button>
                  <button
                    type="button"
                    className="asset-row-btn is-danger"
                    onClick={() => {
                      setSelected(new Set([item.id]));
                      setDeleteMode("trash");
                      setDeleteForce(false);
                      setDeleteOpen(true);
                    }}
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              );
            })}
          </div>
        )}
        {/* 落点：焦点落到这里就等于「走出列表了」，下一 Tab 直接到分页按钮。 */}
        {!loading && visible.length > 0 && <span id="dg-assets-end" tabIndex={-1} />}
        {visible.length > limit && (
          <div className="asset-more">
            <button type="button" onClick={() => setLimit((value) => value + 60)}>
              显示更多（还有 {visible.length - limit} 项）
            </button>
          </div>
        )}
      </div>

      {previewItem && (
        <Modal
          open
          onClose={() => setPreviewIndex(null)}
          label="素材预览"
          className="dg-asset-preview"
        >
            <div className="asset-preview-dialog">
              <div className="asset-preview-head">
                <div className="min-w-0 flex-1">
                  <div className="asset-preview-title" title={previewItem.relativePath}>
                    <FileName name={previewItem.name} />
                  </div>
                  <div className="asset-preview-sub">
                    {previewItem.source === "generate" ? "生成" : "上传"} ·{" "}
                    {formatBytes(previewItem.size)} · {formatTime(previewItem.mtimeMs)}
                    {previewItem.referencedBy.length > 0
                      ? ` · 在用（${previewItem.referencedBy.map((ref) => ref.name).join(" / ")}）`
                      : ""}
                  </div>
                </div>
                <button type="button" onClick={() => download(previewItem)} title="下载">
                  <Download size={14} />
                </button>
                {onLocate && (
                  <button type="button" onClick={() => locate(previewItem)} title="定位">
                    <MapPin size={14} />
                  </button>
                )}
                <button
                  type="button"
                  className="is-danger"
                  title="删除"
                  onClick={() => {
                    setSelected(new Set([previewItem.id]));
                    setDeleteMode("trash");
                    setDeleteForce(false);
                    setDeleteOpen(true);
                    setPreviewIndex(null);
                  }}
                >
                  <Trash2 size={14} />
                </button>
                <button type="button" onClick={() => setPreviewIndex(null)} title="关闭">
                  <X size={14} />
                </button>
              </div>
              <div className="asset-preview-stage">
                {previewIndex !== null && previewIndex > 0 && (
                  <button
                    type="button"
                    className="asset-preview-nav is-prev"
                    onClick={() => setPreviewIndex(previewIndex - 1)}
                  >
                    <ChevronLeft size={20} />
                  </button>
                )}
                {broken.has(previewItem.id) && previewItem.kind !== "audio" ? (
                  // 翻页按钮直接改 previewIndex，绕过了 openPreview 的守卫，
                  // 所以「有几张能用、翻到坏的那张」会走到这里 —— 不换掉就是
                  // 浏览器破图标铺满整个舞台，尺寸信息也一起丢了。
                  <div className="asset-preview-broken">
                    <ImageOff size={40} />
                    <span className="asset-preview-broken-title">
                      {previewItem.kind === "video" ? "这个视频加载失败" : "这张图片加载失败"}
                    </span>
                    <span className="asset-preview-broken-hint">
                      文件可能已被移动，或生成服务没在运行
                    </span>
                  </div>
                ) : previewItem.kind === "video" ? (
                  <video
                    src={previewItem.url}
                    controls
                    autoPlay
                    loop
                    playsInline
                    onError={() => markBroken(previewItem.id)}
                    className="asset-preview-media"
                  />
                ) : previewItem.kind === "audio" ? (
                  // 音频没法用图形占位（浏览器自带播放器会显示「无法播放」），
                  // 只记下来，翻页时播报保持一致。
                  <div className="asset-preview-audio">
                    <Music2 size={36} />
                    <audio
                      src={previewItem.url}
                      controls
                      autoPlay
                      onError={() => markBroken(previewItem.id)}
                    />
                  </div>
                ) : (
                  <img
                    src={previewItem.url}
                    alt={previewItem.name}
                    // 打开预览时这张就是主角，抬高优先级让它先出来
                    fetchPriority="high"
                    decoding="async"
                    onError={() => markBroken(previewItem.id)}
                    className="asset-preview-media"
                  />
                )}
                {previewIndex !== null && previewIndex < visible.length - 1 && (
                  <button
                    type="button"
                    className="asset-preview-nav is-next"
                    onClick={() => setPreviewIndex(previewIndex + 1)}
                  >
                    <ChevronRight size={20} />
                  </button>
                )}
              </div>
              <div className="asset-preview-foot">点击空白处关闭 · Esc 关闭</div>
            </div>
        </Modal>
      )}

      {deleteOpen && (
        <Modal
          open
          onClose={() => setDeleteOpen(false)}
          label={`删除 ${selectedItems.length} 个文件`}
          className="dg-asset-dialog"
          canClose={!deleting}
        >
            <div className="asset-dialog">
              <div className="asset-dialog-head">
                <AlertTriangle size={16} className="text-amber-300" />
                <span>删除 {selectedItems.length} 个文件</span>
              </div>
              <div className="asset-dialog-body">
                <p>
                  共 {formatBytes(selectedBytes)}。删除会同步移除电脑本地文件。
                </p>
                {selectedReferenced.length > 0 && (
                  <div className="asset-dialog-warn">
                    <strong>{selectedReferenced.length} 项仍被项目引用</strong>
                    <div>
                      {selectedReferenced
                        .slice(0, 5)
                        .map((item) => `${item.name}（${item.referencedBy.map((ref) => ref.name).join("/")}）`)
                        .join("；")}
                    </div>
                    <label className="asset-dialog-check">
                      <input
                        type="checkbox"
                        checked={deleteForce}
                        onChange={(event) => setDeleteForce(event.target.checked)}
                      />
                      仍然删除（相关画布或导演项目的素材会失效）
                    </label>
                  </div>
                )}
                <div className="asset-dialog-modes">
                  <label className={deleteMode === "trash" ? "is-active" : ""}>
                    <input
                      type="radio"
                      checked={deleteMode === "trash"}
                      onChange={() => setDeleteMode("trash")}
                    />
                    <span>移入回收站</span>
                    <small>可恢复</small>
                  </label>
                  <label className={deleteMode === "permanent" ? "is-active" : ""}>
                    <input
                      type="radio"
                      checked={deleteMode === "permanent"}
                      onChange={() => setDeleteMode("permanent")}
                    />
                    <span>彻底删除</span>
                    <small>不可恢复</small>
                  </label>
                </div>
              </div>
              <div className="asset-dialog-actions">
                <button type="button" onClick={() => setDeleteOpen(false)}>
                  取消
                </button>
                <button
                  type="button"
                  className="is-danger"
                  disabled={deleting || (selectedReferenced.length > 0 && !deleteForce)}
                  onClick={() => void confirmDelete()}
                >
                  {deleting ? "删除中…" : deleteMode === "trash" ? "移入回收站" : "彻底删除"}
                </button>
              </div>
            </div>
        </Modal>
      )}

      {trashOpen && (
        <Modal
          open
          onClose={() => setTrashOpen(false)}
          label="回收站"
          className="dg-asset-dialog"
        >
            <div className="asset-dialog asset-dialog-wide">
              <div className="asset-dialog-head">
                <RotateCcw size={16} className="text-[#8fb2ff]" />
                <span>回收站（{trashItems.length}）</span>
                <div className="flex-1" />
                <button
                  type="button"
                  className="asset-link-btn"
                  disabled={!trashItems.length}
                  onClick={() => void purgeTrash()}
                >
                  清空回收站
                </button>
              </div>
              <div className="asset-dialog-body">
                {trashLoading ? (
                  <div className="asset-empty" role="status">
                    <Loader2 size={18} className="animate-spin" aria-hidden="true" /> 读取中…
                  </div>
                ) : trashItems.length === 0 ? (
                  <div className="asset-empty" role="status">回收站是空的</div>
                ) : (
                  <div className="asset-trash-list">
                    {trashItems.map((entry) => (
                      <div key={entry.id} className="asset-trash-row">
                        <div className="min-w-0 flex-1">
                          <div className="asset-name" title={entry.relativePath}>
                            <FileName name={entry.relativePath} />
                          </div>
                          <div className="asset-sub">
                            {entry.source === "generate" ? "生成" : "上传"} ·{" "}
                            {formatBytes(entry.bytes)} · {formatTime(entry.deletedAt)}
                          </div>
                        </div>
                        <button
                          type="button"
                          className="asset-link-btn"
                          onClick={() => void restoreSelectedTrash(entry)}
                        >
                          恢复
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
              <div className="asset-dialog-actions">
                <button type="button" onClick={() => setTrashOpen(false)}>
                  关闭
                </button>
              </div>
            </div>
        </Modal>
      )}
    </div>
  );
}
