import React from 'react';
import {
  RationalFps,
  TICKS_PER_SECOND,
  TimelineClip,
  TimelineMarker,
  TimelineTrack,
  TrackKind,
  snapTicksToFrame,
} from '../../contracts';
import { TimelineTool } from '../../shared';
import { EditorCommand } from '../core';
import { transportClock } from '../playback-engine';
import { GroupDragPreview, computeGroupDragPreview } from './clipGroupDragHelper';
import {
  findAdjacentCutClip,
  startClipRollDrag,
  startClipSlipDrag,
} from './clipSlipRollInteractions';
import { createEdgeAutoScroller, findTracksScrollContainer } from './timelineAutoScroll';
import { collectSnapTargets, snapTicksWithThreshold } from './timelineGeometry';
import { resolveSelectionIds, toggleSelectionIds } from './timelineLinkHelpers';

export interface ClipPointerContext {
  readonly clip: TimelineClip;
  readonly trackKind: TrackKind;
  readonly trackLocked: boolean;
  readonly trackIndex: number;
  readonly tracks: readonly TimelineTrack[];
  readonly markers: readonly TimelineMarker[];
  readonly pxPerSec: number;
  readonly fps: RationalFps;
  readonly activeTool: TimelineTool;
  readonly snapEnabled: boolean;
  readonly linkEnabled: boolean;
  readonly selectedClipIds: readonly string[];
  readonly selectClips: (ids: readonly string[]) => void;
  readonly setGroupDragPreview: (p: GroupDragPreview | null) => void;
  readonly dispatch: (cmd: EditorCommand) => void;
  readonly beginTransaction: () => void;
  readonly previewCommand: (cmd: EditorCommand) => void;
  readonly commitTransaction: () => void;
}

let suppressedClickClipId: string | null = null;
let suppressedClickExpiry = 0;

function markClipJustDragged(clipId: string): void {
  suppressedClickClipId = clipId;
  suppressedClickExpiry = Date.now() + 250;
}

function consumeClipJustDragged(clipId: string): boolean {
  if (suppressedClickClipId === clipId && Date.now() <= suppressedClickExpiry) {
    suppressedClickClipId = null;
    return true;
  }
  return false;
}

export function handleClipItemClick(
  e: React.MouseEvent<HTMLDivElement>,
  ctx: ClipPointerContext
): void {
  e.stopPropagation();
  const { clip, trackLocked, pxPerSec, fps, activeTool, linkEnabled, selectedClipIds, selectClips, dispatch } = ctx;
  if (consumeClipJustDragged(clip.id)) return;

  if (activeTool === 'blade') {
    if (trackLocked) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const offsetPx = Math.max(2, e.clientX - rect.left);
    const offsetTicks = Math.round((offsetPx / pxPerSec) * TICKS_PER_SECOND);
    const splitAtTicks = snapTicksToFrame(clip.timelineStartTicks + offsetTicks, fps);
    if (
      splitAtTicks > clip.timelineStartTicks &&
      splitAtTicks < clip.timelineStartTicks + clip.durationTicks
    ) {
      dispatch({
        type: 'splitClip',
        clipId: clip.id,
        splitAtTicks,
        rightClipId: `${clip.id}-r-${Date.now()}`,
        splitLinked: linkEnabled && !e.altKey,
      });
    }
    return;
  }

  const targetIds = resolveSelectionIds(clip, linkEnabled, e.altKey);
  if (e.shiftKey || e.ctrlKey || e.metaKey) {
    selectClips(toggleSelectionIds(selectedClipIds, targetIds));
  } else {
    selectClips(targetIds);
  }
}

