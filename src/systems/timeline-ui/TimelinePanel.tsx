import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { TimelineClip, TrackKind } from '../../contracts';
import { blurFocusedControlIfCanvasClick, useEditorStore } from '../../shared';
import { getTimelineDurationTicks } from '../core';
import { transportClock } from '../playback-engine';
import { MarqueeOverlay } from './MarqueeOverlay';
import { TimelineMinimap } from './TimelineMinimap';
import { TimelineOverlayMenus } from './TimelineOverlayMenus';
import styles from './TimelinePanel.module.css';
import { TimelineRuler } from './TimelineRuler';
import { TimelineToolbar } from './TimelineToolbar';
import { TimelineTrackLaneList } from './TimelineTrackLaneList';
import { TrackLabels } from './TrackLabels';
import {
  TrackGapRange,
  computeAnchoredZoomScrollLeft,
  computeMinPxPerSec,
  ticksToPx,
  zoomToPxPerSec,
} from './timelineGeometry';
import { useLanePointerInteraction } from './useLanePointerInteraction';
import { useTimelineShortcutsAndZoom } from './useTimelineShortcutsAndZoom';

interface TimelinePanelProps {
  readonly vuMeterSlot?: React.ReactNode;
}

export function TimelinePanel({ vuMeterSlot }: TimelinePanelProps): React.ReactElement {
  const project = useEditorStore((s) => s.project);
  const projectFilePath = useEditorStore((s) => s.projectFilePath);
  const activeTool = useEditorStore((s) => s.activeTool);
  const setActiveTool = useEditorStore((s) => s.setActiveTool);
  const timelineZoom = useEditorStore((s) => s.timelineZoom);
  const setTimelineZoom = useEditorStore((s) => s.setTimelineZoom);
  const selectedClipIds = useEditorStore((s) => s.selectedClipIds);
  const selectClips = useEditorStore((s) => s.selectClips);
  const viewerMode = useEditorStore((s) => s.viewerMode);
  const setViewerMode = useEditorStore((s) => s.setViewerMode);
  const linkEnabled = useEditorStore((s) => s.linkEnabled);
  const dispatch = useEditorStore((s) => s.dispatch);

  const [selectedMarkerId, setSelectedMarkerId] = useState<string | null>(null);
  const [selectedTransitionId, setSelectedTransitionId] = useState<string | null>(null);
  const [selectedGap, setSelectedGap] = useState<TrackGapRange | null>(null);
  const [clipMenu, setClipMenu] = useState<{
    readonly x: number;
    readonly y: number;
    readonly clip: TimelineClip;
    readonly trackKind: TrackKind;
  } | null>(null);
  const [transitionPicker, setTransitionPicker] = useState<{
    readonly transitionId: string;
    readonly x: number;
    readonly y: number;
  } | null>(null);

  const playheadRef = useRef<HTMLDivElement | null>(null);
  const trackLabelsRef = useRef<HTMLDivElement | null>(null);
  const tracksScrollRef = useRef<HTMLDivElement | null>(null);
  const tracksCanvasRef = useRef<HTMLDivElement | null>(null);
  const syncingScrollRef = useRef<'labels' | 'lanes' | null>(null);
  const pendingScrollLeftRef = useRef<number | null>(null);
  const [viewportWidthPx, setViewportWidthPx] = useState(900);
  const [rulerViewport, setRulerViewport] = useState<{ startPx: number; endPx: number }>({
    startPx: 0,
    endPx: 2400,
  });

  useEffect(() => {
    const el = tracksScrollRef.current;
    if (!el) return;
    const sync = (): void => {
      const w = el.clientWidth || 900;
      const left = el.scrollLeft;
      setViewportWidthPx((prev) => (prev === w ? prev : w));
      const startPx = Math.max(0, Math.floor((left - 600) / 400) * 400);
      const endPx = Math.ceil((left + w + 600) / 400) * 400;
      setRulerViewport((prev) =>
        prev.startPx === startPx && prev.endPx === endPx ? prev : { startPx, endPx }
      );
    };
    sync();
    el.addEventListener('scroll', sync, { passive: true });
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(sync) : null;
    ro?.observe(el);
    return () => {
      el.removeEventListener('scroll', sync);
      ro?.disconnect();
    };
  }, []);

  const timelineDurationTicks = useMemo(() => getTimelineDurationTicks(project), [project]);
  const minPxPerSec = useMemo(
    () => computeMinPxPerSec(timelineDurationTicks, viewportWidthPx),
    [timelineDurationTicks, viewportWidthPx]
  );
  const pxPerSec = zoomToPxPerSec(timelineZoom, minPxPerSec);

  const handleAnchoredZoomChange = useCallback(
    (nextZoom: number): void => {
      const el = tracksScrollRef.current;
      const nextPxPerSec = zoomToPxPerSec(nextZoom, minPxPerSec);
      if (el) {
        pendingScrollLeftRef.current = computeAnchoredZoomScrollLeft({
          scrollLeft: el.scrollLeft,
          clientWidth: el.clientWidth || 900,
          prevPxPerSec: pxPerSec,
          nextPxPerSec,
          playheadTicks: transportClock.getPlayheadTicks(),
        });
      }
      setTimelineZoom(nextZoom);
    },
    [minPxPerSec, pxPerSec, setTimelineZoom]
  );

  const handleLabelsScroll = useCallback((): void => {
    if (syncingScrollRef.current === 'lanes') {
      syncingScrollRef.current = null;
      return;
    }
    if (trackLabelsRef.current && tracksScrollRef.current) {
      syncingScrollRef.current = 'labels';
      tracksScrollRef.current.scrollTop = trackLabelsRef.current.scrollTop;
    }
  }, []);

  const handleLanesScroll = useCallback((): void => {
    if (syncingScrollRef.current === 'labels') {
      syncingScrollRef.current = null;
      return;
    }
    if (trackLabelsRef.current && tracksScrollRef.current) {
      syncingScrollRef.current = 'lanes';
      trackLabelsRef.current.scrollTop = tracksScrollRef.current.scrollTop;
    }
  }, []);

  const totalWidthPx = useMemo(() => {
    const durPx = ticksToPx(timelineDurationTicks, pxPerSec);
    return Math.max(1200, Math.ceil(durPx + 360));
  }, [timelineDurationTicks, pxPerSec]);

  useLayoutEffect(() => {
    if (pendingScrollLeftRef.current !== null && tracksScrollRef.current) {
      tracksScrollRef.current.scrollLeft = pendingScrollLeftRef.current;
      pendingScrollLeftRef.current = null;
    }
  }, [pxPerSec]);

  useEffect(() => {
    return transportClock.subscribe((snap) => {
      const x = ticksToPx(snap.playheadTicks, pxPerSec);
      if (playheadRef.current) {
        playheadRef.current.style.transform = `translateX(${x}px)`;
      }
      const scroller = tracksScrollRef.current;
      if (snap.isPlaying && scroller && scroller.clientWidth > 80) {
        const viewStart = scroller.scrollLeft;
        const viewEnd = viewStart + scroller.clientWidth;
        if (x >= viewEnd - 16 || x < viewStart) {
          scroller.scrollLeft = Math.max(0, x - 24);
        }
      }
    });
  }, [pxPerSec]);

  const { marqueeRect, handleCanvasPointerDown } = useLanePointerInteraction({
    project,
    pxPerSec,
    linkEnabled,
    tracksScrollRef,
    tracksCanvasRef,
    selectClips,
    setSelectedMarkerId,
    setSelectedTransitionId,
    setSelectedGap,
  });

  useTimelineShortcutsAndZoom({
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
  });

  return (
    <section
      className={styles.timeline}
      onPointerDownCapture={(e) => {
        blurFocusedControlIfCanvasClick(e.target);
        if (viewerMode !== 'program') setViewerMode('program');
      }}
    >
      <TimelineToolbar onZoomChange={handleAnchoredZoomChange} />
      <TimelineMinimap
        tracks={project.tracks}
        totalWidthPx={totalWidthPx}
        pxPerSec={pxPerSec}
        tracksScrollRef={tracksScrollRef}
      />
      <div className={styles.timelineBody}>
        <TrackLabels
          tracks={project.tracks}
          scrollRef={trackLabelsRef}
          onScroll={handleLabelsScroll}
        />

        <div
          ref={tracksScrollRef}
          data-tracks-scroll="true"
          className={styles.tracksScroll}
          onScroll={handleLanesScroll}
        >
          <div
            ref={tracksCanvasRef}
            className={styles.tracksCanvas}
            data-lane-bg="true"
            style={{ width: totalWidthPx }}
            onPointerDown={handleCanvasPointerDown}
          >
            <TimelineRuler
              widthPx={totalWidthPx}
              pxPerSec={pxPerSec}
              fps={project.sequence.fps}
              markers={project.markers}
              selectedMarkerId={selectedMarkerId}
              visibleStartPx={rulerViewport.startPx}
              visibleEndPx={rulerViewport.endPx}
              onSelectMarker={(id) => {
                setSelectedMarkerId(id);
                if (id) {
                  selectClips([]);
                  setSelectedTransitionId(null);
                }
              }}
            />
            <TimelineTrackLaneList
              project={project}
              projectFilePath={projectFilePath}
              pxPerSec={pxPerSec}
              tracksScrollRef={tracksScrollRef}
              activeTool={activeTool}
              selectedClipIds={selectedClipIds}
              selectedTransitionId={selectedTransitionId}
              selectedGap={selectedGap}
              selectClips={selectClips}
              dispatch={dispatch}
              onOpenClipMenu={(e, targetClip, kind) => {
                setClipMenu({ x: e.clientX, y: e.clientY, clip: targetClip, trackKind: kind });
              }}
              onSelectTransition={(id, cx, cy) => {
                setSelectedTransitionId(id);
                selectClips([]);
                setSelectedMarkerId(null);
                setTransitionPicker({ transitionId: id, x: cx, y: cy });
              }}
            />
            <MarqueeOverlay rect={marqueeRect} />
            <div ref={playheadRef} className={styles.playhead} />
          </div>
        </div>

        {vuMeterSlot}
      </div>
      <TimelineOverlayMenus
        project={project}
        selectedClipIds={selectedClipIds}
        selectedTransitionId={selectedTransitionId}
        linkEnabled={linkEnabled}
        clipMenu={clipMenu}
        transitionPicker={transitionPicker}
        selectClips={selectClips}
        setSelectedTransitionId={setSelectedTransitionId}
        onCloseClipMenu={() => setClipMenu(null)}
        onCloseTransitionPicker={() => setTransitionPicker(null)}
        dispatch={dispatch}
      />
    </section>
  );
}
