import { useEffect, type RefObject } from "react";

/**
 * 弹出菜单的键盘约定。菜单项用 `role="menuitem"` + `tabIndex={-1}`，
 * 所以整个菜单只有一个 Tab 停靠点（触发器本身），项与项之间靠方向键移动 ——
 * 这正是 menu 模式的收益，不占 Tab 序列、也不会让读屏在十几个项之间逐个念。
 *
 * 打开时焦点留在触发器上（指针点击打开不该抢焦点），按方向键才进菜单。
 * 某个键落在哪一项由「当前焦点是否在项上」推断：不在项上时按 ArrowDown 进第一项。
 */
export function useMenuKeys(
  menuRef: RefObject<HTMLElement | null>,
  open: boolean,
  onClose: () => void,
  triggerRef?: RefObject<HTMLElement | null>,
) {
  useEffect(() => {
    if (!open) return;
    const menu = menuRef.current;
    if (!menu) return;

    const items = () =>
      Array.from(menu.querySelectorAll<HTMLElement>('[role="menuitem"]:not([disabled])'));

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onClose();
        triggerRef?.current?.focus({ preventScroll: true });
        return;
      }
      // 菜单项不占 Tab 序列，Tab 就是「离开菜单」，菜单必须跟着关掉，
      // 否则它会留在屏幕上却再也聚焦不到。
      if (event.key === "Tab") {
        onClose();
        return;
      }
      if (
        event.key !== "ArrowDown" &&
        event.key !== "ArrowUp" &&
        event.key !== "Home" &&
        event.key !== "End"
      ) {
        return;
      }
      const list = items();
      if (!list.length) return;
      event.preventDefault();
      event.stopPropagation();
      const index = list.indexOf(document.activeElement as HTMLElement);
      const next =
        event.key === "Home"
          ? 0
          : event.key === "End"
            ? list.length - 1
            : index < 0
              ? event.key === "ArrowDown"
                ? 0
                : list.length - 1
              : (index + (event.key === "ArrowDown" ? 1 : -1) + list.length) % list.length;
      list[next]?.focus();
    };

    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, [open, onClose, menuRef, triggerRef]);
}

/** 触发器上的方向键：关闭时按下即打开，并把焦点放进第一项或最后一项。 */
export function openOnArrow(
  event: React.KeyboardEvent,
  open: boolean,
  menuRef: RefObject<HTMLElement | null>,
  setOpen: (value: boolean) => void,
) {
  if (open || (event.key !== "ArrowDown" && event.key !== "ArrowUp")) return;
  event.preventDefault();
  setOpen(true);
  // 菜单是条件渲染的，这一帧还不存在，等它挂上再聚焦。
  requestAnimationFrame(() => {
    const list = menuRef.current?.querySelectorAll<HTMLElement>(
      '[role="menuitem"]:not([disabled])',
    );
    if (!list?.length) return;
    list[event.key === "ArrowDown" ? 0 : list.length - 1]?.focus();
  });
}
