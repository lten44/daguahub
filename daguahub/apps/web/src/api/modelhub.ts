import type {
  BundleInstallResult,
  BundleModelView,
  BundleTier,
  DownloadItem,
  DownloadStatus,
  ModelAdoptResult,
  ModelBundleView,
  ModelFileEntry,
  ModelInventory,
  ModelRecommendation,
  ModelRecommendResult,
  ModelRoot,
  ModelScanResult,
  ModelVerifyResult,
} from "@daguahub/core";
import { apiFetch } from "../apiTransport";
import { describeHttpError } from "./http-error";

export type {
  BundleInstallResult,
  BundleModelView,
  BundleTier,
  DownloadItem,
  DownloadStatus,
  ModelAdoptResult,
  ModelBundleView,
  ModelFileEntry,
  ModelInventory,
  ModelRecommendation,
  ModelRecommendResult,
  ModelRoot,
  ModelScanResult,
  ModelVerifyResult,
};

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

export function fetchModelRecommendations(): Promise<ModelRecommendResult> {
  return json("/api/model-hub/recommend");
}

export function fetchDownloads(): Promise<{ items: DownloadItem[] }> {
  return json("/api/model-hub/downloads");
}

export function startDownload(payload: { modelId: string; url?: string; targetDir?: string }): Promise<{ item: DownloadItem }> {
  return send("/api/model-hub/downloads", "POST", payload);
}

export function fetchDownload(id: string): Promise<{ item: DownloadItem }> {
  return json(`/api/model-hub/downloads/${encodeURIComponent(id)}`);
}

export function cancelDownload(id: string): Promise<{ item: DownloadItem }> {
  return json(`/api/model-hub/downloads/${encodeURIComponent(id)}`, { method: "DELETE" });
}

export function retryDownload(id: string): Promise<{ item: DownloadItem }> {
  return send(`/api/model-hub/downloads/${encodeURIComponent(id)}/retry`, "POST", {});
}

export function fetchModelRoots(): Promise<{ items: ModelRoot[] }> {
  return json("/api/model-hub/roots");
}

export function addModelRoot(payload: {
  path: string;
  mode?: "read" | "readwrite";
  scanDepth?: number;
}): Promise<{ root: ModelRoot }> {
  return send("/api/model-hub/roots", "POST", payload);
}

export function removeModelRoot(id: string): Promise<{ removed: string; note: string }> {
  return json("/api/model-hub/roots/" + encodeURIComponent(id), { method: "DELETE" });
}

export function scanModelRoots(payload: { rootId?: string; deep?: boolean } = {}): Promise<ModelScanResult> {
  return send("/api/model-hub/scan", "POST", payload);
}

export function fetchModelInventory(): Promise<ModelInventory> {
  return json("/api/model-hub/inventory");
}

export function adoptModel(payload: { modelId: string; filePath: string }): Promise<ModelAdoptResult> {
  return send("/api/model-hub/adopt", "POST", payload);
}

export function verifyModelFile(payload: { path: string; deep?: boolean }): Promise<ModelVerifyResult> {
  return send("/api/model-hub/verify", "POST", payload);
}

export function fetchModelBundles(): Promise<{ tier: BundleTier; bundles: ModelBundleView[] }> {
  return json("/api/model-hub/bundles");
}

export function installModels(payload: { modelIds: string[]; targetDir?: string }): Promise<BundleInstallResult> {
  return send("/api/model-hub/bundles/install", "POST", payload);
}
