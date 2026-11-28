import { useCallback, useEffect, useRef, useState } from "react";
import type { Edge } from "@xyflow/react";

import type { CanvasNode } from "./types";

type Snapshot = {
  nodes: CanvasNode[];
  edges: Edge[];
};

function clone(snapshot: Snapshot): Snapshot {
  return structuredClone(snapshot);
}

const TRANSIENT_DATA_KEYS = new Set([
  "status",
  "jobId",
  "startedAt",
  "elapsed",
  "error",
]);

function stableData(data: Record<string, unknown>): Record<string, unknown> {
  const next: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(data)) {
    if (!TRANSIENT_DATA_KEYS.has(key)) next[key] = value;
  }
  return next;
}

function signature(nodes: CanvasNode[], edges: Edge[]) {
  return JSON.stringify({
    nodes: nodes.map(({ selected, dragging, measured, ...node }) => ({
      ...node,
      data: stableData(node.data),
    })),
    edges: edges.map(({ selected, ...edge }) => edge),
  });
}

export function useCanvasHistory(
  nodes: CanvasNode[],
  edges: Edge[],
  setNodes: (nodes: CanvasNode[]) => void,
  setEdges: (edges: Edge[]) => void,
  loaded: boolean,
) {
  const past = useRef<Snapshot[]>([]);
  const future = useRef<Snapshot[]>([]);
  const current = useRef<Snapshot | null>(null);
  const lastSignature = useRef("");
  const applying = useRef(false);
  const [, setVersion] = useState(0);

  useEffect(() => {
    if (!loaded) return;
    const nextSignature = signature(nodes, edges);
    const snapshot = { nodes, edges };

    if (!current.current) {
      current.current = clone(snapshot);
      lastSignature.current = nextSignature;
      return;
    }

    if (applying.current) {
      lastSignature.current = nextSignature;
      return;
    }

    if (nextSignature === lastSignature.current) return;

    const timer = window.setTimeout(() => {
      if (!current.current) return;
      past.current = [...past.current, current.current].slice(-60);
      future.current = [];
      current.current = clone(snapshot);
      lastSignature.current = nextSignature;
      setVersion((value) => value + 1);
    }, 400);

    return () => window.clearTimeout(timer);
  }, [edges, loaded, nodes]);

  const undo = useCallback(() => {
    const previous = past.current.pop();
    if (!previous) return;
    if (current.current) future.current.push(clone(current.current));
    applying.current = true;
    setNodes(previous.nodes);
    setEdges(previous.edges);
    current.current = clone(previous);
    lastSignature.current = signature(previous.nodes, previous.edges);
    setVersion((value) => value + 1);
    window.setTimeout(() => {
      applying.current = false;
    }, 80);
  }, [setEdges, setNodes]);

  const redo = useCallback(() => {
    const next = future.current.pop();
    if (!next) return;
    if (current.current) past.current.push(clone(current.current));
    applying.current = true;
    setNodes(next.nodes);
    setEdges(next.edges);
    current.current = clone(next);
    lastSignature.current = signature(next.nodes, next.edges);
    setVersion((value) => value + 1);
    window.setTimeout(() => {
      applying.current = false;
    }, 80);
  }, [setEdges, setNodes]);

  return {
    undo,
    redo,
    canUndo: past.current.length > 0,
    canRedo: future.current.length > 0,
  };
}
