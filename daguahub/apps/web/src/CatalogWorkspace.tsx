import { useEffect, useMemo, useRef, useState } from "react";
import {
  AudioLines,
  Clapperboard,
  FileText,
  Image as ImageIcon,
  ImageOff,
  Loader2,
  Search,
  Sparkles,
  Video,
  X,
} from "lucide-react";
import {
  fetchCatalogFolders,
  fetchCatalogItems,
  fetchCatalogSummary,
  fetchCatalogText,
  type CatalogCategory,
  type CatalogFolder,
  type CatalogItem,
} from "./catalogApi";
import { Modal } from "./ui/Modal";
import { useScrollableHints } from "./ui/scrollHints";

function formatBytes(size: number): string {
  if (!size) return "0 B";
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  if (size < 1024 * 1024 * 1024) return `${(size / 1024 / 1024).toFixed(1)} MB`;
  return `${(size / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

function categoryIcon(id: string) {
  if (id === "voices") return <AudioLines size={18} />;
  if (id === "characters") return <ImageIcon size={18} />;
  if (id === "scenes") return <Clapperboard size={18} />;
  return <Video size={18} />;
}

export function CatalogWorkspace({ onClose }: { onClose: () => void }) {
  const [categories, setCategories] = useState<CatalogCategory[]>([]);
  const [active, setActive] = useState("voices");
  const [query, setQuery] = useState("");
  const [debounced, setDebounced] = useState("");
  const [folder, setFolder] = useState("");
  const [folders, setFolders] = useState<CatalogFolder[]>([]);
  const [items, setItems] = useState<CatalogItem[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [page, setPage] = useState(0);
  const [textItem, setTextItem] = useState<CatalogItem | null>(null);
  const [textContent, setTextContent] = useState("");
  const [textLoading, setTextLoading] = useState(false);
  // 按 relativePath 记失败项 —— 素材中心是文件系统里翻出来的，
  // 索引和磁盘会脱节（被删了、还在扫描），坏图是常态而不是意外。
  const [broken, setBroken] = useState<Set<string>>(new Set());
  const markBroken = (relativePath: string) => {
    setBroken((prev) => {
      if (prev.has(relativePath)) return prev;
      const next = new Set(prev);
      next.add(relativePath);
      return next;
    });
  };
  const requestSeq = useRef(0);
  const folderRowRef = useRef<HTMLDivElement>(null);
  const PAGE_SIZE = 60;

  useScrollableHints(folderRowRef, folders.length);

  useEffect(() => {
    fetchCatalogSummary()
      .then(data => setCategories(data.categories))
      .catch(reason => setError(reason instanceof Error ? reason.message : String(reason)));
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(query.trim()), 220);
    return () => window.clearTimeout(timer);
  }, [query]);

  const activeCategory = useMemo(() => categories.find(item => item.id === active), [categories, active]);

  useEffect(() => {
    setFolder("");
    setPage(0);
    setItems([]);
    setTotal(0);
    fetchCatalogFolders(active, debounced)
      .then(data => setFolders(data.folders))
      .catch(() => setFolders([]));
  }, [active, debounced]);

  useEffect(() => {
    const seq = ++requestSeq.current;
    setLoading(true);
    setError("");
    fetchCatalogItems(active, { q: debounced, folder, offset: 0, limit: PAGE_SIZE })
      .then(data => {
        if (seq !== requestSeq.current) return;
        setItems(data.items);
        setTotal(data.total);
        setPage(0);
      })
      .catch(reason => {
        if (seq !== requestSeq.current) return;
        setError(reason instanceof Error ? reason.message : String(reason));
      })
      .finally(() => { if (seq === requestSeq.current) setLoading(false); });
  }, [active, debounced, folder]);

  async function loadMore() {
    const next = page + 1;
    setLoading(true);
    try {
      const data = await fetchCatalogItems(active, { q: debounced, folder, offset: next * PAGE_SIZE, limit: PAGE_SIZE });
      setItems(current => [...current, ...data.items]);
      setPage(next);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setLoading(false);
    }
  }

  async function openText(item: CatalogItem) {
    setTextItem(item);
    setTextContent("");
    setTextLoading(true);
    try {
      const data = await fetchCatalogText(item);
      setTextContent(data.text);
    } catch (reason) {
      setTextContent(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setTextLoading(false);
    }
  }

  return (
    <section className="asset-workspace" aria-labelledby="catalog-title">
      <header className="asset-workspace-header">
        <div>
          <h1 id="catalog-title"><Sparkles size={20} />素材中心</h1>
          <p>新工作流素材：人物音色、漫剧角色、短剧场景与动作参考</p>
        </div>
        <button type="button" className="asset-workspace-back" onClick={onClose}>返回画布 <X size={16} /></button>
      </header>

      <div className="catalog-body">
        <div className="catalog-category-row">
          {categories.map(category => (
            <button
              key={category.id}
              type="button"
              className={`catalog-category ${active === category.id ? "is-active" : ""}`}
              onClick={() => { setActive(category.id); setQuery(""); }}
            >
              <span className="catalog-category-icon">{categoryIcon(category.id)}</span>
              <span className="catalog-category-name">{category.name}</span>
              <span className="catalog-category-count">{category.count.toLocaleString("zh-CN")}</span>
              <small>{category.hint}</small>
            </button>
          ))}
        </div>

        <search className="catalog-toolbar" aria-label="搜索素材">
          <label className="catalog-search">
            <Search size={14} />
            <input
              type="search"
              value={query}
              onChange={event => setQuery(event.target.value)}
              placeholder={`搜索${activeCategory?.name ?? "素材"}…`}
              aria-label={`搜索${activeCategory?.name ?? "素材"}文件名`}
              spellCheck={false}
              autoCorrect="off"
              autoCapitalize="off"
              enterKeyHint="search"
            />
          </label>
          <span className="catalog-total">{activeCategory?.name} · 共 {total.toLocaleString("zh-CN")} 项</span>
        </search>

        {folders.length > 1 && (
          <div className="catalog-folder-row" ref={folderRowRef}>
            <button type="button" className={`catalog-folder ${folder === "" ? "is-active" : ""}`} onClick={() => setFolder("")}>
              全部 <em>{activeCategory?.count ?? 0}</em>
            </button>
            {folders.slice(0, 40).map(entry => (
              <button
                key={entry.folder || "(root)"}
                type="button"
                className={`catalog-folder ${folder === entry.folder ? "is-active" : ""}`}
                title={entry.folder}
                onClick={() => setFolder(entry.folder)}
              >
                {entry.folder.split("/").slice(-1)[0] || "根目录"} <em>{entry.count}</em>
              </button>
            ))}
          </div>
        )}

        {error && <div className="catalog-error">{error}</div>}

        <div className="catalog-grid">
          {items.map((item, index) => (
            <article key={`${item.category}:${item.relativePath}`} className="catalog-card">
              {item.kind === "image" && (
                <button type="button" className="catalog-media" onClick={() => window.open(item.url, "_blank")}>
                  {broken.has(item.relativePath) ? (
                    <span className="catalog-media-broken">
                      <ImageOff size={28} />
                      <span>预览不可用</span>
                    </span>
                  ) : (
                    <img
                      src={item.url}
                      alt={item.name}
                      loading="lazy"
                      decoding="async"
                      // 网格第一张是首屏大图候选，其余 lazy 即可，不要都抬优先级
                      fetchPriority={index === 0 ? "high" : undefined}
                      width={168}
                      height={224}
                      onError={() => markBroken(item.relativePath)}
                    />
                  )}
                </button>
              )}
              {item.kind === "video" && (
                <video className="catalog-media" src={item.url} preload="metadata" controls />
              )}
              {item.kind === "audio" && (
                <div className="catalog-audio">
                  <AudioLines size={18} />
                  <audio src={item.url} preload="none" controls />
                </div>
              )}
              {item.kind === "text" && (
                <button type="button" className="catalog-text-button" onClick={() => void openText(item)}>
                  <FileText size={24} />
                  <span>查看提示词</span>
                </button>
              )}
              <div className="catalog-card-meta">
                <h2 className="catalog-card-title" title={item.name}>{item.name}</h2>
                <span title={item.folder}>{item.folder || "根目录"}</span>
                <small>{formatBytes(item.size)}</small>
              </div>
            </article>
          ))}
        </div>

        {!loading && !items.length && !error && (
          // 同资产库：live region 只播报变化，初次渲染不念。
          // 这里会因为切分类、搜索、翻目录而变空，不播报用户看不出是空还是没加载完。
          <div className="catalog-empty" role="status">没有匹配的素材。</div>
        )}
        {loading && <div className="catalog-loading" role="status"><Loader2 className="animate-spin" size={16} aria-hidden="true" />读取中…</div>}
        {!loading && items.length < total && (
          <div className="catalog-more"><button type="button" onClick={() => void loadMore()}>加载更多（{items.length}/{total}）</button></div>
        )}
      </div>

      {textItem && (
        <Modal
          open
          onClose={() => setTextItem(null)}
          label={textItem.name}
          className="dg-catalog-modal"
        >
          <div className="catalog-modal-card">
            <header>
              <strong>{textItem.name}</strong>
              <button type="button" data-autofocus onClick={() => setTextItem(null)}><X size={16} /></button>
            </header>
            {textLoading ? <div className="catalog-loading" role="status"><Loader2 className="animate-spin" size={16} aria-hidden="true" />读取中…</div> : <pre tabIndex={0} role="region" aria-label={`${textItem.name} 文本内容`}>{textContent}</pre>}
          </div>
        </Modal>
      )}
    </section>
  );
}
