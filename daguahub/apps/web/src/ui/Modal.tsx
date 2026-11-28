import { useEffect, useRef, type ReactNode } from "react";

/**
 * 原生 <dialog> 模态外壳。
 *
 * 遵循 modern-web-guidance 的 dialog / light-dismiss-a-dialog /
 * prevent-page-scroll-under-modal-dialog 三条指南：
 * - 只用 showModal()，不手写 role="dialog"、aria-modal、焦点陷阱、Esc 处理；
 * - closedby 由浏览器处理外部点击，Safari 不支持时用 pointerdown+pointerup 双端判定兜底；
 * - 滚动穿透靠 dialog:modal 与 ::backdrop 的 overscroll-behavior（见 styles.css），
 *   不动 html/body 的 overflow；
 * - close 事件里读 returnValue 后立即重置，'' 表示「未做选择就关了」。
 */
export type ModalProps = {
  open: boolean;
  onClose: () => void;
  /** 无障碍名称：优先用 aria-labelledby（指向内部标题），退而用 aria-label。 */
  labelledBy?: string;
  label?: string;
  /** 加在 <dialog> 上的类名，用来控制尺寸与布局。 */
  className?: string;
  /** 默认允许点背板关闭（closedby="any"）；需要强制做选择时传 false。 */
  closeOnBackdrop?: boolean;
  /** 传 false 时 Esc 与背板都不关闭（例如正在跑批量处理）。 */
  canClose?: boolean;
  /**
   * 内容就绪信号：值变化时如果焦点已经跑出对话框（典型场景是打开瞬间所有按钮都是
   * disabled，浏览器把焦点踢回 body），就把焦点收回第一个可用控件。
   */
  autofocusKey?: unknown;
  children: ReactNode;
};

type DialogWithClosedBy = HTMLDialogElement & { closedBy?: string };

/**
 * 把焦点放进对话框：优先 [data-autofocus]，其次第一个可用控件，再没有办法就聚焦对话框
 * 自身（tabindex=-1），否则焦点会落回 body、Tab 键直接跑到对话框外。
 */
function focusFirstInside(dialog: HTMLDialogElement, allowDialogFallback: boolean) {
  const target =
    dialog.querySelector<HTMLElement>("[data-autofocus]:not([disabled])") ??
    dialog.querySelector<HTMLElement>(
      "button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex='-1'])",
    );
  if (target) {
    target.focus();
    return;
  }
  if (!allowDialogFallback) return;
  if (dialog.tabIndex < 0) dialog.tabIndex = -1;
  dialog.focus();
}

