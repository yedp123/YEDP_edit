import React, { useEffect, useState } from 'react';
import { framesToTicks } from '../../contracts';
import { TimelineTool, useEditorStore } from '../../shared';
import { findClipLocation } from '../core';
import { transportClock } from '../playback-engine';
import { createAdjustmentClipAtPlayhead } from './createAdjustmentAction';
import { createTitleClipAtPlayhead } from './createTitleAction';
import styles from './TimelinePanel.module.css';

const TOOLS: readonly { readonly id: TimelineTool; readonly icon: string; readonly label: string }[] = [
  { id: 'select', icon: '↖', label: 'Select (V)' },
  { id: 'blade', icon: '✂', label: 'Blade / Split (C)' },
  { id: 'trim', icon: '⌁', label: 'Trim' },
  { id: 'ripple', icon: '⇥', label: 'Ripple Trim' },
  { id: 'slip', icon: '↔', label: 'Slip Edit (Y / Alt+Shift+Drag)' },
];

export function TimelineToolbar({
  onZoomChange,
}: {
  readonly onZoomChange?: (nextZoom: number) => void;
} = {}): React.ReactElement {
  const project = useEditorStore((s) => s.project);
  const activeTool = useEditorStore((s) => s.activeTool);
  const setActiveTool = useEditorStore((s) => s.setActiveTool);
  const snapEnabled = useEditorStore((s) => s.snapEnabled);
  const toggleSnap = useEditorStore((s) => s.toggleSnap);
  const timelineZoom = useEditorStore((s) => s.timelineZoom);
  const setTimelineZoom = useEditorStore((s) => s.setTimelineZoom);
  const selectedClipIds = useEditorStore((s) => s.selectedClipIds);
  const dispatch = useEditorStore((s) => s.dispatch);
  const inPointTicks = project.sequence.inPointTicks ?? null;
  const outPointTicks = project.sequence.outPointTicks ?? null;
  const hasAnyInOut = inPointTicks !== null || outPointTicks !== null;

  const [loopInOut, setLoopInOut] = useState(() => transportClock.getLoopInOut());
  useEffect(() => {
    return transportClock.subscribe((snap) => {
      setLoopInOut((prev) => (prev === snap.loopInOut ? prev : snap.loopInOut));
    });
  }, []);

  const handleAddMarker = (): void => {
    const pos = transportClock.getPlayheadTicks();
    dispatch({
      type: 'addMarker',
      markerId: `marker-${Date.now()}`,
      positionTicks: pos,
      label: `M${project.markers.length + 1}`,
      color: '#7aa2ff',
    });
  };

  const handleAddTransition = (): void => {
    const firstId = selectedClipIds[0];
    if (!firstId) return;
    const loc = findClipLocation(project, firstId);
    if (!loc) return;

    const clipEnd = loc.clip.timelineStartTicks + loc.clip.durationTicks;
    const nextClip = loc.track.clips.find((c) => c.timelineStartTicks === clipEnd) ?? null;
    const prevClip =
      loc.track.clips.find((c) => c.timelineStartTicks + c.durationTicks === loc.clip.timelineStartTicks) ??
      null;

    const kind = loc.track.kind === 'audio' ? 'audio-crossfade' : 'cross-dissolve';
    const durationTicks = framesToTicks(12, project.sequence.fps);

    if (nextClip) {
      dispatch({
        type: 'addTransition',
        transitionId: `tr-${Date.now()}`,
        trackId: loc.track.id,
        fromClipId: loc.clip.id,
        toClipId: nextClip.id,
        kind,
        alignment: 'center-on-cut',
        durationTicks,
      });
    } else if (prevClip) {
      dispatch({
        type: 'addTransition',
        transitionId: `tr-${Date.now()}`,
        trackId: loc.track.id,
        fromClipId: prevClip.id,
        toClipId: loc.clip.id,
        kind,
        alignment: 'center-on-cut',
        durationTicks,
      });
    } else {
      dispatch({
        type: 'addTransition',
        transitionId: `tr-${Date.now()}`,
        trackId: loc.track.id,
        fromClipId: loc.clip.id,
        toClipId: null,
        kind,
        alignment: 'end-at-cut',
        durationTicks,
      });
    }
  };

  return (
    <div className={styles.toolbar}>
      {TOOLS.map((t) => (
        <button
          key={t.id}
          type="button"
          title={t.label}
          className={`${styles.toolBtn} ${activeTool === t.id ? styles.toolActive : ''}`}
          onClick={(e) => {
            e.currentTarget.blur();
            setActiveTool(t.id);
          }}
        >
          {t.icon}
        </button>
      ))}
      <button
        type="button"
        title="Add Text / Title Clip (T)"
        className={styles.toolBtn}
        onClick={(e) => {
          e.currentTarget.blur();
          createTitleClipAtPlayhead();
        }}
      >
        T Text
      </button>
      <button
        type="button"
        title="Add Adjustment Layer above tracks"
        className={styles.toolBtn}
        onClick={(e) => {
          e.currentTarget.blur();
          createAdjustmentClipAtPlayhead();
        }}
      >
        + Adj
      </button>

      <div className={styles.divider} />

      <button
        type="button"
        className={`${styles.toolBtn} ${snapEnabled ? styles.toolActive : ''}`}
        onClick={(e) => {
          e.currentTarget.blur();
          toggleSnap();
        }}
        title="Toggle Snapping"
      >
        Snap
      </button>
      <button
        type="button"
        className={styles.toolBtn}
        onClick={(e) => {
          e.currentTarget.blur();
          handleAddMarker();
        }}
        title="Add Marker (M)"
      >
        Marker
      </button>

      <div className={styles.divider} />

      <button
        type="button"
        className={`${styles.toolBtn} ${inPointTicks !== null ? styles.toolActive : ''}`}
        onClick={(e) => {
          e.currentTarget.blur();
          dispatch({ type: 'setInOutRange', inPointTicks: transportClock.getPlayheadTicks() });
        }}
        title="Mark In at Playhead (I)"
      >
        [ I
      </button>
      <button
        type="button"
        className={`${styles.toolBtn} ${outPointTicks !== null ? styles.toolActive : ''}`}
        onClick={(e) => {
          e.currentTarget.blur();
          dispatch({ type: 'setInOutRange', outPointTicks: transportClock.getPlayheadTicks() });
        }}
        title="Mark Out at Playhead (O)"
      >
        O ]
      </button>
      <button
        type="button"
        className={`${styles.toolBtn} ${loopInOut ? styles.toolActive : ''}`}
        onClick={(e) => {
          e.currentTarget.blur();
          transportClock.setLoopInOut(!loopInOut);
        }}
        title="Loop In / Out Range"
      >
        🔁 I/O
      </button>
      {hasAnyInOut && (
        <button
          type="button"
          className={styles.toolBtn}
          onClick={(e) => {
            e.currentTarget.blur();
            dispatch({ type: 'setInOutRange', inPointTicks: null, outPointTicks: null });
          }}
          title="Clear In / Out Range (Alt+X)"
        >
          ✕
        </button>
      )}

      <div className={styles.divider} />

      <button
        type="button"
        className={styles.toolBtn}
        onClick={(e) => {
          e.currentTarget.blur();
          handleAddTransition();
        }}
        title="Add Transition to Selected Clip"
      >
        ＋ Transition
      </button>

      <div className={styles.zoomWrap}>
        <span>Zoom</span>
        <input
          type="range"
          min={0}
          max={100}
          step={0.5}
          value={timelineZoom}
          onChange={(e) => {
            const next = Number(e.target.value);
            if (onZoomChange) onZoomChange(next);
            else setTimelineZoom(next);
          }}
          onPointerUp={(e) => e.currentTarget.blur()}
        />
      </div>
    </div>
  );
}
