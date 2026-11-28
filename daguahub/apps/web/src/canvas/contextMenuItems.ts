import type { Node } from "@xyflow/react";
import {
  ClipboardPaste,
  Copy,
  Download,
  Eye,
  EyeOff,
  Image as ImageIcon,
  Layers,
  Lock,
  Maximize2,
  MousePointer2,
  Pencil,
  Plus,
  RotateCcw,
  Scissors,
  SlidersHorizontal,
  Trash2,
  Unlock,
  Video,
} from "lucide-react";
import type { ContextMenuItem } from "../ContextMenu";
import type { GenerationOutput } from "../types";

/**
 * 画布右键菜单：菜单项构造从 App.tsx 里搬出来（阶段77 第4步）。
 *
 * 只做「menu 状态 + 当前图 → 一组菜单项」的纯映射：所有会改图的动作
 * 都以回调注入，本模块不持有 state、不 import React、不碰 setNodes。
 */

export type CanvasMenuState =
  | { type: "pane"; x: number; y: number }
  | { type: "node"; x: number; y: number; id: string }
  | { type: "edge"; x: number; y: number; id: string }
  | null;

export interface ContextMenuHandlers {
  /** 在右键位置打开「添加节点」浮层。 */
  openAddMenu: (point: { x: number; y: number }) => void;
  selectAll: () => void;
  groupSelected: () => void;
  fitView: () => void;
  resetZoom: () => void;
  paste: () => void;
  showHiddenNodes: () => void;
  removeEdge: (edgeId: string) => void;
  ungroup: (nodeId: string) => void;
  renameGroup: (nodeId: string, title: string) => void;
  deleteGroup: (nodeId: string) => void;
  renameNode: (nodeId: string, title: string) => void;
  addDownstream: (nodeId: string, point: { x: number; y: number }) => void;
  duplicateNode: (nodeId: string) => void;
  toggleNodeLock: (nodeId: string) => void;
  toggleNodeHidden: (nodeId: string) => void;
  copyPrompt: (nodeId: string) => void;
  reuseParams: (nodeId: string) => void;
  generateImage: (nodeId: string) => void;
  generateVideo: (nodeId: string) => void;
  generateReference: (nodeId: string) => void;
  download: (url: string) => void;
  deleteNode: (nodeId: string) => void;
}

export interface ContextMenuInput {
  menu: CanvasMenuState;
  nodes: Node[];
  selectedCount: number;
  hiddenCount: number;
  clipboardCount: number;
  handlers: ContextMenuHandlers;
}

function nodeOutputsOf(node: Node): GenerationOutput[] {
  const data = node.data as Record<string, unknown>;
  return Array.isArray(data.outputs) ? (data.outputs as GenerationOutput[]) : [];
}

