import type { AssetSlot } from "@daguahub/core";
import { SafeImg } from "../ui/SafeImg";

/**
 * 槽位历史版本：最近 5 版，供「生成跑歪了回退」。
 * 只读展示，回退动作由调用方通过 PUT /casts/:id（slots）落地，避免这里偷偷改库。
 */
export function SlotVersions({ slot, onPick }: { slot: AssetSlot; onPick?: (url: string) => void }) {
  const versions = slot.versions ?? [];
  if (versions.length <= 1) return null;
  return (
    <div className="ah-versions" role="list" aria-label={`${slot.label}历史版本`}>
      {versions.map(version => (
        <button
          key={`${version.url}-${version.at}`}
          type="button"
          role="listitem"
          className={`ah-version${version.url === slot.url ? " is-current" : ""}`}
          title={new Date(version.at).toLocaleString()}
          onClick={() => onPick?.(version.url)}
          disabled={!onPick}
        >
          <SafeImg src={version.url} alt={`${slot.label} 版本`} loading="lazy" />
        </button>
      ))}
    </div>
  );
}
