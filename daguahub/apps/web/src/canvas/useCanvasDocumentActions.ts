import { useCallback, type Dispatch, type MutableRefObject, type SetStateAction } from "react";
import type { Edge } from "@xyflow/react";
import type { HardwareRecommendation } from "../api";
import type { CanvasTemplate } from "../templates";
import type { CanvasNode, NodeKind } from "../types";
import type { ConfirmOptions } from "../ui/ConfirmDialog";

/**
 * 画布文档动作：导出 / 导入 JSON、套用模板、套用硬件推荐参数
 * 阶段78 从 App.tsx 抽出。四者都是"把外部内容写进当前画布"，不参与任务执行与轮询。
 *
 * 关键语义（别改）：
 * - 导入会**整块替换** nodes/edges，并把 running/queued 的状态降回 idle（避免导入即假运行）；
 * - 导入后把 `nextId` 抬到文件里最大 node-N + 1，否则新建节点会撞 id；
 * - 套用模板/推荐时优先写进**已选中的生成节点**，没有才新建一个。
 */

export interface UseCanvasDocumentActionsOptions {
  nodes: CanvasNode[];
  edges: Edge[];
  setNodes: Dispatch<SetStateAction<CanvasNode[]>>;
  setEdges: Dispatch<SetStateAction<Edge[]>>;
  selectedNodes: CanvasNode[];
  confirmAction: (options: ConfirmOptions) => Promise<boolean>;
  nextId: MutableRefObject<number>;
  importRef: MutableRefObject<HTMLInputElement | null>;
  fitView: (options: { padding: number; duration: number }) => unknown;
  addAtCenter: (kind: NodeKind) => string;
  updateNodeData: (id: string, patch: Record<string, unknown>) => void;
  setActivePanel: (panel: null) => void;
  setToast: (message: string) => void;
}

export function useCanvasDocumentActions(options: UseCanvasDocumentActionsOptions) {
  const {
    nodes,
    edges,
    setNodes,
    setEdges,
    selectedNodes,
    confirmAction,
    nextId,
    importRef,
    fitView,
    addAtCenter,
    updateNodeData,
    setActivePanel,
    setToast,
  } = options;

  const exportCanvas = useCallback(() => {
    const payload = {
      app: "DAGUA工作台",
      version: 1,
      exportedAt: new Date().toISOString(),
      nodes,
      edges,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
    anchor.href = url;
    anchor.download = `dagua-canvas-${stamp}.json`;
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    setToast("画布已导出");
  }, [edges, nodes, setToast]);

  const importCanvas = useCallback(
    async (file: File | undefined) => {
      if (!file) return;
      try {
        const parsed = JSON.parse(await file.text()) as {
          nodes?: CanvasNode[];
          edges?: Edge[];
        };
        if (!Array.isArray(parsed.nodes) || !Array.isArray(parsed.edges)) {
          throw new Error("文件里没有 nodes / edges");
        }
        const okImport = await confirmAction({
          title: `导入 ${parsed.nodes.length} 个节点？`,
          body: "会替换掉当前画布上的全部内容。",
          confirmText: "导入并替换",
          danger: true,
        });
        if (!okImport) {
          return;
        }
        const importedNodes = parsed.nodes.map((node) => ({
          ...node,
          selected: false,
          data: {
            ...node.data,
            status:
              node.data.status === "running" || node.data.status === "queued"
                ? "idle"
                : node.data.status,
          },
        }));
        const importedEdges = parsed.edges.map((edge) => ({
          ...edge,
          selected: false,
        }));
        setNodes(importedNodes);
        setEdges(importedEdges);
        const maxId = importedNodes.reduce((max, node) => {
          const parsedId = Number(String(node.id).split("-").pop());
          return Number.isFinite(parsedId) ? Math.max(max, parsedId) : max;
        }, 1);
        nextId.current = maxId + 1;
        setToast(`已导入 ${importedNodes.length} 个节点`);
        window.setTimeout(() => void fitView({ padding: 0.2, duration: 260 }), 80);
      } catch (error) {
        setToast(`导入失败：${String(error)}`);
      } finally {
        if (importRef.current) importRef.current.value = "";
      }
    },
    [confirmAction, fitView, importRef, nextId, setEdges, setNodes, setToast],
  );

  const applyTemplate = useCallback(
    (template: CanvasTemplate) => {
      const target = selectedNodes.find((node) => node.type === "generation");
      const targetId = target?.id ?? addAtCenter(template.kind);
      updateNodeData(targetId, {
        title: template.title,
        prompt: template.prompt,
        mode: template.mode,
        modelId: template.modelId,
        workflowId: template.workflowId,
        width: template.width,
        height: template.height,
        steps: template.steps,
        duration: template.duration,
        maxDuration: template.duration,
        referenceUrls: target ? (target.data as Record<string, unknown>).referenceUrls : [],
      });
      setActivePanel(null);
      setToast(`已套用模板：${template.title}`);
    },
    [addAtCenter, selectedNodes, setActivePanel, setToast, updateNodeData],
  );

  const applyHardwareRecommendation = useCallback(
    (recommendation: HardwareRecommendation, kind: "video" | "image") => {
      const target = selectedNodes.find((node) => node.type === "generation");
      const targetId =
        target?.id ??
        addAtCenter(kind === "video" ? "generation-video" : "generation-image");
      if (kind === "video" && recommendation.video) {
        updateNodeData(targetId, {
          mode: recommendation.video.mode,
          modelId: recommendation.video.modelId,
          workflowId: recommendation.video.workflowId,
          width: recommendation.video.width,
          height: recommendation.video.height,
          steps: recommendation.video.steps,
          duration: recommendation.video.duration,
          maxDuration: recommendation.video.duration,
        });
      } else if (kind === "image") {
        updateNodeData(targetId, {
          mode: "t2i",
          modelId: recommendation.image.modelId,
          workflowId: recommendation.image.workflowId,
          width: recommendation.image.width,
          height: recommendation.image.height,
          steps: recommendation.image.steps,
          n: recommendation.image.n,
        });
      }
      setActivePanel(null);
      setToast(kind === "video" ? "已套用推荐视频参数" : "已套用推荐图片参数");
    },
    [addAtCenter, selectedNodes, setActivePanel, setToast, updateNodeData],
  );

  return { exportCanvas, importCanvas, applyTemplate, applyHardwareRecommendation };
}
