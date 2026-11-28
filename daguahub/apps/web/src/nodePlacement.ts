import type { CanvasNode } from "./types";

type Size = { width: number; height: number };
type Position = { x: number; y: number };

const DEFAULT_SIZE: Record<string, Size> = {
  generation: { width: 480, height: 370 },
  "generation-music": { width: 480, height: 340 },
  media: { width: 480, height: 290 },
  text: { width: 380, height: 290 },
};

const GAP = 24;
const MAX_RING = 12;

function nodeSize(node: Pick<CanvasNode, "type" | "measured">): Size {
  return {
    width: node.measured?.width ?? DEFAULT_SIZE[node.type]?.width ?? 480,
    height: node.measured?.height ?? DEFAULT_SIZE[node.type]?.height ?? 290,
  };
}

function collides(
  point: Position,
  size: Size,
  node: Pick<CanvasNode, "position" | "type" | "measured">,
): boolean {
  const other = nodeSize(node);
  return (
    point.x < node.position.x + other.width + GAP &&
    point.x + size.width + GAP > node.position.x &&
    point.y < node.position.y + other.height + GAP &&
    point.y + size.height + GAP > node.position.y
  );
}

/**
 * Find a nearby free slot so adding/dropping assets never stacks nodes.
 * The preferred point is the desired top-left corner.
 */
export function findFreePosition(
  preferred: Position,
  type: string,
  nodes: Pick<CanvasNode, "position" | "type" | "measured">[],
): Position {
  const size = DEFAULT_SIZE[type] ?? DEFAULT_SIZE.media;
  const first = { x: Math.round(preferred.x), y: Math.round(preferred.y) };
  if (!nodes.some((node) => collides(first, size, node))) return first;
  const stepX = size.width + GAP;
  const stepY = size.height + GAP;
  for (let ring = 1; ring <= MAX_RING; ring += 1) {
    for (let dx = -ring; dx <= ring; dx += 1) {
      for (let dy = -ring; dy <= ring; dy += 1) {
        if (Math.abs(dx) !== ring && Math.abs(dy) !== ring) continue;
        const candidate = {
          x: Math.round(first.x + dx * stepX),
          y: Math.round(first.y + dy * stepY),
        };
        if (!nodes.some((node) => collides(candidate, size, node))) {
          return candidate;
        }
      }
    }
  }
  return first;
}

export function nodeTypeForKind(kind: string): string {
  if (kind.startsWith("generation-")) return "generation";
  if (kind === "text") return "text";
  return "media";
}

export function nodeSizeForType(type: string): Size {
  return DEFAULT_SIZE[type] ?? DEFAULT_SIZE.media;
}
