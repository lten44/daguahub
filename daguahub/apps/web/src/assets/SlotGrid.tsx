import { useRef, useState } from "react";
import type { AssetCard, AssetSlot } from "@daguahub/core";
import { Lock, LockOpen, ImagePlus, Star, History } from "lucide-react";
import { SafeImg } from "../ui/SafeImg";
import { registerAssetView, updateAssetCard, uploadAssetImage } from "../api";

/**
 * 槽位九宫格：一张卡的全部视角。缺图的槽直接给入口，已锁的槽禁止覆盖。
 * 交互 → 状态 → 后端：
 *  - 上传：POST /api/assets/upload 拿 URL → POST /casts/:id/views 登记
 *  - 锁定/解锁：PUT /casts/:id（slots）→ 防止生成覆盖定妆图
 *  - 设为封面：PUT /casts/:id（coverSlot）
 */
export function SlotGrid({ card, onChanged }: { card: AssetCard; onChanged: (card: AssetCard) => void }) {
  const [busySlot, setBusySlot] = useState("");
  const [error, setError] = useState("");
  const inputs = useRef<Record<string, HTMLInputElement | null>>({});

  const run = async (slotKey: string, task: () => Promise<AssetCard>) => {
    setBusySlot(slotKey);
    setError("");
    try {
      onChanged(await task());
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusySlot("");
    }
  };

  const toggleLock = (slot: AssetSlot) =>
    run(slot.key, async () => {
      const slots = card.slots.map(item =>
        item.key === slot.key ? { ...item, status: (slot.status === "locked" ? "draft" : "locked") as AssetSlot["status"] } : item,
      );
      const { card: next } = await updateAssetCard(card.id, { slots, revision: card.revision });
      return next;
    });

  const setCover = (slot: AssetSlot) =>
    run(slot.key, async () => {
      const { card: next } = await updateAssetCard(card.id, { coverSlot: slot.key, revision: card.revision });
      return next;
    });

  const upload = (slot: AssetSlot, file: File | null) => {
    if (!file) return;
    void run(slot.key, async () => {
      const uploaded = await uploadAssetImage(file);
      const { card: next } = await registerAssetView(card.id, { slotKey: slot.key, url: uploaded.url, prompt: slot.prompt });
      return next;
    });
  };

  return (
    <div className="ah-slots">
      {error && <p className="ah-error">{error}</p>}
      {card.slots.map(slot => {
        const isCover = card.coverSlot === slot.key;
        const busy = busySlot === slot.key;
        return (
          <figure key={slot.key} className={`ah-slot${slot.url ? " is-filled" : ""}`}>
            <div className="ah-slot-thumb">
              {slot.url ? (
                <SafeImg src={slot.url} alt={`${card.name}·${slot.label}`} loading="lazy" className="ah-slot-img" />
              ) : (
                <button type="button" className="ah-slot-add" aria-label={`上传${slot.label}`} onClick={() => inputs.current[slot.key]?.click()} disabled={busy}>
                  <ImagePlus size={18} aria-hidden="true" />
                  <span>上传{slot.label}</span>
                </button>
              )}
              {slot.status === "locked" && <em className="ah-slot-badge">已锁</em>}
              {isCover && <em className="ah-slot-badge ah-cover-badge">封面</em>}
            </div>
            <figcaption>
              <strong>{slot.label}</strong>
              <span className="ah-slot-actions">
                {slot.url && !isCover && (
                  <button type="button" title="设为封面" aria-label={`把${slot.label}设为封面`} onClick={() => void setCover(slot)} disabled={busy}>
                    <Star size={12} aria-hidden="true" />
                  </button>
                )}
                <button
                  type="button"
                  title={slot.status === "locked" ? "解锁" : "锁定"}
                  aria-label={`${slot.status === "locked" ? "解锁" : "锁定"}${slot.label}`}
                  onClick={() => void toggleLock(slot)}
                  disabled={busy}
                >
                  {slot.status === "locked" ? <LockOpen size={12} aria-hidden="true" /> : <Lock size={12} aria-hidden="true" />}
                </button>
                {slot.url && (
                  <button type="button" title="换图" aria-label={`替换${slot.label}`} onClick={() => inputs.current[slot.key]?.click()} disabled={busy}>
                    <ImagePlus size={12} aria-hidden="true" />
                  </button>
                )}
                {slot.versions && slot.versions.length > 1 && (
                  <span className="ah-slot-versions" title="历史版本数">
                    <History size={12} aria-hidden="true" />{slot.versions.length}
                  </span>
                )}
              </span>
            </figcaption>
            <input
              ref={node => { inputs.current[slot.key] = node; }}
              type="file"
              accept="image/*"
              hidden
              onChange={event => upload(slot, event.target.files?.[0] ?? null)}
            />
          </figure>
        );
      })}
    </div>
  );
}