export function startClipBodyDrag(
  e: React.PointerEvent<HTMLDivElement>,
  ctx: ClipPointerContext
): void {
  const {
    clip, trackKind, trackLocked, trackIndex, tracks, markers,
    pxPerSec, fps, activeTool, snapEnabled, linkEnabled,
    selectedClipIds, selectClips, setGroupDragPreview, dispatch,
  } = ctx;
  if (activeTool === 'blade' || e.button !== 0) return;
  if (activeTool === 'slip' || (e.altKey && e.shiftKey)) {
    startClipSlipDrag(e, ctx);
    return;
  }
  e.stopPropagation();

  const isSingleLinkedPair =
    clip.linkedClipId !== null &&
    selectedClipIds.length === 2 &&
    selectedClipIds.includes(clip.id) &&
    selectedClipIds.includes(clip.linkedClipId);

  let seedClipIds: readonly string[] = selectedClipIds;
  let moveLinked = linkEnabled;

  if (e.altKey && isSingleLinkedPair) {
    seedClipIds = [clip.id];
    moveLinked = false;
    selectClips(seedClipIds);
  } else if (!selectedClipIds.includes(clip.id)) {
    const nextSel = resolveSelectionIds(clip, linkEnabled, e.altKey);
    seedClipIds = nextSel;
    moveLinked = linkEnabled && !e.altKey;
    if (!e.shiftKey && !e.ctrlKey && !e.metaKey) {
      selectClips(nextSel);
    }
  } else if (selectedClipIds.length <= 1) {
    moveLinked = linkEnabled && !e.altKey;
  }

  if (trackLocked) return;

  const startX = e.clientX;
  const startY = e.clientY;
  const targetEl = e.currentTarget;
  const scrollContainer = findTracksScrollContainer(targetEl);
  const origScrollLeft = scrollContainer?.scrollLeft ?? 0;
  const origScrollTop = scrollContainer?.scrollTop ?? 0;
  targetEl.setPointerCapture(e.pointerId);

  let didMove = false;
  let lastClientX = startX;
  let lastClientY = startY;
  let lastAlt = e.altKey;
  let latestPreview: GroupDragPreview | null = null;

  const updateClipDrag = (): void => {
    const scrollDx = (scrollContainer?.scrollLeft ?? 0) - origScrollLeft;
    const scrollDy = (scrollContainer?.scrollTop ?? 0) - origScrollTop;
    const dx = lastClientX - startX + scrollDx;
    const dy = lastClientY - startY + scrollDy;
    if (!didMove && Math.abs(dx) < 3 && Math.abs(dy) < 6) return;
    didMove = true;
    latestPreview = computeGroupDragPreview({
      anchorClip: clip,
      anchorTrackKind: trackKind,
      anchorTrackIndex: trackIndex,
      seedClipIds,
      moveLinked,
      tracks,
      markers,
      playheadTicks: transportClock.getPlayheadTicks(),
      dxPx: dx,
      dyPx: dy,
      pxPerSec,
      fps,
      snapEnabled,
      altKey: lastAlt,
    });
    setGroupDragPreview(latestPreview);
  };

  const scroller = createEdgeAutoScroller(scrollContainer, updateClipDrag);

  const onMove = (moveEvt: PointerEvent): void => {
    lastClientX = moveEvt.clientX;
    lastClientY = moveEvt.clientY;
    lastAlt = moveEvt.altKey;
    scroller.updatePointer(moveEvt.clientX, moveEvt.clientY);
    updateClipDrag();
  };

  const onUp = (upEvt: PointerEvent): void => {
    scroller.stop();
    if (targetEl.hasPointerCapture(upEvt.pointerId)) {
      targetEl.releasePointerCapture(upEvt.pointerId);
    }
    targetEl.removeEventListener('pointermove', onMove);
    targetEl.removeEventListener('pointerup', onUp);
    targetEl.removeEventListener('pointercancel', onUp);
    setGroupDragPreview(null);
    if (didMove) {
      markClipJustDragged(clip.id);
    }
    if (
      didMove &&
      latestPreview &&
      (latestPreview.deltaTicks !== 0 ||
        latestPreview.videoTrackDelta !== 0 ||
        latestPreview.audioTrackDelta !== 0)
    ) {
      dispatch({
        type: 'moveClips',
        clipIds: seedClipIds,
        deltaTicks: latestPreview.deltaTicks,
        videoTrackDelta: latestPreview.videoTrackDelta,
        audioTrackDelta: latestPreview.audioTrackDelta,
        moveLinked,
        overwrite: upEvt.altKey || latestPreview.overwrite,
      });
    }
  };

  targetEl.addEventListener('pointermove', onMove);
  targetEl.addEventListener('pointerup', onUp);
  targetEl.addEventListener('pointercancel', onUp);
}

export function startClipTrimDrag(
  e: React.PointerEvent<HTMLDivElement>,
  edge: 'in' | 'out',
  ctx: ClipPointerContext
): void {
  const {
    clip, trackLocked, tracks, markers, pxPerSec, fps, activeTool,
    snapEnabled, linkEnabled, selectClips, beginTransaction, previewCommand, commitTransaction,
  } = ctx;
  if (trackLocked || activeTool === 'blade' || e.button !== 0) return;
  if (e.altKey && !e.shiftKey) {
    const partner = findAdjacentCutClip(tracks, clip, edge);
    if (partner) {
      startClipRollDrag(e, edge, partner, ctx);
      return;
    }
  }
  e.stopPropagation();
  const effectiveLink = linkEnabled && !e.altKey;
  selectClips(resolveSelectionIds(clip, linkEnabled, e.altKey));
  const startX = e.clientX;
  const origBoundary =
    edge === 'in' ? clip.timelineStartTicks : clip.timelineStartTicks + clip.durationTicks;
  const targetEl = e.currentTarget;
  const scrollEl = findTracksScrollContainer(targetEl);
  const startScrollLeft = scrollEl?.scrollLeft ?? 0;
  let lastClientX = e.clientX;
  targetEl.setPointerCapture(e.pointerId);
  beginTransaction();

  const applyTrimAt = (clientX: number): void => {
    const scrollDeltaPx = (scrollEl?.scrollLeft ?? 0) - startScrollLeft;
    const dx = clientX - startX + scrollDeltaPx;
    const deltaTicks = Math.round((dx / pxPerSec) * TICKS_PER_SECOND);
    let nextBoundary = snapTicksToFrame(Math.max(0, origBoundary + deltaTicks), fps);
    if (snapEnabled) {
      const targets = collectSnapTargets(tracks, clip.id, transportClock.getPlayheadTicks(), markers);
      nextBoundary = snapTicksWithThreshold(nextBoundary, targets, pxPerSec);
    }
    previewCommand({
      type: 'trimClip',
      clipId: clip.id,
      edge,
      newBoundaryTicks: nextBoundary,
      ripple: activeTool === 'ripple',
      trimLinked: effectiveLink,
    });
  };

  const scroller = createEdgeAutoScroller(scrollEl, () => applyTrimAt(lastClientX));

  const onMove = (moveEvt: PointerEvent): void => {
    lastClientX = moveEvt.clientX;
    scroller.updatePointer(moveEvt.clientX, moveEvt.clientY);
    applyTrimAt(moveEvt.clientX);
  };

  const onUp = (upEvt: PointerEvent): void => {
    scroller.stop();
    if (targetEl.hasPointerCapture(upEvt.pointerId)) {
      targetEl.releasePointerCapture(upEvt.pointerId);
    }
    targetEl.removeEventListener('pointermove', onMove);
    targetEl.removeEventListener('pointerup', onUp);
    targetEl.removeEventListener('pointercancel', onUp);
    commitTransaction();
  };

  targetEl.addEventListener('pointermove', onMove);
  targetEl.addEventListener('pointerup', onUp);
  targetEl.addEventListener('pointercancel', onUp);
}
