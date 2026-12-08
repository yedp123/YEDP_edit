import React from 'react';
import { RationalFps, TimelineTrack, framesToTicks } from '../../contracts';
import { useEditorStore } from '../../shared';
import styles from './ClipFadesAndGain.module.css';
import { ticksToPx } from './timelineGeometry';

interface CutSeamGhostBoxesProps {
  readonly track: TimelineTrack;
  readonly pxPerSec: number;
  readonly fps: RationalFps;
  readonly onCreatedTransition: (transitionId: string, x: number, y: number) => void;
}

export function CutSeamGhostBoxes({
  track,
  pxPerSec,
  fps,
  onCreatedTransition,
}: CutSeamGhostBoxesProps): React.ReactElement | null {
  const dispatch = useEditorStore((s) => s.dispatch);
  if (track.locked || track.clips.length < 2) return null;

  const sorted = track.clips.slice().sort((a, b) => a.timelineStartTicks - b.timelineStartTicks);
  const seams: { fromId: string; toId: string; cutTicks: number }[] = [];

  for (let i = 0; i < sorted.length - 1; i++) {
    const a = sorted[i]!;
    const b = sorted[i + 1]!;
    const cut = a.timelineStartTicks + a.durationTicks;
    if (cut !== b.timelineStartTicks) continue;
    const hasExisting = track.transitions.some(
      (tr) => tr.fromClipId === a.id && tr.toClipId === b.id
    );
    if (!hasExisting) {
      seams.push({ fromId: a.id, toId: b.id, cutTicks: cut });
    }
  }

  if (seams.length === 0) return null;

  return (
    <>
      {seams.map((s) => (
        <div
          key={`${s.fromId}-${s.toId}`}
          className={styles.ghostSeamZone}
          style={{ left: ticksToPx(s.cutTicks, pxPerSec) }}
          title="Click to add transition between clips"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            const trId = `tr-${Date.now()}`;
            dispatch({
              type: 'addTransition',
              transitionId: trId,
              trackId: track.id,
              fromClipId: s.fromId,
              toClipId: s.toId,
              kind: track.kind === 'audio' ? 'audio-crossfade' : 'cross-dissolve',
              alignment: 'center-on-cut',
              durationTicks: framesToTicks(12, fps),
            });
            onCreatedTransition(trId, e.clientX, e.clientY);
          }}
        >
          <span className={styles.ghostBox}>+</span>
        </div>
      ))}
    </>
  );
}
