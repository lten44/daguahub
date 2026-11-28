import type { EditorBeats, EditorClip, EditorDoc, EditorTrack } from "@daguahub/core";

/** 时间线纯运算层：不碰 DOM、不改入参，S3 的拖拽/裁剪/拆分/吸附/区间删除都走这里，便于单测。 */

export const MIN_CLIP_FRAMES = 1;

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** 吸附：把 frame 吸到最近的候选点（在 tol 帧以内），否则原样返回。 */
export function snapFrame(frame: number, candidates: number[], tolFrames: number): number {
  let best = frame;
  let bestDist = tolFrames + 1;
  for (const candidate of candidates) {
    const dist = Math.abs(candidate - frame);
    if (dist <= tolFrames && dist < bestDist) {
      best = candidate;
      bestDist = dist;
    }
  }
  return best;
}

/** 拍点换算成帧（拍点数据是秒，剪辑单位是帧）。 */
export function beatCandidates(beats: EditorBeats | null | undefined, fps: number): number[] {
  if (!beats || !Array.isArray(beats.grid) || beats.grid.length === 0) return [];
  return beats.grid.map(second => Math.max(0, Math.round(second * fps)));
}

/** 所有片段的起点与终点（吸附用）；extra 用来补拍点这类外部锚点。 */
export function snapCandidates(doc: EditorDoc, skip?: { trackId: string; clipId: string }, extra: number[] = []): number[] {
  const points = new Set<number>([0, ...extra]);
  for (const track of doc.tracks) {
    for (const clip of track.clips) {
      if (skip && track.id === skip.trackId && clip.id === skip.clipId) continue;
      points.add(clip.start);
      points.add(clip.start + clip.frames);
    }
  }
  return [...points].sort((a, b) => a - b);
}

export function trackDuration(track: EditorTrack): number {
  return track.clips.reduce((end, clip) => Math.max(end, clip.start + clip.frames), 0);
}

export function docDuration(doc: EditorDoc): number {
  return doc.tracks.reduce((end, track) => Math.max(end, trackDuration(track)), 0);
}

function mapTrack(doc: EditorDoc, trackId: string, fn: (track: EditorTrack) => EditorTrack): EditorDoc {
  return { ...doc, tracks: doc.tracks.map(track => (track.id === trackId ? fn(track) : track)) };
}

function mapClip(track: EditorTrack, clipId: string, fn: (clip: EditorClip) => EditorClip): EditorTrack {
  return { ...track, clips: track.clips.map(clip => (clip.id === clipId ? fn(clip) : clip)) };
}

export function findClip(doc: EditorDoc, trackId: string, clipId: string): EditorClip | undefined {
  return doc.tracks.find(track => track.id === trackId)?.clips.find(clip => clip.id === clipId);
}

/** 移动片段：只改 start，最小 0。 */
export function moveClip(doc: EditorDoc, trackId: string, clipId: string, start: number): EditorDoc {
  return mapTrack(doc, trackId, track => mapClip(track, clipId, clip => ({ ...clip, start: Math.max(0, Math.round(start)) })));
}

/**
 * 裁剪片段边缘：
 * - start：改 start 与 in，frames 同步减少（左边界左移时从源里取更多）。
 * - end：只改 frames。
 * 两者都保证 frames >= MIN_CLIP_FRAMES、start >= 0、in >= 0。
 */
export function trimClip(doc: EditorDoc, trackId: string, clipId: string, edge: "start" | "end", frame: number): EditorDoc {
  return mapTrack(doc, trackId, track =>
    mapClip(track, clipId, clip => {
      const end = clip.start + clip.frames;
      if (edge === "start") {
        const nextStart = clamp(Math.round(frame), Math.max(0, clip.start - clip.in), end - MIN_CLIP_FRAMES);
        const delta = nextStart - clip.start;
        return { ...clip, start: nextStart, in: Math.max(0, clip.in + delta), frames: clip.frames - delta };
      }
      const nextEnd = clamp(Math.round(frame), clip.start + MIN_CLIP_FRAMES, clip.start + clip.frames);
      return { ...clip, frames: nextEnd - clip.start };
    }),
  );
}

let clipSerial = 0;
function nextClipId(doc: EditorDoc): string {
  const used = new Set(doc.tracks.flatMap(track => track.clips.map(clip => clip.id)));
  do {
    clipSerial += 1;
  } while (used.has(`c${clipSerial}`));
  return `c${clipSerial}`;
}

/** 拆分：在 atFrame（片段内部）切成两段，返回同一条 track 的新 doc。 */
export function splitClip(doc: EditorDoc, trackId: string, clipId: string, atFrame: number): EditorDoc {
  return mapTrack(doc, trackId, track => {
    const clip = track.clips.find(item => item.id === clipId);
    if (!clip) return track;
    const local = Math.round(atFrame) - clip.start;
    if (local < MIN_CLIP_FRAMES || local > clip.frames - MIN_CLIP_FRAMES) return track;
    const left: EditorClip = { ...clip, frames: local };
    const right: EditorClip = {
      ...clip,
      id: nextClipId(doc),
      start: clip.start + local,
      in: clip.in + local,
      frames: clip.frames - local,
    };
    return { ...track, clips: track.clips.flatMap(item => (item.id === clipId ? [left, right] : [item])) };
  });
}

/** 删除区间（涟漪）：把 [start, start+frames) 从轨道上挖掉，后面片段整体左移。 */
export function rippleDeleteRange(doc: EditorDoc, trackId: string, start: number, frames: number): EditorDoc {
  const from = Math.max(0, Math.round(start));
  const to = from + Math.max(0, Math.round(frames));
  if (to <= from) return doc;
  return mapTrack(doc, trackId, track => {
    const clips: EditorClip[] = [];
    for (const clip of [...track.clips].sort((a, b) => a.start - b.start)) {
      const cStart = clip.start;
      const cEnd = clip.start + clip.frames;
      if (cEnd <= from) {
        clips.push(clip);
        continue;
      }
      if (cStart >= to) {
        clips.push({ ...clip, start: clip.start - (to - from) });
        continue;
      }
      // 与区间相交：保留左段，再拼右段。
      if (cStart < from) {
        const keep = from - cStart;
        clips.push({ ...clip, frames: keep });
      }
      if (cEnd > to) {
        const cut = to - cStart;
        clips.push({ ...clip, id: nextClipId(doc), start: from, in: clip.in + cut, frames: cEnd - to });
      }
    }
    return { ...track, clips };
  });
}

export function removeClip(doc: EditorDoc, trackId: string, clipId: string): EditorDoc {
  return mapTrack(doc, trackId, track => ({ ...track, clips: track.clips.filter(clip => clip.id !== clipId) }));
}

/** 片段在播放头处的可拆分判断。 */
export function canSplit(doc: EditorDoc, trackId: string, clipId: string, atFrame: number): boolean {
  const clip = findClip(doc, trackId, clipId);
  if (!clip) return false;
  const local = Math.round(atFrame) - clip.start;
  return local >= MIN_CLIP_FRAMES && local <= clip.frames - MIN_CLIP_FRAMES;
}