export function buildContextMenu(input: ContextMenuInput): ContextMenuItem[] {
  const { menu, nodes, selectedCount, hiddenCount, clipboardCount, handlers } = input;
  if (!menu) return [];

  if (menu.type === "pane") {
    return [
      {
        label: "添加节点",
        icon: Plus,
        onClick: () => handlers.openAddMenu({ x: menu.x, y: menu.y }),
      },
      { label: "全选", icon: MousePointer2, shortcut: "Ctrl+A", onClick: handlers.selectAll },
      {
        label: "组成组",
        icon: Scissors,
        shortcut: "G",
        disabled: selectedCount < 2,
        onClick: handlers.groupSelected,
      },
      {
        label: "适应画布",
        icon: Maximize2,
        onClick: handlers.fitView,
      },
      {
        label: "重置缩放",
        icon: RotateCcw,
        onClick: handlers.resetZoom,
      },
      {
        label: "粘贴节点",
        icon: ClipboardPaste,
        shortcut: "Ctrl+V",
        disabled: clipboardCount === 0,
        onClick: handlers.paste,
      },
      ...(hiddenCount > 0
        ? [
            {
              label: `显示隐藏节点 (${hiddenCount})`,
              icon: Eye,
              onClick: handlers.showHiddenNodes,
            },
          ]
        : []),
    ];
  }

  if (menu.type === "edge") {
    return [
      {
        label: "删除连线",
        icon: Scissors,
        onClick: () => handlers.removeEdge(menu.id),
      },
    ];
  }

  const node = nodes.find((item) => item.id === menu.id);
  if (!node) return [];
  const nodeData = node.data as Record<string, unknown>;
  const locked = Boolean(nodeData.locked);
  const nodeOutputs = nodeOutputsOf(node);
  const hasImage =
    nodeData.kind === "image" ||
    typeof nodeData.imageUrl === "string" ||
    nodeOutputs.some((output) => output.kind === "image");
  const hasVideo =
    nodeData.kind === "video" ||
    typeof nodeData.videoUrl === "string" ||
    nodeOutputs.some((output) => output.kind === "video");
  const hasAudio =
    nodeData.kind === "audio" || nodeOutputs.some((output) => output.kind === "audio");
  const audioOutput = nodeOutputs.find((output) => output.kind === "audio");

  if (node.type === "group") {
    return [
      {
        label: "解组",
        icon: Scissors,
        shortcut: "Shift+G",
        onClick: () => handlers.ungroup(node.id),
      },
      {
        label: "重命名组",
        icon: Pencil,
        onClick: () => {
          const next = window.prompt("组名称", String(nodeData.title ?? ""));
          if (next?.trim()) handlers.renameGroup(node.id, next.trim());
        },
      },
      {
        label: "删除组",
        icon: Trash2,
        danger: true,
        onClick: () => handlers.deleteGroup(node.id),
      },
    ];
  }

  return [
    ...(selectedCount > 1
      ? [
          {
            label: `组成组（已选 ${selectedCount} 个）`,
            icon: Scissors,
            shortcut: "G",
            onClick: handlers.groupSelected,
          },
        ]
      : []),
    {
      label: "重命名",
      icon: Pencil,
      onClick: () => {
        const next = window.prompt("节点名称", String(nodeData.title ?? ""));
        if (next?.trim()) handlers.renameNode(node.id, next.trim());
      },
    },
    {
      label: "在此处添加下游",
      icon: Plus,
      onClick: () => handlers.addDownstream(node.id, { x: menu.x, y: menu.y }),
    },
    {
      label: "创建副本",
      icon: Copy,
      shortcut: "Ctrl+D",
      onClick: () => handlers.duplicateNode(node.id),
    },
    {
      label: locked ? "解锁节点" : "锁定节点",
      icon: locked ? Unlock : Lock,
      onClick: () => handlers.toggleNodeLock(node.id),
    },
    {
      label: node.hidden ? "显示节点" : "隐藏节点",
      icon: node.hidden ? Eye : EyeOff,
      onClick: () => handlers.toggleNodeHidden(node.id),
    },
    ...(node.type === "generation"
      ? [
          {
            label: "复制提示词",
            icon: Copy,
            onClick: () => handlers.copyPrompt(node.id),
          },
          {
            label: "复用提示词和参数",
            icon: SlidersHorizontal,
            onClick: () => handlers.reuseParams(node.id),
          },
        ]
      : []),
    {
      label: hasImage ? "作为参考生成图片" : "生成下游图片",
      icon: ImageIcon,
      onClick: () => handlers.generateImage(node.id),
    },
    {
      label: hasImage ? "作为参考生成视频" : "生成下游视频",
      icon: Video,
      onClick: () => handlers.generateVideo(node.id),
    },
    ...(hasVideo || hasAudio
      ? [
          {
            label: "用此素材做全能参考",
            icon: Layers,
            onClick: () => handlers.generateReference(node.id),
          },
        ]
      : []),
    ...(hasImage && typeof nodeData.imageUrl === "string"
      ? [
          {
            label: "下载生成图",
            icon: Download,
            onClick: () => handlers.download(nodeData.imageUrl as string),
          },
        ]
      : []),
    ...(hasVideo && typeof nodeData.videoUrl === "string"
      ? [
          {
            label: "下载视频",
            icon: Download,
            onClick: () => handlers.download(nodeData.videoUrl as string),
          },
        ]
      : []),
    ...(audioOutput
      ? [
          {
            label: "下载音频",
            icon: Download,
            onClick: () => handlers.download(audioOutput.url),
          },
        ]
      : []),
    {
      label: "删除节点",
      icon: Trash2,
      danger: true,
      shortcut: "Del",
      onClick: () => handlers.deleteNode(node.id),
    },
  ];
}
