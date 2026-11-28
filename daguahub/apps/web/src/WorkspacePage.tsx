import { useId, type ReactNode } from "react";
import { ArrowLeft } from "lucide-react";

export function WorkspacePage({ title, subtitle, onClose, children, className = "", backLabel = "返回画布" }: {
  title: string; subtitle: string; onClose: () => void; children: ReactNode; className?: string; backLabel?: string;
}) {
  const titleId = useId();
  return <section className={`workspace-page ${className}`} aria-labelledby={titleId}>
    <header className="workspace-page-header">
      <div><h1 id={titleId}>{title}</h1><p>{subtitle}</p></div>
      <button type="button" onClick={onClose}><ArrowLeft size={16} />{backLabel}</button>
    </header>
    <div className="workspace-page-body">{children}</div>
  </section>;
}
