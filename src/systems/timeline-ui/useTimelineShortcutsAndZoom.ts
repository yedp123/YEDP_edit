import { useEffect } from 'react';
import { ProjectState, ticksPerFrame, ticksToSeconds } from '../../contracts';
import {
  freezeFrameAtPlayheadAction,
  isAnyModalOpen,
  isTextEditingTarget,
  useEditorStore,
} from '../../shared';
import { EditorCommand, getTimelineDurationTicks } from '../core';
import { transportClock } from '../playback-engine';
import {
  TrackGapRange,
  computeAnchoredZoomScrollLeft,
  pxPerSecToZoom,
  pxToTicks,
  ticksToPx,
  zoomToPxPerSec,
} from './timelineGeometry';
import { dedupeLinkedClips } from './timelineLinkHelpers';

interface UseTimelineShortcutsOptions {
  readonly project: ProjectState;
  readonly tracksScrollRef: React.RefObject<HTMLDivElement | null>;
  readonly pendingScrollLeftRef: React.MutableRefObject<number | null>;
  readonly pxPerSec: number;
  readonly minPxPerSec: number;
  readonly timelineZoom: number;
  readonly setTimelineZoom: (z: number) => void;
  readonly linkEnabled: boolean;
  readonly selectedClipIds: readonly string[];
  readonly selectedMarkerId: string | null;
  readonly selectedTransitionId: string | null;
  readonly selectedGap: TrackGapRange | null;
  readonly selectClips: (ids: readonly string[]) => void;
  readonly setSelectedMarkerId: (id: string | null) => void;
  readonly setSelectedTransitionId: (id: string | null) => void;
  readonly setSelectedGap: (gap: TrackGapRange | null) => void;
  readonly setActiveTool: (tool: 'select' | 'blade' | 'trim' | 'ripple' | 'slip') => void;
  readonly dispatch: (cmd: EditorCommand) => void;
}

export function splitTimelineAtPlayhead(opts: {
  project: ProjectState;
  selectedClipIds: readonly string[];
  linkEnabled: boolean;
  dispatch: (cmd: EditorCommand) => void;
}): void {
  const playheadTicks = transportClock.getPlayheadTicks();
  const candidates = dedupeLinkedClips(
    opts.project.tracks.flatMap((track) =>
      track.locked
        ? []
        : track.clips.filter(
            (c) =>
              playheadTicks > c.timelineStartTicks &&
              playheadTicks < c.timelineStartTicks + c.durationTicks &&
              (opts.selectedClipIds.length === 0 || opts.selectedClipIds.includes(c.id))
          )
    ),
    opts.linkEnabled
  );
  const stamp = Date.now();
  candidates.forEach((clip, idx) => {
    opts.dispatch({
      type: 'splitClip',
      clipId: clip.id,
      splitAtTicks: playheadTicks,
      rightClipId: `${clip.id}-r-${stamp}-${idx}`,
      splitLinked: opts.linkEnabled,
    });
  });
}

