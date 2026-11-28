import { Select } from "./ui/Select";
import { useEffect, useState } from "react";
import { fetchLibrary, type LibraryItem } from "./api";
import { fetchCatalogItems, importCatalogItem, type CatalogItem } from "./catalogApi";
import { ErrorText } from "./ui/ErrorText";

/**
 * Reuse the workbench library API and the new local asset catalog; selecting never changes the original.
 *
 * 素材中心有 6000+ 张图/1500+ 条音色，早期版本一次拉 200 条再在前端过滤、只展示前 100 项 ——
 * 用户想找的东西很可能根本不在前 100 里。现在改成：项目素材库（本地，量小）继续一次性读；
 * 素材中心走服务端 `q` 搜索 + 每类 60 条上限，输入即查（250ms 防抖），不再截断真实结果。
 */
export function DirectorAssetChoice({ kind, label, onChoose }: { kind: "image" | "audio"; label: string; onChoose: (url: string) => void }) {
  const [items, setItems] = useState<LibraryItem[] | null>(null);
  const [catalog, setCatalog] = useState<CatalogItem[]>([]);
  const [search, setSearch] = useState(""); const [loading, setLoading] = useState(false); const [error, setError] = useState("");
  const load = async () => {
    setLoading(true); setError("");
    try {
      const library = (await fetchLibrary()).items.filter(item => item.kind === kind);
      setItems(library);
    } catch { setError("素材读取失败，请重试或上传素材。"); }
    finally { setLoading(false); }
  };
  useEffect(() => {
    if (!items) return;
    let alive = true;
    const handle = setTimeout(() => {
      const groups = kind === "image" ? ["characters", "scenes"] : ["voices"];
      Promise.all(groups.map(category => fetchCatalogItems(category, { q: search.trim() || undefined, limit: 60 })))
        .then(results => { if (alive) setCatalog(results.flatMap(result => result.items)); })
        .catch(() => { if (alive) setError("素材中心读取失败，请重试。"); });
    }, search ? 250 : 0);
    return () => { alive = false; clearTimeout(handle); };
  }, [items, search, kind]);
  const choose = async (value: string) => {
    if (!value) return;
    if (value.startsWith("catalog:")) {
      const item = catalog.find(entry => `catalog:${entry.category}:${entry.relativePath}` === value);
      if (!item) return;
      setLoading(true); setError("");
      try { const imported = await importCatalogItem(item); onChoose(imported.url); setItems(null); setCatalog([]); setSearch(""); }
      catch { setError("素材导入失败，请重试。"); }
      finally { setLoading(false); }
      return;
    }
    const item = items?.find(asset => asset.id === value);
    if (item) { onChoose(item.url); setItems(null); setCatalog([]); setSearch(""); }
  };
  const keyword = search.trim().toLowerCase();
  const matches = items?.filter(item => `${item.name} ${item.relativePath}`.toLowerCase().includes(keyword)) ?? [];
  return <div className="director-library">
    <button type="button" disabled={loading} onClick={() => { if (items) { setItems(null); setCatalog([]); } else void load(); }}>{loading ? "正在读取素材…" : `从素材库选择${label}`}</button>
    {error && <ErrorText message={error} className="director-error" urgent />}
    {items && <div className="director-row"><input type="search" aria-label={`搜索${label}素材`} value={search} placeholder="搜索项目素材或素材中心" spellCheck={false} autoCorrect="off" autoCapitalize="off" enterKeyHint="search" onChange={event => setSearch(event.target.value)} />
      <Select
        ariaLabel={`选择已有${label}`}
        value=""
        placeholder={matches.length + catalog.length ? `请选择（${matches.length + catalog.length} 项）` : "没有匹配素材，可上传"}
        onValueChange={value => { void choose(value); }}
        groups={[
          ...(catalog.length > 0
            ? [{
                label: kind === "image" ? "素材中心 · 角色/场景" : "素材中心 · 人物音色",
                options: catalog.map(item => ({
                  value: `catalog:${item.category}:${item.relativePath}`,
                  label: item.name + " · " + (item.folder || item.category),
                })),
              }]
            : []),
          ...(matches.length > 0
            ? [{
                label: "项目素材库",
                options: matches.slice(0, 100).map(item => ({
                  value: item.id,
                  label: item.name + " · " + (item.source === "generate" ? "已生成" : "已上传"),
                })),
              }]
            : []),
        ]}
      />{catalog.length >= 60 && <span>素材中心匹配较多，继续输入可精确查找。</span>}</div>}
  </div>;
}
