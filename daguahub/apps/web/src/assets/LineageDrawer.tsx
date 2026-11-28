import { useEffect, useState } from "react";
import type { LineageNode, AssetUsage } from "@daguahub/core";
import { GitBranch, Link2 } from "lucide-react";
import { fetchAssetLineage, fetchAssetUsage } from "../api";

const KIND_LABEL: Record<string, string> = {
  export: "成片",
  project: "剪辑工程",
  clip: "片段",
  job: "生成任务",
  cast: "资产卡",
  slot: "资产槽位",
  stage: "创作阶段",
  import: "导入素材",
};

function describe(node: LineageNode): string | null {
  const params = node.params ?? {};
  const bits: string[] = [];
  const model = params.modelId;
  if (typeof model === "string" && model) bits.push(model);
  const mode = params.mode;
  if (typeof mode === "string" && mode) bits.push(mode);
  const seed = params.seed;
  if (typeof seed === "number") bits.push(`seed ${seed}`);
  const size = params.width && params.height ? `${params.width}×${params.height}` : null;
  if (size) bits.push(size);
  const prompt = params.prompt ?? params.url;
  if (typeof prompt === "string" && prompt) bits.push(prompt.length > 80 ? `${prompt.slice(0, 80)}…` : prompt);
  return bits.length > 0 ? bits.join(" · ") : null;
}

/**
 * 右侧溯源抽屉：从这张卡往上走，看到它由什么生成、被谁用过。
 * 数据层在 /api/assets/lineage（生成完成、槽位登记、剪辑出片三处都会写）。
 */
export function LineageDrawer({ cardId }: { cardId: string }) {
  const [nodes, setNodes] = useState<LineageNode[]>([]);
  const [usage, setUsage] = useState<AssetUsage | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let alive = true;
    setError("");
    setNodes([]);
    void fetchAssetUsage(cardId)
      .then(data => { if (alive) setUsage(data.usage); })
      .catch(err => { if (alive) setError(err instanceof Error ? err.message : String(err)); });
    // 卡片级查询：路由会按 `asset:<cardId>:` 前缀把所有槽位产物合起来返回。
    void fetchAssetLineage(`asset:${cardId}`)
      .then(data => { if (alive) setNodes(data.nodes); })
      .catch(() => { if (alive) setNodes([]); });
    return () => { alive = false; };
  }, [cardId]);

  const ordered = [...nodes].sort((a, b) => b.at - a.at);

  return (
    <aside className="ah-lineage" aria-label="资产溯源">
      <h3><GitBranch size={14} aria-hidden="true" /> 溯源</h3>
      {error && <p className="ah-error">{error}</p>}
      <section>
        <h4><Link2 size={12} aria-hidden="true" /> 被引用 {usage?.refs.length ?? 0} 处</h4>
        {usage && usage.refs.length === 0 && <p className="ah-muted">暂未被任何画布/工程引用。</p>}
        <ul>
          {usage?.refs.map(ref => (
            <li key={`${ref.source}-${ref.key}`}>
              <span className="ah-ref-source">{ref.source}</span>
              {ref.label}
            </li>
          ))}
        </ul>
      </section>
      <section>
        <h4>生成链路</h4>
        {ordered.length === 0 && <p className="ah-muted">这条卡还没有生成记录。定妆出图后会自动记一条。</p>}
        <ol className="ah-timeline">
          {ordered.map(node => {
            const detail = describe(node);
            return (
              <li key={node.key}>
                <em>{KIND_LABEL[node.kind] ?? node.kind}</em>
                <span>{node.label}</span>
                {detail && <small>{detail}</small>}
                <time>{new Date(node.at).toLocaleString()}</time>
              </li>
            );
          })}
        </ol>
      </section>
    </aside>
  );
}
