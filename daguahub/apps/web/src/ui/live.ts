/**
 * 集中的屏幕阅读器播报区。
 *
 * 为什么要集中：条件渲染的 `role="alert"`（`{error && <p role="alert">…</p>}`）看着像
 * 会播报，其实不会 —— live region 必须在页面加载时就存在于 DOM 里，之后只改它的文本，
 * 变化才会被读屏捕获。动态插入的节点只是"一个带 role 的新元素"。
 *
 * 所以这里维护两个常驻容器（polite / assertive），视觉错误照旧就地渲染，播报统一走这两个。
 * 容器按需自建，不依赖 App 的挂载顺序。
 */

const POLITE_ID = "dg-live-polite";
const ASSERTIVE_ID = "dg-live-assertive";

/** 每个区域一个待写回计时器：连续两次播报时只保留最后一句，避免读屏排队念一串。 */
const pending = new Map<string, number>();

function region(id: string, live: "polite" | "assertive"): HTMLElement | null {
  if (typeof document === "undefined" || !document.body) return null;
  const existing = document.getElementById(id);
  if (existing) return existing;
  const el = document.createElement("div");
  el.id = id;
  el.className = "dg-sr-only";
  el.setAttribute("role", live === "assertive" ? "alert" : "status");
  el.setAttribute("aria-live", live);
  el.setAttribute("aria-atomic", "true");
  document.body.append(el);
  return el;
}

/** 在应用启动时建好两个容器；重复调用无副作用。 */
export function ensureLiveRegions(): void {
  region(POLITE_ID, "polite");
  region(ASSERTIVE_ID, "assertive");
}

export type AnnounceOptions = {
  /** 关键错误用 assertive（会打断当前朗读）。只给真的需要立刻知道的事。 */
  urgent?: boolean;
};

/**
 * 播报一句话。
 *
 * 相同文本再次播报时先把容器清空、下一帧再写回 —— 否则文本没变，DOM 没有变更，
 * 读屏不会再念一遍（重复点"复制"时用户会以为没反应）。
 */
export function announce(message: string, options: AnnounceOptions = {}): void {
  if (typeof window === "undefined") return;
  const text = String(message ?? "").trim();
  if (!text) return;

  const urgent = options.urgent ?? false;
  const id = urgent ? ASSERTIVE_ID : POLITE_ID;
  const el = region(id, urgent ? "assertive" : "polite");
  if (!el) return;

  const previous = pending.get(id);
  if (previous !== undefined) window.clearTimeout(previous);

  el.textContent = "";
  pending.set(
    id,
    window.setTimeout(() => {
      pending.delete(id);
      el.textContent = text;
    }, 60),
  );
}
