import { ChevronDown, Check } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { usePopoverMenu } from "./ui/usePopoverMenu";

export interface ComposerOption {
  value: string;
  label: string;
  hint?: string;
}

export interface ComposerOptionGroup {
  label: string;
  options: ComposerOption[];
}

export function ComposerSelect({
  value,
  options,
  groups,
  onChange,
  title,
  className = "",
  emptyLabel = "请选择",
  searchable = false,
  label = "选择选项",
}: {
  value: string;
  options?: ComposerOption[];
  groups?: ComposerOptionGroup[];
  onChange: (value: string) => void;
  title?: string;
  className?: string;
  emptyLabel?: string;
  searchable?: boolean;
  label?: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  // 菜单挂在 popover 上（top layer），位置只能靠视口坐标：打开那一刻量触发按钮的矩形。
  const [anchor, setAnchor] = useState({ x: 0, y: 0 });
  const menuId = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const menuRef = usePopoverMenu<HTMLDivElement>({
    x: anchor.x,
    y: anchor.y,
    width: 260,
    height: 290,
    active: open,
    onClose: () => setOpen(false),
    focusSelector: searchable ? "input[type=search]" : undefined,
  });
  const all = [
    ...(options ?? []),
    ...(groups ?? []).flatMap((group) => group.options),
  ];
  const current = all.find((item) => item.value === value);
  const matches = (item: ComposerOption) => `${item.label} ${item.hint ?? ""} ${item.value}`.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase());
  const shownOptions = options?.filter(matches);
  const shownGroups = groups?.map(group => ({ ...group, options: group.options.filter(matches) })).filter(group => group.options.length);

  useEffect(() => { if (!open) setQuery(""); }, [open]);

  // 点外部与 Esc 由 popover 的 light-dismiss 处理，关闭后经 onClose 回写 open。

  const renderOption = (item: ComposerOption) => (
    <button
      key={item.value}
      type="button"
      role="option"
      aria-selected={value === item.value}
      data-composer-option
      // 选项由方向键在 listbox 内部移动，不单独占用 Tab 序列；聚焦靠上面的 ArrowUp/ArrowDown 逻辑。
      tabIndex={-1}
      className={`composer-option ${value === item.value ? "is-active" : ""}`}
      onClick={() => {
        setOpen(false);
        onChange(item.value);
        triggerRef.current?.focus();
      }}
    >
      <span className="min-w-0 flex-1 text-left">
        <span className="composer-option-label">{item.label}</span>
        {item.hint && <span className="composer-option-hint">{item.hint}</span>}
      </span>
      {value === item.value && <Check size={12} className="shrink-0" />}
    </button>
  );

  return (
    <div className={`composer-select-wrap ${className}`} ref={rootRef}
      onKeyDown={event => {
        if (event.key === "Escape" && open) { event.stopPropagation(); setOpen(false); triggerRef.current?.focus(); }
        // listbox 键盘约定：上下移动，Home/End 直达首尾。少这两键时，
        // 工作流下拉有几十项，只能一格一格按到底。
        if (
          open &&
          (event.key === "ArrowDown" ||
            event.key === "ArrowUp" ||
            event.key === "Home" ||
            event.key === "End")
        ) {
          event.preventDefault(); event.stopPropagation();
          const buttons = Array.from(rootRef.current?.querySelectorAll<HTMLButtonElement>("[data-composer-option]") ?? []);
          if (!buttons.length) return;
          const index = buttons.findIndex(button => button === event.target);
          const next =
            event.key === "Home"
              ? 0
              : event.key === "End"
                ? buttons.length - 1
                : index < 0
                  ? event.key === "ArrowDown" ? 0 : buttons.length - 1
                  : (index + (event.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length;
          buttons[next]?.focus();
        }
      }}>
      <button
        ref={triggerRef}
        type="button"
        className={`composer-select composer-select-button ${open ? "is-open" : ""}`}
        title={title}
        aria-label={`${label}：${current?.label ?? emptyLabel}`}
        aria-expanded={open}
        aria-haspopup={searchable ? "dialog" : "listbox"}
        aria-controls={open ? menuId : undefined}
        onPointerDown={(event) => event.stopPropagation()}
        onClick={() => {
          if (open) { setOpen(false); return; }
          const rect = triggerRef.current?.getBoundingClientRect();
          if (rect) {
            // 菜单最高 270px；上方放得下就向上弹（默认贴着节点参数行往上），否则改成向下。
            const MENU_H = 270;
            setAnchor({ x: rect.left, y: rect.top >= MENU_H + 14 ? rect.top - MENU_H - 6 : rect.bottom + 6 });
          }
          setOpen(true);
        }}
      >
        <span className="truncate">{current?.label ?? emptyLabel}</span>
        <ChevronDown size={12} className="composer-chevron" />
      </button>
      {open && (
        <div
          ref={menuRef}
          popover="auto"
          className="composer-select-menu nowheel"
          id={menuId}
          role={searchable ? "dialog" : "listbox"}
          aria-label={searchable ? label : `${label}选项`}
          onPointerDown={(event) => event.stopPropagation()}
          onWheel={event => event.stopPropagation()}
        >
          {searchable && <input autoFocus type="search" className="composer-search nodrag" aria-label={`搜索${label}`}
            placeholder="搜索名称或特点" value={query} onChange={event => setQuery(event.target.value)} />}
          <div role={searchable ? "listbox" : undefined} aria-label={searchable ? `${label}选项` : undefined}>
          {shownOptions?.map(renderOption)}
          {shownGroups?.map((group) => (
            <div key={group.label} className="composer-option-group">
              <div className="composer-option-group-label">{group.label}</div>
              {group.options.map(renderOption)}
            </div>
          ))}
          {!shownOptions?.length && !shownGroups?.length && <p className="composer-empty">没有匹配的可用选项</p>}
          </div>
        </div>
      )}
    </div>
  );
}