export function useTimelineShortcutsAndZoom(opts: UseTimelineShortcutsOptions): void {
  const {
    project,
    tracksScrollRef,
    pendingScrollLeftRef,
    pxPerSec,
    minPxPerSec,
    timelineZoom,
    setTimelineZoom,
    linkEnabled,
    selectedClipIds,
    selectedMarkerId,
    selectedTransitionId,
    selectedGap,
    selectClips,
    setSelectedMarkerId,
    setSelectedTransitionId,
    setSelectedGap,
    setActiveTool,
    dispatch,
  } = opts;

  useEffect(() => {
    const el = tracksScrollRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent): void => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const mouseOffsetPx = Math.max(0, e.clientX - rect.left);
      const tickUnderCursor = pxToTicks(
        el.scrollLeft + mouseOffsetPx,
        pxPerSec,
        project.sequence.fps
      );
      const nextZoom = Math.max(0, Math.min(100, timelineZoom + (e.deltaY < 0 ? 4 : -4)));
      if (nextZoom === timelineZoom) return;
      const nextPxPerSec = zoomToPxPerSec(nextZoom, minPxPerSec);
      pendingScrollLeftRef.current = Math.max(
        0,
        ticksToPx(tickUnderCursor, nextPxPerSec) - mouseOffsetPx
      );
      setTimelineZoom(nextZoom);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [minPxPerSec, pendingScrollLeftRef, pxPerSec, project.sequence.fps, setTimelineZoom, timelineZoom, tracksScrollRef]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      if (isAnyModalOpen() || isTextEditingTarget(e.target)) return;

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        splitTimelineAtPlayhead({ project, selectedClipIds, linkEnabled, dispatch });
        return;
      }
      if (e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey && e.key.toLowerCase() === 'f') {
        const firstId = selectedClipIds[0];
        if (firstId) {
          e.preventDefault();
          freezeFrameAtPlayheadAction(firstId, transportClock.getPlayheadTicks());
        }
        return;
      }
      if (e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        const durSec = ticksToSeconds(getTimelineDurationTicks(project));
        const viewW = tracksScrollRef.current?.clientWidth ?? 900;
        if (durSec > 0) {
          pendingScrollLeftRef.current = 0;
          setTimelineZoom(pxPerSecToZoom((viewW * 0.88) / durSec, minPxPerSec));
        }
        return;
      }
      if (e.altKey && !e.ctrlKey && !e.metaKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
        if (selectedClipIds.length > 0) {
          e.preventDefault();
          const stepFrames = e.shiftKey ? 5 : 1;
          const dir = e.key === 'ArrowRight' ? 1 : -1;
          const deltaTicks = dir * stepFrames * ticksPerFrame(project.sequence.fps);
          dispatch({
            type: 'moveClips',
            clipIds: selectedClipIds,
            deltaTicks,
            moveLinked: linkEnabled,
          });
        }
        return;
      }
      if (!e.ctrlKey && !e.metaKey && !e.altKey) {
        if (e.key === 'v' || e.key === 'V') {
          setActiveTool('select');
          return;
        }
        if (e.key === 'c' || e.key === 'C') {
          setActiveTool('blade');
          return;
        }
        if (e.key === 'y' || e.key === 'Y') {
          setActiveTool('slip');
          return;
        }
        if ((e.key === '[' || e.key === ']') && selectedClipIds.length > 0) {
          const primary = project.tracks
            .flatMap((t) => t.clips)
            .find((c) => c.id === selectedClipIds[0] && c.takes && c.takes.length > 1);
          if (primary && primary.takes && primary.takes.length > 1) {
            e.preventDefault();
            const len = primary.takes.length;
            const cur = primary.activeTakeIndex ?? 0;
            const nextIdx = e.key === ']' ? (cur + 1) % len : (cur - 1 + len) % len;
            dispatch({ type: 'switchClipTake', clipId: primary.id, takeIndex: nextIdx });
            return;
          }
        }
        if (e.key === 's' || e.key === 'S') {
          e.preventDefault();
          splitTimelineAtPlayhead({ project, selectedClipIds, linkEnabled, dispatch });
          return;
        }
        if (e.key === 'm' || e.key === 'M') {
          dispatch({
            type: 'addMarker',
            markerId: `marker-${Date.now()}`,
            positionTicks: transportClock.getPlayheadTicks(),
            label: `M${project.markers.length + 1}`,
            color: '#eab308',
          });
          return;
        }
        if (e.key === '=' || e.key === '+') {
          e.preventDefault();
          const nextZoom = Math.min(100, timelineZoom + 5);
          const el = tracksScrollRef.current;
          if (el) {
            pendingScrollLeftRef.current = computeAnchoredZoomScrollLeft({
              scrollLeft: el.scrollLeft,
              clientWidth: el.clientWidth || 900,
              prevPxPerSec: pxPerSec,
              nextPxPerSec: zoomToPxPerSec(nextZoom, minPxPerSec),
              playheadTicks: transportClock.getPlayheadTicks(),
            });
          }
          setTimelineZoom(nextZoom);
          return;
        }
        if (e.key === '-' || e.key === '_') {
          e.preventDefault();
          const nextZoom = Math.max(0, timelineZoom - 5);
          const el = tracksScrollRef.current;
          if (el) {
            pendingScrollLeftRef.current = computeAnchoredZoomScrollLeft({
              scrollLeft: el.scrollLeft,
              clientWidth: el.clientWidth || 900,
              prevPxPerSec: pxPerSec,
              nextPxPerSec: zoomToPxPerSec(nextZoom, minPxPerSec),
              playheadTicks: transportClock.getPlayheadTicks(),
            });
          }
          setTimelineZoom(nextZoom);
          return;
        }
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (selectedClipIds.length > 0) {
          e.preventDefault();
          if (e.shiftKey) {
            const selectedClips = project.tracks.flatMap((t) =>
              t.clips.filter((c) => selectedClipIds.includes(c.id))
            );
            const sorted = dedupeLinkedClips(selectedClips, linkEnabled)
              .slice()
              .sort((a, b) => b.timelineStartTicks - a.timelineStartTicks);
            const store = useEditorStore.getState();
            store.beginTransaction();
            for (const clip of sorted) {
              store.previewCommand({
                type: 'rippleDeleteClip',
                clipId: clip.id,
                deleteLinked: linkEnabled,
              });
            }
            store.commitTransaction();
          } else {
            dispatch({
              type: 'deleteClips',
              clipIds: selectedClipIds,
              deleteLinked: linkEnabled,
            });
          }
          selectClips([]);
        } else if (selectedMarkerId) {
          e.preventDefault();
          dispatch({ type: 'removeMarker', markerId: selectedMarkerId });
          setSelectedMarkerId(null);
        } else if (selectedTransitionId) {
          e.preventDefault();
          dispatch({ type: 'removeTransition', transitionId: selectedTransitionId });
          setSelectedTransitionId(null);
        } else if (selectedGap) {
          e.preventDefault();
          dispatch({
            type: 'closeTrackGap',
            trackId: selectedGap.trackId,
            gapStartTicks: selectedGap.startTicks,
            gapEndTicks: selectedGap.endTicks,
          });
          setSelectedGap(null);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    dispatch,
    linkEnabled,
    minPxPerSec,
    pendingScrollLeftRef,
    project,
    selectClips,
    selectedClipIds,
    selectedGap,
    selectedMarkerId,
    selectedTransitionId,
    setActiveTool,
    setSelectedGap,
    setSelectedMarkerId,
    setSelectedTransitionId,
    setTimelineZoom,
    timelineZoom,
    tracksScrollRef,
  ]);
}
