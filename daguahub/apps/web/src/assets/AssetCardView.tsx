import { useState } from "react";
import type { AssetCard } from "@daguahub/core";
import { Trash2, Wand2, GitBranch, Sparkles } from "lucide-react";
import { SlotGrid } from "./SlotGrid";
import { LineageDrawer } from "./LineageDrawer";
import { useAssetFill } from "./useAssetFill";
import { updateAssetCard, deleteAssetCard, fetchAssetFill, type AssetFillPlanItem } from "../api";

const KIND_LABEL: Record<string, string> = { character: "人物卡", scene: "场景卡", prop: "道具卡", other: "素材卡" };

/**
 * 单张资产卡详情：改名字/备注/音色、维护槽位、看补齐计划、看溯源。
 * 所有写入都带 revision，别的窗口先改过就 409，避免互相覆盖。
 */
export function AssetCardView({
  card,
  onChanged,
  onDeleted,
}: {
  card: AssetCard;
  onChanged: (card: AssetCard) => void;
  onDeleted: () => void;
}) {
  const [name, setName] = useState(card.name);
  const [note, setNote] = useState(card.note ?? "");
  const [plan, setPlan] = useState<AssetFillPlanItem[] | null>(null);
  const [showLineage, setShowLineage] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const fill = useAssetFill(onChanged);
  const filling = fill.progress.status === "running";

  const saveMeta = async () => {
    setBusy(true);
    setError("");
    try {
      const { card: next } = await updateAssetCard(card.id, { name: name.trim() || card.name, note, revision: card.revision });
      onChanged(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const planFill = async () => {
    setBusy(true);
    setError("");
    try {
      const data = await fetchAssetFill(card.id);
      setPlan(data.plan);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    setBusy(true);
    setError("");
    try {
      await deleteAssetCard(card.id);
      onDeleted();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="ah-detail" aria-label={`${card.name}详情`}>
      <header className="ah-detail-head">
        <div>
          <span className="ah-kind">{KIND_LABEL[card.kind] ?? card.kind}</span>
          <input
            className="ah-name-input"
            value={name}
            aria-label="卡片名称"
            onChange={event => setName(event.target.value)}
            onBlur={() => void saveMeta()}
          />
        </div>
        <div className="ah-detail-actions">
          <button type="button" onClick={() => setShowLineage(v => !v)} aria-pressed={showLineage}>
            <GitBranch size={14} aria-hidden="true" /> 溯源
          </button>
          <button type="button" onClick={() => void planFill()} disabled={busy || filling}>
            <Wand2 size={14} aria-hidden="true" /> 补齐计划
          </button>
          <button type="button" className="ah-primary" onClick={() => void fill.run(card)} disabled={busy || filling}>
            <Sparkles size={14} aria-hidden="true" /> {filling ? `补齐中 ${fill.progress.done}/${fill.progress.total}` : "一键补齐出图"}
          </button>
          <button type="button" className="ah-danger" onClick={() => void remove()} disabled={busy} aria-label="删除这张卡">
            <Trash2 size={14} aria-hidden="true" /> 删除
          </button>
        </div>
      </header>

      {error && <p className="ah-error">{error}</p>}

      {fill.progress.status !== "idle" && (
        <p className={fill.progress.status === "failed" ? "ah-error" : "ah-muted"} role="status">
          {fill.progress.status === "running" &&
            `正在补齐 ${fill.progress.done}/${fill.progress.total}${fill.progress.currentSlot ? ` · ${fill.progress.currentSlot}` : ""}…`}
          {fill.progress.status === "done" &&
            (fill.progress.total === 0 ? "所有槽位都有图了。" : `补齐完成：${fill.progress.done}/${fill.progress.total} 个槽位`)}
          {fill.progress.status === "failed" && `补齐中断：${fill.progress.error}`}
        </p>
      )}

      <label className="ah-note-field">
        备注 / 设定
        <textarea
          value={note}
          rows={2}
          placeholder="外貌、服装、性格、场景氛围…会拼进生成提示词"
          onChange={event => setNote(event.target.value)}
          onBlur={() => void saveMeta()}
        />
      </label>

      <SlotGrid card={card} onChanged={onChanged} />

      {plan && (
        <div className="ah-plan">
          <h3>补齐计划（{plan.length} 个槽位）</h3>
          {plan.length === 0 ? (
            <p className="ah-muted">所有槽位都有图了。</p>
          ) : (
            <ol>
              {plan.map(item => (
                <li key={item.slotKey}>
                  <strong>{item.label}</strong>
                  <code>{item.prompt}</code>
                  {item.referenceUrl ? <span className="ah-muted">参考：已有主图</span> : <span className="ah-muted">无参考图（文生图）</span>}
                </li>
              ))}
            </ol>
          )}
          <p className="ah-muted">「一键补齐出图」会按这份清单逐个槽位出图并自动登记回来（串行执行，复用同一任务队列与显存守卫）。</p>
        </div>
      )}

      {showLineage && <LineageDrawer cardId={card.id} />}
    </section>
  );
}
