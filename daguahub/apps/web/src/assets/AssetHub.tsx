import { useState } from "react";
import type { AssetCardSummary, AssetKind } from "@daguahub/core";
import * as TabsPrimitive from "@radix-ui/react-tabs";
import { Plus, Search, UserRound, Mountain, Package, Image as ImageIcon, LayoutGrid } from "lucide-react";
import { WorkspacePage } from "../WorkspacePage";
import { SafeImg } from "../ui/SafeImg";
import { useAssetCards } from "./useAssetCards";
import { AssetCardView } from "./AssetCardView";
import "../styles/asset-hub.css";

const KINDS: { id: AssetKind | "all"; label: string; icon: typeof UserRound }[] = [
  { id: "all", label: "全部", icon: LayoutGrid },
  { id: "character", label: "人物", icon: UserRound },
  { id: "scene", label: "场景", icon: Mountain },
  { id: "prop", label: "道具", icon: Package },
  { id: "other", label: "其它", icon: ImageIcon },
];

const KIND_LABEL: Record<string, string> = { character: "人物", scene: "场景", prop: "道具", other: "其它" };

/**
 * 资产中枢：人物卡 / 场景卡 / 道具卡的唯一入口。
 * 这里只管「卡与槽位」，出图交给生成面板（复用同一条任务队列与显存守卫）。
 */
export function AssetHub({ onClose }: { onClose: () => void }) {
  const { kind, setKind, keyword, setKeyword, cards, loading, error, refresh, active, setActive, create, open, remove } = useAssetCards();
  const [creating, setCreating] = useState(false);
  const [draftName, setDraftName] = useState("");
  const newKind: AssetKind = kind === "all" ? "character" : kind;

  const submitCreate = async () => {
    const name = draftName.trim();
    if (!name) return;
    await create({ kind: newKind, name });
    setDraftName("");
    setCreating(false);
  };

  const renderCard = (card: AssetCardSummary) => (
    <button
      key={card.id}
      type="button"
      className={`ah-card${active?.id === card.id ? " is-active" : ""}`}
      onClick={() => void open(card.id)}
      aria-label={`打开${card.name}`}
    >
      <span className="ah-card-cover">
        {card.coverUrl ? (
          <SafeImg src={card.coverUrl} alt="" loading="lazy" />
        ) : (
          <span className="ah-card-empty">{KIND_LABEL[card.kind] ?? "素材"}</span>
        )}
      </span>
      <span className="ah-card-meta">
        <strong>{card.name}</strong>
        <small>{card.filledCount}/{card.slotCount} 视图 · {KIND_LABEL[card.kind] ?? card.kind}</small>
      </span>
    </button>
  );

  return (
    <WorkspacePage title="资产中枢" subtitle="人物卡 · 场景卡 · 道具卡：一次定妆，全片复用" onClose={onClose}>
      <div className="ah-layout">
        <div className="ah-main">
          <div className="ah-toolbar">
            <TabsPrimitive.Root value={kind} onValueChange={value => setKind(value as AssetKind | "all")}>
              <TabsPrimitive.List className="ah-tabs" aria-label="资产类型">
                {KINDS.map(item => (
                  <TabsPrimitive.Trigger
                    key={item.id}
                    value={item.id}
                    className={kind === item.id ? "is-active" : ""}
                  >
                    <item.icon size={16} aria-hidden="true" /> {item.label}
                  </TabsPrimitive.Trigger>
                ))}
              </TabsPrimitive.List>
            </TabsPrimitive.Root>
            <label className="ah-search">
              <Search size={14} aria-hidden="true" />
              <input value={keyword} onChange={event => setKeyword(event.target.value)} placeholder="搜索名称" aria-label="搜索资产" />
            </label>
            <button type="button" className="ah-new" onClick={() => setCreating(v => !v)}>
              <Plus size={16} aria-hidden="true" /> 新建{KIND_LABEL[newKind]}
            </button>
          </div>

          {creating && (
            <div className="ah-create">
              <input
                autoFocus
                value={draftName}
                onChange={event => setDraftName(event.target.value)}
                onKeyDown={event => {
                  if (event.key === "Enter") void submitCreate();
                  if (event.key === "Escape") setCreating(false);
                }}
                placeholder={newKind === "character" ? "新人物名，如：薛莎" : newKind === "scene" ? "新场景名，如：总裁办公室" : "新道具名，如：旧怀表"}
                aria-label="新卡名称"
              />
              <button type="button" onClick={() => void submitCreate()}>创建</button>
            </div>
          )}

          {error && <p className="ah-error">{error}</p>}
          {loading && <p className="ah-muted">载入中…</p>}
          {!loading && cards.length === 0 && (
            <p className="ah-muted">这个分类还没有卡。点「新建」开始；生成面板出图后也可以一键存成资产卡。</p>
          )}
          <div className="ah-grid">{cards.map(renderCard)}</div>
        </div>

        {active && (
          <AssetCardView
            card={active}
            onChanged={next => { setActive(next); void refresh(); }}
            onDeleted={() => { void remove(active.id); }}
          />
        )}
      </div>
    </WorkspacePage>
  );
}
