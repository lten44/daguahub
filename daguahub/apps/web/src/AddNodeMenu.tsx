import { useMemo, useState } from "react";
import {
  AudioLines,
  Image as ImageIcon,
  Layers,
  Music2,
  Pencil,
  Search,
  Type,
  Upload,
  Video,
  Wand2,
} from "lucide-react";
import type { NodeKind } from "./types";
import { usePopoverMenu } from "./ui/usePopoverMenu";

interface Props {
  x: number;
  y: number;
  onSelect: (kind: NodeKind) => void;
  onUpload: () => void;
  onClose: () => void;
}

const ITEMS: {
  kind: NodeKind;
  label: string;
  hint: string;
  icon: typeof ImageIcon;
  color: string;
  section: string;
}[] = [
  {
    kind: "generation-image",
    label: "图片生成",
    hint: "Qwen 2.1",
    icon: Wand2,
    color: "text-cyan-300",
    section: "生成",
  },
  {
    kind: "generation-edit",
    label: "图片编辑",
    hint: "Qwen Edit · 参考图",
    icon: Pencil,
    color: "text-fuchsia-300",
    section: "生成",
  },
  {
    kind: "generation-video",
    label: "视频生成",
    hint: "H3 · 文生 / 首帧",
    icon: Video,
    color: "text-violet-300",
    section: "生成",
  },
  {
    kind: "generation-video-ref",
    label: "全能参考",
    hint: "H3 · 图 / 视频 / 音频",
    icon: Layers,
    color: "text-sky-300",
    section: "生成",
  },
  {
    kind: "generation-music",
    label: "音乐生成",
    hint: "YuE2 · 风格 + 歌词",
    icon: Music2,
    color: "text-emerald-300",
    section: "生成",
  },
  {
    kind: "text",
    label: "文本",
    hint: "提示词 / 剧本",
    icon: Type,
    color: "text-zinc-300",
    section: "生成",
  },
  {
    kind: "image",
    label: "图片素材",
    hint: "上传图片",
    icon: ImageIcon,
    color: "text-emerald-300",
    section: "素材",
  },
  {
    kind: "video",
    label: "视频素材",
    hint: "上传视频",
    icon: Video,
    color: "text-amber-300",
    section: "素材",
  },
  {
    kind: "audio",
    label: "音频素材",
    hint: "上传音频",
    icon: AudioLines,
    color: "text-rose-300",
    section: "素材",
  },
];

export function AddNodeMenu({ x, y, onSelect, onUpload, onClose }: Props) {
  const [query, setQuery] = useState("");
  // 面板是原生 popover：进入 top layer、点外部与 Esc 由浏览器关。
  // 焦点交给搜索框 —— 必须等 showPopover() 之后聚焦，关闭态的面板是 display:none。
  const ref = usePopoverMenu<HTMLDivElement>({ x, y, width: 252, height: 430, onClose, focusSelector: "input" });
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return ITEMS;
    return ITEMS.filter(
      (item) =>
        item.label.toLowerCase().includes(q) ||
        item.hint.toLowerCase().includes(q),
    );
  }, [query]);
  const sections = ["生成", "素材"].filter((section) =>
    filtered.some((item) => item.section === section),
  );

  return (
    <div
      ref={ref}
      popover="auto"
      className="dg-popover-menu add-menu w-[252px] overflow-hidden rounded-xl border border-white/10 bg-[#242424]/98 p-1.5 shadow-2xl backdrop-blur"
    >
      <search className="add-menu-search" aria-label="搜索节点">
        <Search size={14} />
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="搜索节点名称"
          aria-label="搜索节点名称"
          spellCheck={false}
          autoCorrect="off"
          autoCapitalize="off"
          enterKeyHint="search"
        />
      </search>

        {sections.map((section) => (
          <div key={section} className="pt-1">
            <div className="add-menu-section">{section}</div>
            {filtered
              .filter((item) => item.section === section)
              .map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.kind}
                    type="button"
                    className="add-menu-item"
                    onClick={() => {
                      onSelect(item.kind);
                      onClose();
                    }}
                  >
                    <Icon size={14} className={item.color} />
                    <span className="min-w-0 flex-1">
                      <span className="block text-[0.75rem] text-zinc-200">{item.label}</span>
                      <span className="block text-[0.5625rem] text-zinc-500">{item.hint}</span>
                    </span>
                  </button>
                );
              })}
          </div>
        ))}

        {(!query || "上传".includes(query)) && (
          <div className="mt-1 border-t border-white/8 pt-1">
            <div className="add-menu-section">添加资源</div>
            <button
              type="button"
              className="add-menu-item"
              onClick={() => {
                onUpload();
                onClose();
              }}
            >
              <Upload size={14} className="text-zinc-300" />
              <span className="text-[0.75rem] text-zinc-200">上传文件</span>
            </button>
          </div>
        )}
        {!filtered.length && !("上传".includes(query)) && (
          <div className="px-2 py-6 text-center text-[0.625rem] text-zinc-500">没有匹配项</div>
        )}
    </div>
  );
}
