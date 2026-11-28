import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";

export interface ConfirmOptions {
  /** 一句话说清要确认什么 */
  title: string;
  /** 补充说明：会丢什么、能不能撤销 */
  body?: string;
  confirmText?: string;
  cancelText?: string;
  /** 破坏性操作：确认按钮走危险色，初始焦点落在「取消」 */
  danger?: boolean;
}

type ConfirmFn = (options: ConfirmOptions) => Promise<boolean>;

type Pending = ConfirmOptions & { resolve: (value: boolean) => void };

/** Provider 之外调用时退回原生 confirm，避免静默失效 */
const fallbackConfirm: ConfirmFn = async options => {
  if (typeof window === "undefined") return false;
  return window.confirm(options.body ? `${options.title}\n\n${options.body}` : options.title);
};

const ConfirmContext = createContext<ConfirmFn>(fallbackConfirm);

export function useConfirm(): ConfirmFn {
  return useContext(ConfirmContext);
}

/**
 * 全局确认框：原生 <dialog> + showModal()。
 * - 焦点约束、Esc、返回焦点、inert 背景都由浏览器提供，这里不手写。
 * - closedby="any" 支持时点外部即关；不支持的浏览器（Chromium < 134 / Safari）
 *   用 pointerdown + pointerup 两端都在框外才关的兜底。
 * - close 事件里读 returnValue 再重置，Esc 关掉（''）一律视为取消。
 */
export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [pending, setPending] = useState<Pending | null>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const settledRef = useRef(true);

  const confirm = useCallback<ConfirmFn>(options => {
    return new Promise<boolean>(resolve => {
      settledRef.current = false;
      setPending({ ...options, resolve });
    });
  }, []);

  // 打开：只在未打开时 showModal()，重复调用会抛错
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || !pending) return;
    if (!dialog.open) {
      try {
        dialog.showModal();
      } catch {
        // 已经有别的模态占着时不强开，直接按取消处理
        setPending(null);
        if (!settledRef.current) {
          settledRef.current = true;
          pending.resolve(false);
        }
        return;
      }
    }
    const target = dialog.querySelector<HTMLElement>("[data-autofocus]");
    target?.focus();
  }, [pending]);

  // 点外部关闭的兜底（closedby 缺失时）。判定用指针坐标，不能用 event.target：
  // dialog 自身的 padding 与子元素间隙也是 dialog 当 target。
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || !pending) return;
    if ("closedBy" in HTMLDialogElement.prototype) return;

    const outside = (event: PointerEvent) => {
      const rect = dialog.getBoundingClientRect();
      return (
        event.clientX < rect.left ||
        event.clientX > rect.right ||
        event.clientY < rect.top ||
        event.clientY > rect.bottom
      );
    };
    let pressedOutside = false;
    const onDown = (event: PointerEvent) => {
      pressedOutside = outside(event);
    };
    const onUp = (event: PointerEvent) => {
      if (pressedOutside && outside(event)) dialog.close("cancel");
      pressedOutside = false;
    };
    dialog.addEventListener("pointerdown", onDown);
    dialog.addEventListener("pointerup", onUp);
    return () => {
      dialog.removeEventListener("pointerdown", onDown);
      dialog.removeEventListener("pointerup", onUp);
    };
  }, [pending]);

  const handleClose = () => {
    const dialog = dialogRef.current;
    const confirmed = dialog?.returnValue === "confirm";
    if (dialog) dialog.returnValue = "";
    const current = pending;
    setPending(null);
    if (!current || settledRef.current) return;
    settledRef.current = true;
    current.resolve(confirmed);
  };

  const tone = pending?.danger === true;

  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      <dialog
        ref={dialogRef}
        className="dg-confirm"
        aria-labelledby="dg-confirm-title"
        onClose={handleClose}
        {...({ closedby: "any" } as Record<string, string>)}
      >
        {pending ? (
          <form method="dialog" className="dg-confirm-form">
            <h2 id="dg-confirm-title" className="dg-confirm-title">
              {pending.title}
            </h2>
            {pending.body ? <p className="dg-confirm-body">{pending.body}</p> : null}
            <div className="dg-confirm-actions">
              <button
                type="submit"
                value="cancel"
                className="dg-confirm-cancel"
                data-autofocus={tone ? "" : undefined}
              >
                {pending.cancelText ?? "取消"}
              </button>
              <button
                type="submit"
                value="confirm"
                className={tone ? "dg-confirm-danger" : "dg-confirm-ok"}
                data-autofocus={tone ? undefined : ""}
              >
                {pending.confirmText ?? "确定"}
              </button>
            </div>
          </form>
        ) : null}
      </dialog>
    </ConfirmContext.Provider>
  );
}
