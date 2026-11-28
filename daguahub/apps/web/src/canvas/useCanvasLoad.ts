import { useEffect, useRef, type MutableRefObject } from "react";
import type { Edge } from "@xyflow/react";
import type { CanvasNode } from "../types";
import { fetchCanvas } from "../api";
import type { CanvasLoadGuard } from "../canvasPersistence";

export interface CanvasDocumentLike {
  nodes: CanvasNode[];
  edges: Edge[];
  name?: string;
  updatedAt?: number | null;
}

export interface CanvasLoadOptions {
  canvasId: string;
  /** 重试计数：变化即重新加载。 */
  attempt: number;
  guard: MutableRefObject<CanvasLoadGuard>;
  /** 加载完成后要接手的落点（节点、连线、画布名）。 */
  apply: (nodes: CanvasNode[], edges: Edge[], name: string) => void;
  /** 加载成功（把 updatedAt 交给保存状态机）。 */
  onLoaded: (updatedAt: number | null) => void;
  /** 加载失败：置错误态 + 提示文案。 */
  onFailed: (message: string) => void;
  /** 开始加载时先清错误态。 */
  onStart?: () => void;
  /** 允许注入假数据源做单测。 */
  load?: (id: string) => Promise<CanvasDocumentLike>;
  storageKey?: string;
  rememberAt?: (canvasId: string) => void;
}

/**
 * 画布加载：每次 canvasId / attempt 变化重新拉取，用 CanvasLoadGuard 的 revision
 * 保证「慢回来的旧请求」不会覆盖新画布。失败时明确回落到错误态并提示。
 */
export function useCanvasLoad(options: CanvasLoadOptions): void {
  const ref = useRef(options);
  ref.current = options;

  useEffect(() => {
    const current = ref.current;
    let cancelled = false;
    current.onStart?.();
    const revision = current.guard.current.begin();
    const loader = current.load ?? (fetchCanvas as unknown as (id: string) => Promise<CanvasDocumentLike>);
    loader(current.canvasId)
      .then(saved => {
        if (cancelled) return;
        if (!current.guard.current.complete(revision, current.canvasId)) return;
        current.apply(saved.nodes, saved.edges, saved.name ?? "画布1");
        current.onLoaded(saved.updatedAt ?? null);
        if (current.rememberAt) current.rememberAt(current.canvasId);
      })
      .catch(() => {
        if (cancelled) return;
        current.onFailed("画布加载失败，已暂停保存以保护原有内容；请重新选择画布重试。");
      });
    return () => {
      cancelled = true;
    };
  }, [options.canvasId, options.attempt]);
}
