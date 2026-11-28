import { useEffect, useRef } from "react";

/**
 * 把「坐标驱动的浮层菜单」挂到原生 Popover API 上。
 *
 * 收益：面板进入 top layer（不会被画布/容器的 overflow 或 transform 裁切）、
 * 由浏览器负责 light-dismiss（点外部、Esc），焦点顺序与 inert 行为也随之正确。
 * 位置仍由这里按传入的坐标 + clamp 写内联 left/top —— 本机 Chromium 130 还没有
 * CSS Anchor Positioning，锚点定位不能作为基线。
 *
 * Popover 不可用时退回「绝对定位 + document 监听」，菜单仍然能用。
 */
export interface PopoverMenuOptions {
  /** 期望的视口坐标（鼠标位置或触发按钮的矩形）。 */
  x: number;
  y: number;
  /** 面板尺寸，用来把面板夹在视口内。 */
  width: number;
  height: number;
  onClose: () => void;
  /** 打开后要聚焦的元素选择器（例如搜索框）。 */
  focusSelector?: string;
  /**
   * 是否处于打开状态，默认 true（菜单挂载即打开）。
   * 由父组件按需开关的场景（例如下拉选择器）传自己的 open 状态：
   * 面板卸载后重新挂载时依赖会变，effect 才会重新 showPopover。
   */
  active?: boolean;
}

const MARGIN = 8;

export function usePopoverMenu<T extends HTMLElement>(options: PopoverMenuOptions) {
  const { x, y, width, height, onClose, focusSelector, active = true } = options;
  const ref = useRef<T>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  /** 打开前的焦点元素，light-dismiss 后要还给它。 */
  const restoreRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!active) return;
    const panel = ref.current;
    if (!panel) return;

    const place = () => {
      const left = Math.min(Math.max(MARGIN, x), Math.max(MARGIN, window.innerWidth - width - MARGIN));
      const top = Math.min(Math.max(MARGIN, y), Math.max(MARGIN, window.innerHeight - height - MARGIN));
      panel.style.left = `${Math.round(left)}px`;
      panel.style.top = `${Math.round(top)}px`;
    };

    place();
    window.addEventListener("resize", place);

    // 不支持 Popover 时的退路：手工显示 + 手工处理点外部与 Esc。
    if (typeof panel.showPopover !== "function") {
      panel.style.display = "block";
      const outside = (event: PointerEvent) => {
        if (!panel.contains(event.target as Node)) closeRef.current();
      };
      const escape = (event: KeyboardEvent) => {
        if (event.key === "Escape") {
          event.preventDefault();
          closeRef.current();
        }
      };
      document.addEventListener("pointerdown", outside, true);
      document.addEventListener("keydown", escape, true);
      if (focusSelector) panel.querySelector<HTMLElement>(focusSelector)?.focus();
      return () => {
        document.removeEventListener("pointerdown", outside, true);
        document.removeEventListener("keydown", escape, true);
        window.removeEventListener("resize", place);
      };
    }

    const onToggle = (event: Event) => {
      // 浏览器关闭（点外部 / Esc）后把状态交回父组件。
      if ((event as ToggleEvent).newState === "closed") {
        // 点外部关闭时浏览器不做的另一半：焦点留在被卸载的面板里，
        // 面板一拆就掉到 body 上，键盘用户下次 Tab 得从文档开头数起。
        // 只在「确实掉到 body」时接管 —— 用户要是真点中了别的可聚焦元素，
        // 不该把它抢回来。先恢复再通知父组件，否则面板卸载后就找不到原元素。
        const back = restoreRef.current;
        if (document.activeElement === document.body && back?.isConnected) {
          back.focus({ preventScroll: true });
        }
        closeRef.current();
      }
    };
    panel.addEventListener("toggle", onToggle);
    restoreRef.current = document.activeElement as HTMLElement | null;
    try {
      panel.showPopover();
    } catch {
      // 已经处于打开状态时再调用会抛错，忽略即可。
    }
    if (focusSelector) panel.querySelector<HTMLElement>(focusSelector)?.focus();

    return () => {
      panel.removeEventListener("toggle", onToggle);
      window.removeEventListener("resize", place);
    };
  }, [x, y, width, height, focusSelector, active]);

  return ref;
}
