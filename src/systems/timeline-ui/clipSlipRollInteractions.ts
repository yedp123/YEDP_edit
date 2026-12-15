import React from 'react';
import {
  TICKS_PER_SECOND,
  TimelineClip,
  TimelineTrack,
  snapTicksToFrame,
} from '../../contracts';
import { transportClock } from '../playback-engine';
import type { ClipPointerContext } from './clipPointerInteractions';
import { createEdgeAutoScroller, findTracksScrollContainer } from './timelineAutoScroll';
import { collectSnapTargets, snapTicksWithThreshold } from './timelineGeometry';
import { resolveSelectionIds } from './timelineLinkHelpers';

export function findAdjacentCutClip(
  tracks: readonly TimelineTrack[],
  clip: TimelineClip,
  edge: 'in' | 'out'
): TimelineClip | null {
  const track = tracks.find((t) => t.id === clip.trackId);
  if (!track || track.locked) return null;
  if (edge === 'in') {
    return (
      track.clips.find(
        (c) => c.id !== clip.id && c.timelineStartTicks + c.durationTicks === clip.timelineStartTicks
      ) ?? null
    );
  }
  const clipEnd = clip.timelineStartTicks + clip.durationTicks;
  return track.clips.find((c) => c.id !== clip.id && c.timelineStartTicks === clipEnd) ?? null;
}

export function startClipSlipDrag(
  e: React.PointerEvent<HTMLDivElement>,
  ctx: ClipPointerContext
): void {
  const {
    clip,
    trackLocked,
    pxPerSec,
    linkEnabled,
    selectClips,
    beginTransaction,
    previewCommand,
    commitTransaction,
  } = ctx;
  if (trackLocked || e.button !== 0 || clip.title || clip.isAdjustment || clip.params.freezeFrame) {
    return;
  }
  e.stopPropagation();
  selectClips(resolveSelectionIds(clip, linkEnabled, false));

  const startX = e.clientX;
  const origSourceIn = clip.sourceInTicks;
  const speed = clip.params.speed > 0 ? clip.params.speed : 1;
  const targetEl = e.currentTarget;
  targetEl.setPointerCapture(e.pointerId);
  beginTransaction();

  const onMove = (moveEvt: PointerEvent): void => {
    const dx = moveEvt.clientX - startX;
    const deltaTimelineTicks = Math.round((dx / pxPerSec) * TICKS_PER_SECOND);
    const deltaSourceTicks = Math.round(deltaTimelineTicks * speed);
    const nextSourceIn = Math.max(0, origSourceIn - deltaSourceTicks);
    previewCommand({
      type: 'slipClip',
      clipId: clip.id,
      newSourceInTicks: nextSourceIn,
      slipLinked: linkEnabled,
    });
  };

  const onUp = (upEvt: PointerEvent): void => {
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

export function startClipRollDrag(
  e: React.PointerEvent<HTMLDivElement>,
  edge: 'in' | 'out',
  partnerClip: TimelineClip,
  ctx: ClipPointerContext
): void {
  const {
    clip,
    trackLocked,
    tracks,
    markers,
    pxPerSec,
    fps,
    snapEnabled,
    linkEnabled,
    selectClips,
    beginTransaction,
    previewCommand,
    commitTransaction,
  } = ctx;
  if (trackLocked || e.button !== 0) return;
  e.stopPropagation();

  const leftClip = edge === 'in' ? partnerClip : clip;
  const rightClip = edge === 'in' ? clip : partnerClip;
  selectClips([leftClip.id, rightClip.id]);

  const startX = e.clientX;
  const origCut = leftClip.timelineStartTicks + leftClip.durationTicks;
  const targetEl = e.currentTarget;
  const scrollEl = findTracksScrollContainer(targetEl);
  const startScrollLeft = scrollEl?.scrollLeft ?? 0;
  let lastClientX = e.clientX;
  const excludeIds = new Set([leftClip.id, rightClip.id]);
  targetEl.setPointerCapture(e.pointerId);
  beginTransaction();

  const applyRollAt = (clientX: number): void => {
    const scrollDeltaPx = (scrollEl?.scrollLeft ?? 0) - startScrollLeft;
    const dx = clientX - startX + scrollDeltaPx;
    const deltaTicks = Math.round((dx / pxPerSec) * TICKS_PER_SECOND);
    let nextCut = snapTicksToFrame(Math.max(0, origCut + deltaTicks), fps);
    if (snapEnabled) {
      const targets = collectSnapTargets(tracks, excludeIds, transportClock.getPlayheadTicks(), markers);
      nextCut = snapTicksWithThreshold(nextCut, targets, pxPerSec);
    }
    previewCommand({
      type: 'rollEdit',
      leftClipId: leftClip.id,
      rightClipId: rightClip.id,
      newCutTicks: nextCut,
      rollLinked: linkEnabled,
    });
  };

  const scroller = createEdgeAutoScroller(scrollEl, () => applyRollAt(lastClientX));

  const onMove = (moveEvt: PointerEvent): void => {
    lastClientX = moveEvt.clientX;
    scroller.updatePointer(moveEvt.clientX, moveEvt.clientY);
    applyRollAt(moveEvt.clientX);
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
