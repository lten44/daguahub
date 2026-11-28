import { useMemo, useRef, useState } from "react";
import { AudioLines, FileText, Image as ImageIcon, Video } from "lucide-react";
import { isImeComposing } from "./lib/enterKey";
import { SafeImg } from "./ui/SafeImg";

export type MentionKind = "image" | "video" | "audio" | "text";

export interface MentionItem {
  nodeId: string;
  kind: MentionKind;
  label: string;
  title: string;
  previewUrl?: string;
  connected: boolean;
}

interface Props {
  value: string;
  onChange: (value: string) => void;
  references: MentionItem[];
  onPick: (item: MentionItem) => void;
  placeholder?: string;
  rows?: number;
}

function kindIcon(kind: MentionKind) {
  if (kind === "image") return ImageIcon;
  if (kind === "video") return Video;
  if (kind === "audio") return AudioLines;
  return FileText;
}

export function MentionTextarea({
  value,
  onChange,
  references,
  onPick,
  placeholder,
  rows = 3,
}: Props) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [mention, setMention] = useState<{ start: number; query: string } | null>(
    null,
  );
  const [activeIndex, setActiveIndex] = useState(0);

  const candidates = useMemo(() => {
    if (!mention) return [];
    const query = mention.query.trim().toLowerCase();
    return references
      .filter((item) => {
        if (!query) return true;
        return `${item.label} ${item.title} ${item.kind}`
          .toLowerCase()
          .includes(query);
      })
      .slice(0, 8);
  }, [mention, references]);

  const updateMention = (next: string, caret: number) => {
    const before = next.slice(0, caret);
    const match = /(?:^|\s)@([^\s@]*)$/.exec(before);
    if (!match) {
      setMention(null);
      return;
    }
    setMention({ start: before.lastIndexOf("@"), query: match[1] });
    setActiveIndex(0);
  };

  const pick = (item: MentionItem) => {
    if (!mention) return;
    const token = `@${item.label} `;
    const caret = mention.start + token.length;
    const next = `${value.slice(0, mention.start)}${token}${value.slice(mention.start + mention.query.length + 1)}`;
    onChange(next);
    onPick(item);
    setMention(null);
    window.requestAnimationFrame(() => {
      textareaRef.current?.focus();
      textareaRef.current?.setSelectionRange(caret, caret);
    });
  };

  return (
    <div className="mention-wrap">
      <textarea
        ref={textareaRef}
        className="nodrag composer-textarea"
        value={value}
        rows={rows}
        placeholder={placeholder}
        onChange={(event) => {
          const next = event.target.value;
          onChange(next);
          updateMention(next, event.target.selectionStart ?? next.length);
        }}
        onClick={(event) =>
          updateMention(value, event.currentTarget.selectionStart ?? value.length)
        }
        onKeyDown={(event) => {
          if (!mention || !candidates.length) return;
          if (event.key === "ArrowDown") {
            event.preventDefault();
            setActiveIndex((index) => (index + 1) % candidates.length);
          } else if (event.key === "ArrowUp") {
            event.preventDefault();
            setActiveIndex(
              (index) => (index - 1 + candidates.length) % candidates.length,
            );
          } else if (event.key === "Enter") {
            if (isImeComposing(event)) return;
            event.preventDefault();
            pick(candidates[activeIndex]);
          } else if (event.key === "Escape") {
            setMention(null);
          }
        }}
        onBlur={() => window.setTimeout(() => setMention(null), 120)}
      />
      {mention && candidates.length > 0 && (
        <div
          className="mention-menu"
          onMouseDown={(event) => event.preventDefault()}
        >
          <div className="mention-menu-head">引用画布素材</div>
          {candidates.map((item, index) => {
            const Icon = kindIcon(item.kind);
            return (
              <button
                key={`${item.nodeId}-${item.label}`}
                type="button"
                className={`mention-item ${index === activeIndex ? "is-active" : ""}`}
                onMouseEnter={() => setActiveIndex(index)}
                onClick={() => pick(item)}
              >
                <span className="mention-thumb">
                  {item.previewUrl && item.kind === "image" ? (
                    <SafeImg src={item.previewUrl} width={28} height={28} />
                  ) : item.previewUrl && item.kind === "video" ? (
                    <video src={item.previewUrl} muted width={28} height={28} />
                  ) : (
                    <Icon size={14} />
                  )}
                </span>
                <span className="min-w-0 flex-1 text-left">
                  <span className="mention-label">{item.label}</span>
                  <span className="mention-title">{item.title}</span>
                </span>
                {item.connected ? (
                  <span className="mention-state">已连接</span>
                ) : (
                  <span className="mention-state">连接并引用</span>
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
