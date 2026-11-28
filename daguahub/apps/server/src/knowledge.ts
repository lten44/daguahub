import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../..",
);
const kbDir = path.join(repoRoot, "docs", "knowledge", "feishu");
const docsDir = path.join(kbDir, "docs");

export interface KnowledgeEntry {
  id: string;
  title: string;
  file: string;
  url: string;
  tags: string[];
  summary: string;
  chars: number;
}

let indexCache: KnowledgeEntry[] | null = null;
let contentCache: Map<string, string> | null = null;

async function loadIndex(): Promise<KnowledgeEntry[]> {
  if (!indexCache) {
    indexCache = JSON.parse(
      await readFile(path.join(kbDir, "index.json"), "utf8"),
    ) as KnowledgeEntry[];
  }
  return indexCache;
}

async function loadContent(): Promise<Map<string, string>> {
  if (contentCache) return contentCache;
  const entries = await loadIndex();
  const map = new Map<string, string>();
  await Promise.all(
    entries.map(async (entry) => {
      const text = await readFile(path.join(docsDir, entry.file), "utf8").catch(
        () => "",
      );
      map.set(entry.id, text);
    }),
  );
  contentCache = map;
  return map;
}

export async function listKnowledgeEntries(): Promise<KnowledgeEntry[]> {
  return loadIndex();
}

export async function searchKnowledge(
  query: string,
  tags?: string[],
  limit = 5,
): Promise<{ entry: KnowledgeEntry; score: number; snippet: string }[]> {
  const entries = await loadIndex();
  const contents = await loadContent();
  const q = query.trim().toLowerCase();
  const tagFilter = new Set((tags ?? []).map((tag) => tag.toLowerCase()));
  const words = q.split(/\s+/).filter(Boolean);

  const results = entries.map((entry) => {
    const content = contents.get(entry.id) ?? "";
    const title = entry.title.toLowerCase();
    const summary = entry.summary.toLowerCase();
    const tagsText = entry.tags.join(" ").toLowerCase();
    let score = 0;
    if (title.includes(q) && q) score += 12;
    for (const word of words) {
      if (title.includes(word)) score += 6;
      if (tagsText.includes(word)) score += 4;
      if (summary.includes(word)) score += 3;
      if (content.toLowerCase().includes(word)) score += 1;
    }
    if (tagFilter.size) {
      const hit = entry.tags.some((tag) => tagFilter.has(tag.toLowerCase()));
      score += hit ? 3 : 0;
    }
    const contentLower = content.toLowerCase();
    const pos = q ? contentLower.indexOf(q) : -1;
    const start = Math.max(0, pos - 60);
    const snippet = content
      .slice(start, start + 220)
      .replace(/\s+/g, " ")
      .trim();
    return { entry, score, snippet };
  });

  return results
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, Math.max(1, Math.min(20, limit)));
}

export async function readKnowledge(id: string): Promise<{
  entry: KnowledgeEntry;
  text: string;
} | null> {
  const entries = await loadIndex();
  const entry = entries.find((item) => item.id === id);
  if (!entry) return null;
  const text = await readFile(path.join(docsDir, entry.file), "utf8").catch(
    () => "",
  );
  return { entry, text };
}

export async function listKnowledgeTags(): Promise<
  { tag: string; count: number }[]
> {
  const entries = await loadIndex();
  const counts = new Map<string, number>();
  for (const entry of entries) {
    for (const tag of entry.tags) {
      counts.set(tag, (counts.get(tag) ?? 0) + 1);
    }
  }
  return [...counts.entries()]
    .map(([tag, count]) => ({ tag, count }))
    .sort((a, b) => b.count - a.count);
}
