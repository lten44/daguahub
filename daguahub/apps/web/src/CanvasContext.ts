import { createContext } from "react";
import type { ModelDescriptor, WorkflowProfile } from "@daguahub/core";
import type { CanvasNode, GenerationOutput, MediaDerivation, NodeKind } from "./types";

export interface IncomingConnections {
  prompt?: string;
  lyrics?: string;
  referenceUrls: string[];
  referenceVideos: string[];
  referenceAudios: string[];
  sourceIds: string[];
}

export interface CanvasActions {
  models: ModelDescriptor[];
  workflows: WorkflowProfile[];
  nodes: CanvasNode[];
  composerNodeId: string | null;
  updateNodeData: (id: string, patch: Record<string, unknown>) => void;
  addNodeAt: (position: { x: number; y: number }, kind?: NodeKind) => string;
  addAssetAt: (
    position: { x: number; y: number },
    kind: "image" | "video" | "audio",
    data: { title: string; url: string; fileName: string; derivation?: MediaDerivation },
    extra?: CanvasNode[],
  ) => string;
  addNodeAfter: (
    sourceId: string,
    kind?:
      | "generation-image"
      | "generation-edit"
      | "generation-video"
      | "generation-video-ref"
      | "generation-music",
    side?: "left" | "right",
    position?: { x: number; y: number },
  ) => string;
  deleteNodes: (ids: string[]) => void;
  duplicateNode: (id: string) => void;
  deleteNode: (id: string) => void;
  toggleNodeLock: (id: string) => void;
  toggleNodeHidden: (id: string) => void;
  removeEdge: (id: string) => void;
  insertNodeOnEdge: (edgeId: string, position: { x: number; y: number }) => void;
  ungroup: (id: string) => void;
  getConnections: (nodeId: string) => IncomingConnections;
  openLightbox: (outputs: GenerationOutput[], index?: number) => void;
  focusNode: (id: string) => void;
  runNode: (id: string) => void;
  stopNode: (id: string) => void;
  rewriteNode: (id: string) => void;
  referenceNode: (targetId: string, sourceId: string) => boolean;
}

export const CanvasContext = createContext<CanvasActions | null>(null);
