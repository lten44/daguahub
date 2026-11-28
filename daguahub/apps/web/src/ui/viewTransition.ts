import { flushSync } from "react-dom";

type ViewTransitionLike = { finished: Promise<void> };
type DocumentWithTransition = Document & {
  startViewTransition?: (callback: () => void) => ViewTransitionLike;
};

export interface ViewTransitionOptions {
  /** 过渡结束后要接住焦点的元素；不给就保持原焦点。 */
  focusSelector?: string | null;
}

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function routeFocus(selector: string | null | undefined) {
  if (!selector) return;
  const target = document.querySelector<HTMLElement>(selector);
  // 目标不可聚焦时补 tabindex="-1"，只让程序聚焦、不进 Tab 序列。
  if (target && target.tabIndex < 0 && !target.hasAttribute("tabindex")) target.tabIndex = -1;
  target?.focus({ preventScroll: true });
}

/**
 * 把一次同文档更新（面板切换、视图替换）包进 View Transition。
 *
 * 指南要点：更新必须在回调里同步落地，所以用 flushSync 把 React 的 state 更新
 * 压进 startViewTransition 的快照窗口；不支持该 API 或用户要求减少动效时直接更新，
 * 行为与原来完全一致。动效结束后必须把焦点送到新视图，否则焦点会留在大幅变形的
 * 布局里，键盘与读屏用户失去上下文。
 */
export function withViewTransition(update: () => void, options: ViewTransitionOptions = {}): void {
  const doc = document as DocumentWithTransition;
  const focusSelector = options.focusSelector ?? null;

  if (typeof doc.startViewTransition !== "function" || prefersReducedMotion()) {
    update();
    routeFocus(focusSelector);
    return;
  }

  let transition: ViewTransitionLike;
  try {
    transition = doc.startViewTransition(() => {
      flushSync(update);
    });
  } catch {
    // 上一次过渡还没结束等边界情况下退回普通更新，不让切换失败。
    update();
    routeFocus(focusSelector);
    return;
  }

  void transition.finished
    .catch(() => undefined)
    .finally(() => routeFocus(focusSelector));
}
