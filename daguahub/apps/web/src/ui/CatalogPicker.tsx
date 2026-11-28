import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { fetchCatalogItems, type CatalogItem } from "../catalogApi";
import { isImeComposing } from "../lib/enterKey";
import { FileName } from "./FileName";
import { SafeImg } from "./SafeImg";
import { Modal } from "./Modal";

/**
 * 资源中心的选择器。
 *
 * 阶段29 留下的问题是「下拉只取前 200 条」：场景库/角色库/声音库都是上千条，
 * 排在 200 名之后的素材在下拉里根本看不见。这里改成搜索式：
 * - 打开时只取第一页（60 条），输入关键字走服务端搜索（不用把全库拉到前端过滤）；
 * - 滚动到底自动续页，另有「加载更多」按钮兜底；
 * - 已选中但不在当前结果里的项始终显示在顶部，不会像丢了；
 * - 列表项 content-visibility: auto + contain-intrinsic-block-size（见 styles.css），
 *   长列表只渲染视口附近的几十行 —— 指南 performance 的 containment 做法。
 *
 * 键盘：↑↓ 移动、Enter 选中、Home/End 跳首尾；Esc 由 <dialog> 自己处理。
 */
export interface CatalogPickerProps {
  /** 资源中心分类 id（scenes / characters / voices …）。 */
  category: string;
  /** 当前值（CatalogItem.relativePath）。 */
  value: string;
  /** 当前值的显示名（值不在本次结果里时兜底显示）。 */
  valueLabel?: string;
  onChange: (item: CatalogItem | null) => void;
  /** 只列这些类型；省略表示不筛。 */
  kinds?: CatalogItem["kind"][];
  /** 模态标题，例如「选择场景参考图」。 */
  label: string;
  /** 触发按钮上的文案（未选中时）。 */
  placeholder?: string;
  /** 触发按钮是否铺满所在单元格（分镜表里用）。 */
  block?: boolean;
  /** 每页条数。 */
  pageSize?: number;
  /** 是否显示缩略图（声音库这类没有图的自动不显示，传 false 可省掉布局）。 */
  thumbnails?: boolean;
  /** 列表为空时的说明。 */
  emptyHint?: string;
}

function formatSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} B`;
}

export function CatalogPicker({
  category,
  value,
  valueLabel,
  onChange,
  kinds,
  label,
  placeholder = "选择…",
  block = false,
  pageSize = 60,
  thumbnails = true,
  emptyHint,
}: CatalogPickerProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [items, setItems] = useState<CatalogItem[]>([]);
  const [total, setTotal] = useState(0);
  // 已从服务端取回的原始条数：按 kind 筛过之后 items.length 会偏小，续页偏移必须用它。
  const [fetched, setFetched] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLDivElement | null>(null);
  const requestRef = useRef<AbortController | null>(null);
  const baseId = useId();

  // 逗号分隔的 kinds 当依赖，避免每次渲染新数组导致重复拉数据
  const kindKey = kinds ? kinds.join(",") : "";
  const filtered = useMemo<CatalogItem["kind"][] | null>(
    () => (kindKey ? (kindKey.split(",") as CatalogItem["kind"][]) : null),
    [kindKey],
  );

  const load = useCallback(
    async (offset: number, keyword: string, append: boolean) => {
      requestRef.current?.abort();
      const controller = new AbortController();
      requestRef.current = controller;
      setLoading(true);
      setError("");
      try {
        const result = await fetchCatalogItems(category, {
          q: keyword.trim() || undefined,
          offset,
          limit: pageSize,
          signal: controller.signal,
        });
        const next = filtered ? result.items.filter(item => filtered.includes(item.kind)) : result.items;
        setItems(prev => (append ? [...prev, ...next] : next));
        setTotal(result.total);
        setFetched(offset + result.items.length);
        if (!append) setActive(0);
      } catch (err) {
        if ((err as Error).name === "AbortError") return;
        setError((err as Error).message || "加载失败");
        if (!append) {
          setItems([]);
          setTotal(0);
          setFetched(0);
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    },
    [category, pageSize, filtered],
  );

  // 打开 / 关键字变化（250ms 防抖）都从第一页重新取
  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => void load(0, query, false), query ? 250 : 0);
    return () => window.clearTimeout(timer);
  }, [open, query, load]);

  useEffect(() => () => requestRef.current?.abort(), []);

  const close = () => {
    setOpen(false);
    setQuery("");
  };

  const select = (item: CatalogItem) => {
    onChange(item);
    close();
  };

  const canMore = fetched < total && !loading;

  const scrollToActive = (index: number) => {
    const list = listRef.current;
    if (!list) return;
    const option = list.querySelector<HTMLElement>(`[data-option-index="${index}"]`);
    option?.scrollIntoView({ block: "nearest" });
  };

  const move = (delta: number) => {
    if (items.length === 0) return;
    const next = Math.min(items.length - 1, Math.max(0, active + delta));
    setActive(next);
    scrollToActive(next);
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    // 中文/日文/韩文输入法在「确认候选词」时也会发 Enter 的 keydown。
    // 不拦住的话，选字过程中的那次 Enter 会被当成「确认选中当前素材」，
    // 直接把用户还在组的字丢掉、把素材选走。判断逻辑集中在 lib/enterKey.ts。
    if (isImeComposing(event)) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      move(1);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      move(-1);
    } else if (event.key === "Home") {
      event.preventDefault();
      setActive(0);
      scrollToActive(0);
    } else if (event.key === "End") {
      event.preventDefault();
      const last = items.length - 1;
      setActive(last);
      scrollToActive(last);
    } else if (event.key === "Enter") {
      const item = items[active];
      if (item) {
        event.preventDefault();
        select(item);
      }
    }
  };

  const onListScroll = () => {
    const list = listRef.current;
    if (!list || !canMore) return;
    if (list.scrollTop + list.clientHeight >= list.scrollHeight - 80) void load(fetched, query, true);
  };

  const selectedName = valueLabel || value.split("/").pop() || "";
  const showThumbs = thumbnails;

  return (
    <>
      <button
        type="button"
        className={block ? "dg-picker-trigger is-block" : "dg-picker-trigger"}
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        title={value ? `${label}：${selectedName}` : label}
      >
        <span className="dg-picker-trigger-text">{value ? selectedName : placeholder}</span>
        <span className="dg-picker-trigger-caret" aria-hidden="true">
          ▾
        </span>
      </button>

      <Modal open={open} onClose={close} label={label} className="dg-picker-modal" autofocusKey={items.length}>
        <div className="dg-picker">
          <header className="dg-picker-head">
            <h2 className="dg-picker-title">{label}</h2>
            <button type="button" className="dg-picker-close" onClick={close} aria-label="关闭">
              ✕
            </button>
          </header>

          <div className="dg-picker-current">
            <span>当前</span>
            <strong title={value ? selectedName : "未选择"}>{value ? selectedName : "未选择"}</strong>
            {value ? (
              <button
                type="button"
                className="dg-picker-clear"
                onClick={() => {
                  onChange(null);
                  close();
                }}
              >
                清除
              </button>
            ) : null}
          </div>

          <input
            className="dg-input dg-picker-search"
            type="search"
            value={query}
            onChange={event => setQuery(event.target.value)}
            onKeyDown={onKeyDown}
            placeholder="输入文件名或文件夹名搜索…"
            aria-label={`搜索${label}`}
            role="combobox"
            aria-expanded
            aria-controls={`${baseId}-list`}
            aria-activedescendant={items[active] ? `${baseId}-opt-${active}` : undefined}
            autoComplete="off"
            spellCheck={false}
            autoCorrect="off"
            autoCapitalize="off"
            enterKeyHint="search"
            data-autofocus
          />

          <div className="dg-picker-count" role="status" aria-live="polite">
            {error
              ? error
              : loading && items.length === 0
                ? "正在搜索…"
                : total === 0
                  ? "没有匹配的素材"
                  : `匹配 ${total} 项，已加载 ${fetched} 项`}
          </div>

          <div
            ref={listRef}
            id={`${baseId}-list`}
            className="dg-picker-list"
            role="listbox"
            aria-label={`${label}候选`}
            onScroll={onListScroll}
          >
            {items.map((item, index) => (
              <button
                key={item.relativePath}
                type="button"
                id={`${baseId}-opt-${index}`}
                data-option-index={index}
                role="option"
                aria-selected={item.relativePath === value}
                className={index === active ? "dg-picker-opt is-active" : "dg-picker-opt"}
                title={item.name}
                onPointerEnter={() => setActive(index)}
                onClick={() => select(item)}
              >
                {showThumbs && item.kind === "image" ? (
                  <SafeImg src={item.url} loading="lazy" decoding="async" width={44} height={33} />
                ) : (
                  <span className="dg-picker-opt-icon" aria-hidden="true">
                    {item.kind === "audio" ? "♪" : item.kind === "video" ? "▶" : "≡"}
                  </span>
                )}
                <FileName name={item.name} className="dg-picker-opt-name" />
                <span className="dg-picker-opt-meta">
                  {item.folder ? `${item.folder.split("/").pop()} · ` : ""}
                  {formatSize(item.size)}
                </span>
              </button>
            ))}
            {items.length === 0 && !loading && !error ? (
              <p className="dg-picker-empty">
                {emptyHint ?? "换个关键字试试，或者先去资源中心导入素材。"}
              </p>
            ) : null}
          </div>

          <footer className="dg-picker-foot">
            <span>↑↓ 选择 · Enter 确认 · Esc 关闭</span>
            <button
              type="button"
              className="dg-picker-more"
              disabled={!canMore}
              onClick={() => void load(fetched, query, true)}
            >
              {loading && items.length > 0 ? "加载中…" : canMore ? `加载更多（还有 ${total - fetched} 项）` : "已全部加载"}
            </button>
          </footer>
        </div>
      </Modal>
    </>
  );
}
