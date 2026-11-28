import type {
  AssetCard,
  AssetCardSummary,
  AssetKind,
  AssetSlot,
  AssetSlotKey,
  AssetUsage,
  LineageNode,
  LineageNodeKind,
} from "@daguahub/core";
import { apiFetch } from "../apiTransport";
import { describeHttpError } from "./http-error";

async function json<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await apiFetch(url, init);
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(describeHttpError(res.status, text));
  }
  return (await res.json()) as T;
}

function send<T>(url: string, method: string, body?: unknown): Promise<T> {
  return json<T>(url, {
    method,
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

/* ── 资产中枢：人物卡 / 场景卡 / 道具卡 ── */

export function fetchAssetCards(params: { kind?: AssetKind; q?: string } = {}): Promise<{ cards: AssetCardSummary[] }> {
  const query = new URLSearchParams();
  if (params.kind) query.set("kind", params.kind);
  if (params.q) query.set("q", params.q);
  const suffix = query.toString() ? `?${query.toString()}` : "";
  return json(`/api/assets/casts${suffix}`);
}

export function createAssetCard(payload: { kind: AssetKind; name: string; note?: string; tags?: string[] }): Promise<{ card: AssetCard }> {
  return send("/api/assets/casts", "POST", payload);
}

export function fetchAssetCard(id: string): Promise<{ card: AssetCard; usage: AssetUsage }> {
  return json(`/api/assets/casts/${encodeURIComponent(id)}`);
}

export function updateAssetCard(
  id: string,
  patch: Partial<{
    name: string;
    note: string;
    voiceId: string | null;
    coverSlot: AssetSlotKey | null;
    tags: string[];
    slots: AssetSlot[];
    revision: number;
  }>,
): Promise<{ card: AssetCard }> {
  return send(`/api/assets/casts/${encodeURIComponent(id)}`, "PUT", patch);
}

export function deleteAssetCard(id: string): Promise<{ ok: boolean }> {
  return json(`/api/assets/casts/${encodeURIComponent(id)}`, { method: "DELETE" });
}

/** 把一张已经生成好的图登记到某个槽位（真正的出图仍走 /api/generate）。 */
export function registerAssetView(
  id: string,
  payload: { slotKey: AssetSlotKey; url: string; jobId?: string; seed?: number; prompt?: string; status?: "draft" | "approved" | "locked" },
): Promise<{ card: AssetCard }> {
  return send(`/api/assets/casts/${encodeURIComponent(id)}/views`, "POST", payload);
}

export interface AssetFillPlanItem {
  slotKey: AssetSlotKey;
  label: string;
  prompt: string;
  referenceUrl?: string;
}

export function fetchAssetFill(id: string, slots?: AssetSlotKey[]): Promise<{ card: AssetCard; plan: AssetFillPlanItem[]; anchorUrl: string }> {
  return send(`/api/assets/casts/${encodeURIComponent(id)}/fill`, "POST", slots ? { slots } : {});
}

export function fetchAssetUsage(id: string): Promise<{ usage: AssetUsage }> {
  return json(`/api/assets/casts/${encodeURIComponent(id)}/usage`);
}

/** 上传一张本地图片到资产目录，返回可登记的 URL（复用既有 /api/assets/upload）。 */
export async function uploadAssetImage(file: File): Promise<{ url: string; kind: string; fileName: string }> {
  const form = new FormData();
  form.append("file", file);
  return json("/api/assets/upload", { method: "POST", body: form });
}

/* ── 全链路溯源 ── */

export function fetchAssetLineage(key: string): Promise<{ nodes: LineageNode[] }> {
  return json(`/api/assets/lineage?key=${encodeURIComponent(key)}`);
}

export function linkAssetLineage(payload: {
  key: string;
  kind: LineageNodeKind;
  label: string;
  parents?: string[];
  params?: Record<string, unknown>;
  projectId?: string;
}): Promise<{ ok: boolean; nodes: LineageNode[] }> {
  return send("/api/assets/lineage/link", "POST", payload);
}

export function fetchProjectLineage(projectId: string): Promise<{ nodes: LineageNode[] }> {
  return json(`/api/editor/projects/${encodeURIComponent(projectId)}/lineage`);
}
