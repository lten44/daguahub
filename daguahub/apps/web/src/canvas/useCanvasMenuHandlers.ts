import { useMemo, useRef, type MutableRefObject } from "react";
import type { Edge } from "@xyflow/react";
import type { CanvasNode } from "../types";

type GeneratedKind =
  | "generation-image"
  | "generation-edit"
  | "generation-video"
  | "generation-video-ref"
  | "generation-music";
import type { ContextMenuHandlers } from "../canvas/contextMenuItems";
import type { useConfirm } from "../ui/ConfirmDialog";
import { duplicateNodeFrom, reuseParamsFrom } from "./canvasNodeOps";

export interface CanvasMenuHandlerDeps {
  nodes: CanvasNode[];
  setNodes: React.Dispatch<React.SetStateAction<CanvasNode[]>>;
  setEdges: React.Dispatch<React.SetStateAction<Edge[]>>;
  nextId: MutableRefObject<number>;
  confirmAction: ReturnType<typeof useConfirm>;
  deleteNodes: (ids: string[]) => void;
  updateNodeData: (id: string, patch: Record<string, unknown>) => void;
  screenToFlowPosition: (point: { x: number; y: number }) => { x: number; y: number };
  addNodeAfter: (
    nodeId: string,
    kind: GeneratedKind,
    side?: "right",
    position?: { x: number; y: number },
  ) => void;
  setToast: (message: string) => void;
  toggleNodeLock: (id: string) => void;
  toggleNodeHidden: (id: string) => void;
  showHiddenNodes: () => void;
  ungroup: (groupId: string) => void;
  groupSelected: () => void;
  selectAll: () => void;
  fitView: (options?: { padding?: number }) => unknown;
  setViewport: (viewport: { x: number; y: number; zoom: number }) => void;
  paste: () => void;
  setAddMenu: (point: { x: number; y: number } | null) => void;
}

/** 右键菜单的处理表：只做数据变换与回调编排，渲染仍由 ContextMenu 负责。 */
export function useCanvasMenuHandlers(deps: CanvasMenuHandlerDeps): ContextMenuHandlers {
  const ref = useRef(deps);
  ref.current = deps;

  return useMemo<ContextMenuHandlers>(
    () => ({
      openAddMenu: (point) => ref.current.setAddMenu(point),
      selectAll: () => ref.current.selectAll(),
      groupSelected: () => ref.current.groupSelected(),
      fitView: () => {
        void ref.current.fitView({ padding: 0.2 });
      },
      resetZoom: () => ref.current.setViewport({ x: 0, y: 0, zoom: 1 }),
      paste: () => ref.current.paste(),
      showHiddenNodes: () => ref.current.showHiddenNodes(),
      removeEdge: (edgeId) => {
        ref.current.setEdges((current) => current.filter((edge) => edge.id !== edgeId));
      },
      ungroup: (groupId) => ref.current.ungroup(groupId),
      renameGroup: (nodeId, title) => ref.current.updateNodeData(nodeId, { title }),
      deleteGroup: (nodeId) => {
        void (async () => {
          const okGroup = await ref.current.confirmAction({
            title: "删除这个组？",
            body: "组里的节点会保留，只有组合关系被解除。",
            confirmText: "删除组",
            danger: true,
          });
          if (!okGroup) return;
          ref.current.deleteNodes([nodeId]);
        })();
      },
      renameNode: (nodeId, title) => ref.current.updateNodeData(nodeId, { title }),
      addDownstream: (nodeId, point) => {
        const position = ref.current.screenToFlowPosition({ x: point.x, y: point.y });
        ref.current.addNodeAfter(nodeId, "generation-image", "right", {
          x: position.x - 240,
          y: position.y - 180,
        });
      },
      duplicateNode: (nodeId) => {
        const clone = duplicateNodeFrom(ref.current.nodes, nodeId, ref.current.nextId.current, 48);
        if (!clone) return;
        ref.current.nextId.current += 1;
        ref.current.setNodes((current) => [...current, clone]);
        ref.current.setToast("已创建副本，保留当前提示词");
      },
      toggleNodeLock: (id) => ref.current.toggleNodeLock(id),
      toggleNodeHidden: (id) => ref.current.toggleNodeHidden(id),
      copyPrompt: (nodeId) => {
        const node = ref.current.nodes.find((item) => item.id === nodeId);
        const clipboardApi = navigator.clipboard;
        if (!clipboardApi) {
          ref.current.setToast("当前环境不支持写入剪贴板");
          return;
        }
        const prompt = String((node?.data as Record<string, unknown> | undefined)?.prompt ?? "");
        clipboardApi.writeText(prompt).then(
          () => ref.current.setToast("提示词已复制"),
          () => ref.current.setToast("复制提示词失败"),
        );
      },
      reuseParams: (nodeId) => {
        const clone = reuseParamsFrom(ref.current.nodes, nodeId, ref.current.nextId.current);
        if (!clone) return;
        ref.current.nextId.current += 1;
        ref.current.setNodes((current) => [...current, clone]);
        ref.current.setToast("已复用提示词和参数");
      },
      generateImage: (nodeId) => ref.current.addNodeAfter(nodeId, "generation-image"),
      generateVideo: (nodeId) => ref.current.addNodeAfter(nodeId, "generation-video"),
      generateReference: (nodeId) => ref.current.addNodeAfter(nodeId, "generation-video-ref"),
      download: (url) => window.open(url, "_blank"),
      deleteNode: (nodeId) => {
        void (async () => {
          const okNode = await ref.current.confirmAction({
            title: "删除这个节点？",
            body: "删完可以用 Ctrl+Z 撤销。",
            confirmText: "删除",
            danger: true,
          });
          if (!okNode) return;
          ref.current.deleteNodes([nodeId]);
        })();
      },
    }),
    [],
  );
}
