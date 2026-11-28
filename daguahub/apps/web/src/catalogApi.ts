export interface CatalogCategory {
  id: string;
  name: string;
  dir: string;
  hint: string;
  count: number;
  cover: string | null;
  scannedAt: number;
}

export interface CatalogItem {
  category: string;
  relativePath: string;
  name: string;
  folder: string;
  kind: "audio" | "image" | "video" | "text";
  ext: string;
  size: number;
  mtimeMs: number;
  url: string;
}

export interface CatalogFolder {
  folder: string;
  count: number;
  cover: string | null;
}

async function getJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(url, signal ? { signal } : undefined);
  if (!response.ok) throw new Error(`素材中心请求失败（${response.status}）`);
  return response.json() as Promise<T>;
}

export function fetchCatalogSummary(): Promise<{ categories: CatalogCategory[]; total: number }> {
  return getJson("/api/catalog/summary");
}

export function fetchCatalogItems(
  category: string,
  options: { q?: string; folder?: string; offset?: number; limit?: number; signal?: AbortSignal } = {},
): Promise<{
  category: string;
  total: number;
  offset: number;
  limit: number;
  items: CatalogItem[];
}> {
  const params = new URLSearchParams({ category });
  if (options.q) params.set("q", options.q);
  if (options.folder) params.set("folder", options.folder);
  if (options.offset !== undefined) params.set("offset", String(options.offset));
  if (options.limit !== undefined) params.set("limit", String(options.limit));
  return getJson(`/api/catalog/items?${params.toString()}`, options.signal);
}

export function fetchCatalogFolders(category: string, q?: string): Promise<{ category: string; total: number; folders: CatalogFolder[] }> {
  const params = new URLSearchParams({ category });
  if (q) params.set("q", q);
  return getJson(`/api/catalog/folders?${params.toString()}`);
}

export function fetchCatalogText(item: CatalogItem): Promise<{ text: string }> {
  const params = new URLSearchParams({ category: item.category, path: item.relativePath });
  return getJson(`/api/catalog/text?${params.toString()}`);
}

export async function importCatalogItem(item: CatalogItem): Promise<{ url: string; name: string; filename: string }> {
  const response = await fetch("/api/catalog/import", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ category: item.category, path: item.relativePath }),
  });
  if (!response.ok) throw new Error(`素材导入失败（${response.status}）`);
  return response.json() as Promise<{ url: string; name: string; filename: string }>;
}
