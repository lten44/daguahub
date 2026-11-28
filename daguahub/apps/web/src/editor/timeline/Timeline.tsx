import { useCallback, useMemo, useRef, useState } from "react";
import type { EditorBeats, EditorDoc } from "@daguahub/core";
import { beatCandidates, docDuration, moveClip, snapCandidates, snapFrame, trimClip } from "./timelineMath";

export type TimelineSelection =
  | { kind: "clip"; trackId: string; clipId: string }
  | { kind: "range"; trackId: string; start: number; frames: number };

type DragState =
  | { mode: "move" | "trim-start" | "trim-end"; trackId: string; clipId: string; originX: number; originStart: number; originFrames: number; originIn: number }
  | { mode: "range"; trackId: string; originFrame: number };

const TRIM_GRIP_PX = 8;
const SNAP_TOL_FRAMES = 6;

export function Timeline({
  doc,
  playhead,
  selection,
  zoom,
  snap,
  beats,
  onChange,
  onSelect,
  onSeek,
}: {
  doc: EditorDoc;
  playhead: number;
  selection: TimelineSelection | null;
  zoom: number;
  snap: boolean;
  beats?: EditorBeats | null;
  onChange: (next: EditorDoc) => void;
  onSelect: (selection: TimelineSelection | null) => void;
  onSeek: (frame: number) => void;
}) {
  const total = Math.max(docDuration(doc), doc.fps * 2);
  const width = total * zoom;
  const [drag, setDrag] = useState<DragState | null>(null);
  const lanesRef = useRef<Map<string, HTMLDivElement>>(new Map());

  const frameAt = useCallback((event: React.PointerEvent, trackId: string): number => {
    const lane = lanesRef.current.get(trackId);
    if (!lane) return 0;
    const rect = lane.getBoundingClientRect();
    return Math.max(0, Math.round((event.clientX - rect.left) / zoom));
  }, [zoom]);

  const applyDrag = useCallback((event: React.PointerEvent, state: DragState) => {
    const frame = frameAt(event, state.trackId);
    if (state.mode === "move") {
      const rawStart = state.originStart + Math.round((event.clientX - state.originX) / zoom);
      const anchors = beatCandidates(beats, doc.fps);
      const start = snap ? snapFrame(rawStart, snapCandidates(doc, { trackId: state.trackId, clipId: state.clipId }, anchors), SNAP_TOL_FRAMES) : rawStart;
      onChange(moveClip(doc, state.trackId, state.clipId, start));
    } else if (state.mode === "trim-start" || state.mode === "trim-end") {
      const edge = state.mode === "trim-start" ? "start" : "end";
      const anchors = beatCandidates(beats, doc.fps);
      const target = snap ? snapFrame(frame, snapCandidates(doc, { trackId: state.trackId, clipId: state.clipId }, anchors), SNAP_TOL_FRAMES) : frame;
      onChange(trimClip(doc, state.trackId, state.clipId, edge, target));
    } else {
      const rangeState = state as { mode: "range"; trackId: string; originFrame: number };
      const start = Math.min(rangeState.originFrame, frame);
      const frames = Math.abs(frame - rangeState.originFrame);
      if (frames > 0) onSelect({ kind: "range", trackId: rangeState.trackId, start, frames });
    }
  }, [beats, doc, frameAt, onChange, onSelect, snap, zoom]);

  const endDrag = useCallback(() => setDrag(null), []);
  const rulerTicks = useMemo(() => {
    const seconds = Math.ceil(total / doc.fps);
    return Array.from({ length: seconds + 1 }, (_, index) => ({ frame: index * doc.fps, label: `${index}s` }));
  }, [total, doc.fps]);

  return (
    <div className="ed-timeline-shell" onPointerUp={endDrag} onPointerLeave={endDrag}>
      <div className="ed-timeline-scroll">
        <div className="ed-timeline-grid" style={{ width: `${width}px` }}>
          <div className="ed-ruler" onClick={event => {
            const rect = event.currentTarget.getBoundingClientRect();
            onSeek(Math.max(0, Math.round((event.clientX - rect.left) / zoom)));
          }}>
            {rulerTicks.map(tick => (
              <span key={tick.frame} className="ed-tick" style={{ left: `${tick.frame * zoom}px` }}>{tick.label}</span>
            ))}
          </div>
          {beatCandidates(beats, doc.fps).map(frame => (
            <i key={`beat-${frame}`} className="ed-beat" style={{ left: `${frame * zoom}px` }} aria-hidden="true" />
          ))}
          {doc.tracks.map(track => (
            <div className="ed-track" key={track.id}>
              <span className="ed-track-name">{track.id}</span>
              <div
                className="ed-lane"
                ref={node => { if (node) lanesRef.current.set(track.id, node); else lanesRef.current.delete(track.id); }}
                onPointerDown={event => {
                  if (event.target !== event.currentTarget) return;
                  const frame = frameAt(event, track.id);
                  setDrag({ mode: "range", trackId: track.id, originFrame: frame });
                  onSelect(null);
                }}
                onPointerMove={event => { if (drag) applyDrag(event, drag); }}
              >
                {selection?.kind === "range" && selection.trackId === track.id && (
                  <i className="ed-range" style={{ left: `${selection.start * zoom}px`, width: `${Math.max(2, selection.frames * zoom)}px` }} />
                )}
                {track.clips.map(clip => {
                  const isSelected = selection?.kind === "clip" && selection.clipId === clip.id;
                  return (
                    <button
                      key={clip.id}
                      type="button"
                      className={`ed-clip ed-clip-${track.kind}${isSelected ? " is-selected" : ""}${clip.transition ? " has-transition" : ""}`}
                      data-transition={clip.transition?.type}
                      title={clip.transition ? `与上一段转场：${clip.transition.type} ${clip.transition.frames}f` : undefined}
                      style={{ left: `${clip.start * zoom}px`, width: `${Math.max(6, clip.frames * zoom)}px` }}
                      onPointerDown={event => {
                        event.stopPropagation();
                        onSelect({ kind: "clip", trackId: track.id, clipId: clip.id });
                        const rect = event.currentTarget.getBoundingClientRect();
                        const offset = event.clientX - rect.left;
                        const mode = offset <= TRIM_GRIP_PX ? "trim-start" : offset >= rect.width - TRIM_GRIP_PX ? "trim-end" : "move";
                        setDrag({ mode, trackId: track.id, clipId: clip.id, originX: event.clientX, originStart: clip.start, originFrames: clip.frames, originIn: clip.in });
                        onSeek(clip.start);
                      }}
                      onPointerMove={event => { if (drag) applyDrag(event, drag); }}
                      aria-label={`片段 ${clip.id}`}
                    >
                      <i className="ed-grip ed-grip-start" aria-hidden="true" />
                      <span>{clip.text || clip.id}</span>
                      <i className="ed-grip ed-grip-end" aria-hidden="true" />
                    </button>
                  );
                })}
                <i className="ed-playhead" style={{ left: `${playhead * zoom}px` }} />
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
