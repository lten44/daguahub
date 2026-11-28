import { useEffect, useRef, useState, type ReactNode } from "react";

type CopyState = "idle" | "copied" | "failed";

export interface CopyButtonProps {
  /** 要复制的文本；传函数时在点击那一刻求值，适合随状态变化的长文本 */
  text: string | (() => string);
  /** 仅图标按钮必须给可访问名；有可见文字时不要传，避免与可见文本不一致 */
  label?: string;
  className?: string;
  children?: ReactNode;
  disabled?: boolean;
}

/** 模块级记录上一条播报：VoiceOver 会跳过与上一条完全相同的消息，重复时补一个不换行空格 */
let lastMessage = "";

function announce(message: string): string {
  if (message === lastMessage) message += "\u00A0";
  lastMessage = message;
  return message;
}

/**
 * 复制按钮（`copy-button` 指南）：
 * - 反馈气泡是 `role="status"` 且放在按钮**外面** —— 按钮的子元素会被当作纯展示内容，里面的 live region 不一定被播报；
 * - 成功/失败都走同一条反馈路径，不只用颜色区分；
 * - 重复点击只重置计时器，不叠加定时器，也不在反馈期间禁用按钮（会丢焦点、误报不可用）。
 */
export function CopyButton({ text, label, className, children, disabled }: CopyButtonProps) {
  const [state, setState] = useState<CopyState>("idle");
  const [message, setMessage] = useState("");
  const timer = useRef<number | null>(null);

  useEffect(() => () => {
    if (timer.current !== null) window.clearTimeout(timer.current);
  }, []);

  const report = (ok: boolean) => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    setState(ok ? "copied" : "failed");
    setMessage(announce(ok ? "已复制" : "复制失败"));
    timer.current = window.setTimeout(() => {
      setState("idle");
      setMessage("");
      timer.current = null;
    }, 2000);
  };

  const copy = async () => {
    let value = "";
    try {
      value = typeof text === "function" ? text() : text;
    } catch {
      report(false);
      return;
    }
    // 取到空文本时也要给反馈：静默 return 会让用户以为按钮坏了。
    if (!value) {
      report(false);
      return;
    }
    try {
      await navigator.clipboard.writeText(value);
      report(true);
    } catch {
      report(false);
    }
  };

  const classes = ["dg-copy-btn", className].filter(Boolean).join(" ");

  return (
    <span className="dg-copy-wrap">
      <button
        type="button"
        className={classes}
        aria-label={label}
        disabled={disabled}
        data-copied={state === "copied" ? "" : undefined}
        data-failed={state === "failed" ? "" : undefined}
        onClick={() => void copy()}
      >
        {children}
        <i className="dg-copy-icon" aria-hidden="true" />
      </button>
      <span className="dg-copy-tip" role="status">
        {message}
      </span>
    </span>
  );
}
