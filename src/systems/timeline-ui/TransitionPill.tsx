import React from 'react';
import { ClipTransition, RationalFps, TimelineTrack, framesToTicks, ticksPerFrame } from '../../contracts';
import { useEditorStore } from '../../shared';
import { ticksToPx } from './timelineGeometry';
import styles from './TimelinePanel.module.css';

interface TransitionPillProps {
  readonly transition: ClipTransition;
  readonly track: TimelineTrack;
  readonly pxPerSec: number;
  readonly fps: RationalFps;
  readonly isSelected: boolean;
  readonly onSelect: (transitionId: string, clientX: number, clientY: number) => void;
}

function resolveTransitionStartTicks(
  tr: ClipTransition,
  track: TimelineTrack
): number | null {
  const fromClip = tr.fromClipId ? track.clips.find((c) => c.id === tr.fromClipId) ?? null : null;
  const toClip = tr.toClipId ? track.clips.find((c) => c.id === tr.toClipId) ?? null : null;
  if (!fromClip && !toClip) return null;

  const cutTicks = fromClip
    ? fromClip.timelineStartTicks + fromClip.durationTicks
    : toClip!.timelineStartTicks;

  if (tr.alignment === 'end-at-cut') {
    return Math.max(0, cutTicks - tr.durationTicks);
  }
  if (tr.alignment === 'start-at-cut') {
    return cutTicks;
  }
  return Math.max(0, cutTicks - Math.round(tr.durationTicks / 2));
}

export function TransitionPill({
  transition,
  track,
  pxPerSec,
  fps,
  isSelected,
  onSelect,
}: TransitionPillProps): React.ReactElement | null {
  const dispatch = useEditorStore((s) => s.dispatch);
  const startTicks = resolveTransitionStartTicks(transition, track);
  if (startTicks === null) return null;

  const left = ticksToPx(startTicks, pxPerSec);
  const width = Math.max(22, ticksToPx(transition.durationTicks, pxPerSec));
  const tpf = ticksPerFrame(fps);
  const framesCount = Math.max(1, Math.round(transition.durationTicks / tpf));

  const stepDuration = (deltaFrames: number, e: React.MouseEvent): void => {
    e.stopPropagation();
    const nextTicks = Math.max(tpf * 2, transition.durationTicks + framesToTicks(deltaFrames, fps));
    dispatch({
      type: 'addTransition',
      transitionId: transition.id,
      trackId: track.id,
      fromClipId: transition.fromClipId,
      toClipId: transition.toClipId,
      kind: transition.kind,
      alignment: transition.alignment,
      durationTicks: nextTicks,
    });
  };

  return (
    <div
      className={`${styles.transitionPill} ${isSelected ? styles.transitionPillSelected : ''}`}
      style={{ left, width }}
      onClick={(e) => {
        e.stopPropagation();
        onSelect(transition.id, e.clientX, e.clientY);
      }}
      onPointerDown={(e) => e.stopPropagation()}
      title={`${transition.kind} (${framesCount}f) — Click to select, Delete to remove`}
    >
      {isSelected && (
        <button
          type="button"
          className={styles.transitionAdjBtn}
          title="Shorten transition (-4f)"
          onClick={(e) => stepDuration(-4, e)}
        >
          −
        </button>
      )}
      <span className={styles.transitionLabel}>⧓ {framesCount}f</span>
      {isSelected && (
        <button
          type="button"
          className={styles.transitionAdjBtn}
          title="Lengthen transition (+4f)"
          onClick={(e) => stepDuration(4, e)}
        >
          +
        </button>
      )}
    </div>
  );
}