export function Modal({
  open,
  onClose,
  labelledBy,
  label,
  className,
  closeOnBackdrop = true,
  canClose = true,
  autofocusKey,
  children,
}: ModalProps) {
  const ref = useRef<HTMLDialogElement | null>(null);
  const pointerInside = useRef(false);
  // 打开前焦点在哪。close 事件里原生会把焦点还给它 —— 但只在焦点还在文档里时。
  // 点对话框内部的「关闭」按钮时，按钮本身随对话框一起卸载，浏览器无从归还，
  // 焦点就掉到 body 上，键盘用户下次 Tab 得从文档开头数起。
  const restoreRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const dialog = ref.current as DialogWithClosedBy | null;
    if (!dialog) return;
    if (open) {
      if (!dialog.open) {
        const previous = document.activeElement;
        restoreRef.current = previous instanceof HTMLElement ? previous : null;
        try {
          dialog.showModal();
        } catch {
          // showModal 在元素未连接时会抛错，退化成普通显示
          dialog.setAttribute("open", "");
        }
      }
      focusFirstInside(dialog, true);
    } else if (dialog.open) {
      dialog.close("");
    }
  }, [open]);

  // 组件被直接卸载时的兜底：调用方普遍写成 {open && <Modal/>}，点对话框内部的
  // 「关闭」按钮走的是父组件的 setState，dialog.close() 根本没被调用，close 事件
  // 也就不会来 —— 上面那条归还逻辑失效，焦点掉在 body 上。
  // 卸载提交之后才跑到这里，所以查的是「此刻焦点是不是真的没了」。
  useEffect(() => {
    if (!open) return;
    return () => {
      const back = restoreRef.current;
      if ((document.activeElement === document.body || document.activeElement === null) && back?.isConnected) {
        back.focus({ preventScroll: true });
      }
    };
  }, [open]);

  // 打开瞬间内容可能全是 disabled（按钮在等数据），浏览器会把焦点踢回 body。
  // 内容就绪后把焦点收回对话框里，避免 Tab 直奔页面顶部。
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog?.open) return;
    if (dialog.contains(document.activeElement)) return;
    focusFirstInside(dialog, false);
  }, [autofocusKey]);

  useEffect(() => {
    const dialog = ref.current as DialogWithClosedBy | null;
    if (!dialog || typeof dialog.showModal !== "function") return;
    // 浏览器不支持 closedby 时自己做外部点击判定。
    if ("closedBy" in HTMLDialogElement.prototype) return;

    const onPointerDown = (event: PointerEvent) => {
      const rect = dialog.getBoundingClientRect();
      pointerInside.current =
        event.clientX >= rect.left &&
        event.clientX <= rect.right &&
        event.clientY >= rect.top &&
        event.clientY <= rect.bottom;
    };
    const onPointerUp = (event: PointerEvent) => {
      if (!dialog.open || !closeOnBackdrop || !canClose) return;
      const rect = dialog.getBoundingClientRect();
      const outside =
        event.clientX < rect.left ||
        event.clientX > rect.right ||
        event.clientY < rect.top ||
        event.clientY > rect.bottom;
      // 两端都在框外才算「点背板」：dialog 自身的 padding 也是 target，不能只看 event.target。
      if (outside && !pointerInside.current) dialog.close("cancel");
    };

    dialog.addEventListener("pointerdown", onPointerDown);
    dialog.addEventListener("pointerup", onPointerUp);
    return () => {
      dialog.removeEventListener("pointerdown", onPointerDown);
      dialog.removeEventListener("pointerup", onPointerUp);
    };
  }, [canClose, closeOnBackdrop]);

  return (
    <dialog
      ref={ref}
      className={className}
      aria-labelledby={labelledBy}
      aria-label={labelledBy ? undefined : label}
      onClose={() => {
        const dialog = ref.current;
        if (dialog) dialog.returnValue = "";
        // 原生会自己还焦点，只在「确实掉到 body」时接管 —— 用户要是从对话框里
        // 跳到别处（比如点列表项打开另一块画布），不该把它抢回来。
        // 必须在 onClose 之前判断：onClose 可能把整个对话框从树上摘掉。
        const back = restoreRef.current;
        const lost = document.activeElement === document.body || document.activeElement === null;
        onClose();
        if (lost && back?.isConnected) back.focus({ preventScroll: true });
      }}
      onCancel={(event) => {
        // Esc：正在跑批量处理时不允许中途关掉。
        if (!canClose) event.preventDefault();
      }}
      {...(closeOnBackdrop && canClose ? ({ closedby: "any" } as Record<string, string>) : {})}
    >
      {children}
    </dialog>
  );
}

/** 标准「标题 + 内容 + 底部按钮」的卡片式模态，供大部分编辑类对话框复用。 */
export function ModalCard({
  title,
  description,
  footer,
  children,
  titleId = "dg-modal-title",
  className,
}: {
  title: string;
  description?: string;
  footer?: ReactNode;
  children?: ReactNode;
  titleId?: string;
  className?: string;
}) {
  return (
    <div className={`dg-modal${className ? ` ${className}` : ""}`}>
      <header className="dg-modal-head">
        <h2 id={titleId} className="dg-modal-title">
          {title}
        </h2>
        {description ? <p className="dg-modal-desc">{description}</p> : null}
      </header>
      {children ? <div className="dg-modal-body">{children}</div> : null}
      {footer ? <footer className="dg-modal-foot">{footer}</footer> : null}
    </div>
  );
}
