import { useCallback, useEffect, useRef, useState } from "react";
import type { AssetCard, AssetCardSummary, AssetKind } from "@daguahub/core";
import {
  createAssetCard,
  deleteAssetCard,
  fetchAssetCard,
  fetchAssetCards,
  updateAssetCard,
} from "../api";

/**
 * 资产中枢的数据钩子：列表、筛选、增删改与「打开一张卡」。
 * 为什么不放进画布状态：资产是跨视图共用的「一本账」，属于服务端资源，
 * 塞进某个画布的节点 data 会让导演台/剪辑台读不到，也会挤占画布 8MB 预算。
 */
export function useAssetCards() {
  const [kind, setKind] = useState<AssetKind | "all">("all");
  const [keyword, setKeyword] = useState("");
  const [cards, setCards] = useState<AssetCardSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [active, setActive] = useState<AssetCard | null>(null);
  const requestId = useRef(0);

  const refresh = useCallback(async () => {
    const seq = ++requestId.current;
    setLoading(true);
    setError("");
    try {
      const data = await fetchAssetCards({ kind: kind === "all" ? undefined : kind, q: keyword.trim() || undefined });
      if (seq === requestId.current) setCards(data.cards);
    } catch (err) {
      if (seq === requestId.current) setError(err instanceof Error ? err.message : String(err));
    } finally {
      if (seq === requestId.current) setLoading(false);
    }
  }, [kind, keyword]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const create = useCallback(
    async (payload: { kind: AssetKind; name: string; note?: string }) => {
      const { card } = await createAssetCard(payload);
      await refresh();
      setActive(card);
      return card;
    },
    [refresh],
  );

  const open = useCallback(async (id: string) => {
    const { card } = await fetchAssetCard(id);
    setActive(card);
    return card;
  }, []);

  const save = useCallback(
    async (id: string, patch: Parameters<typeof updateAssetCard>[1]) => {
      const { card } = await updateAssetCard(id, patch);
      setActive(card);
      await refresh();
      return card;
    },
    [refresh],
  );

  const remove = useCallback(
    async (id: string) => {
      await deleteAssetCard(id);
      setActive(current => (current?.id === id ? null : current));
      await refresh();
    },
    [refresh],
  );

  return { kind, setKind, keyword, setKeyword, cards, loading, error, refresh, active, setActive, create, open, save, remove };
}
