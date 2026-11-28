import { useEffect } from "react";
import { announce } from "./live";

export type ErrorTextProps = {
  /** 为空的字符串 / null / undefined 时不渲染任何节点。 */
  message: string | null | undefined;
  className?: string;
  /** 关键错误（会打断读屏当前朗读）。普通表单校验、次要提示不要开。 */
  urgent?: boolean;
  /** 关掉播报，只渲染视觉文本（错误已经在别处播报过时用）。 */
  silent?: boolean;
  /** 渲染成什么标签，默认 p。原本是 div 的容器改过来时保持原标签。 */
  as?: "p" | "div";
};

/**
 * 内联错误文本 + 集中播报。
 *
 * 原来写成 `{error && <p role="alert">{error}</p>}`：视觉上对，但 live region 是随错误
 * 条件插入的，读屏读不到。这里把视觉与播报拆开 —— 文本照旧就地渲染，播报交给常驻区域。
 */
export function ErrorText({ message, className, urgent = false, silent = false, as = "p" }: ErrorTextProps) {
  const text = (message ?? "").trim();

  useEffect(() => {
    if (!text || silent) return;
    announce(text, { urgent });
  }, [text, urgent, silent]);

  if (!text) return null;
  const Tag = as;
  return <Tag className={className}>{text}</Tag>;
}
