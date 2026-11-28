import type { ReactNode } from "react";

/** 内嵌外壳：创作台把各阶段面板放进同一页时，不再各带一层整页标题与返回按钮。 */
export function EmbedShell({
  children,
}: {
  title?: string;
  subtitle?: string;
  onClose?: () => void;
  children: ReactNode;
}) {
  return <div className="dg-embed">{children}</div>;
}