import {
  DEFAULT_TRACK_HEIGHT_PX,
  RationalFps,
  TICKS_PER_SECOND,
  Ticks,
  TimelineClip,
  TimelineMarker,
  TimelineTrack,
  TrackKind,
  snapTicksToFrame,
} from '../../contracts';
import {
  computeGroupClampedDeltaTicks,
  resolveEffectiveGroupTrackDeltas,
} from '../core';
import { collectSnapTargets, snapTicksWithThreshold, ticksToPx } from './timelineGeometry';

const SEAM_BAR_HEIGHT_PX = 6;

export interface ClipVisualDragOffset {
  readonly dxPx: number;
  readonly dyPx: number;
  readonly overwrite: boolean;
}

export interface GroupDragPreview {
  readonly movingClipIds: ReadonlySet<string>;
  readonly deltaTicks: Ticks;
  readonly videoTrackDelta: number;
  readonly audioTrackDelta: number;
  readonly dxPx: number;
  readonly dyByClipId: ReadonlyMap<string, number>;
  readonly overwrite: boolean;
}

function computeTrackTopOffsets(tracks: readonly TimelineTrack[]): number[] {
  const tops: number[] = [];
  let y = 0;
  for (let i = 0; i < tracks.length; i++) {
    tops.push(y);
    const cur = tracks[i]!;
    y += cur.heightPx ?? DEFAULT_TRACK_HEIGHT_PX;
    const next = tracks[i + 1];
    if (cur.kind === 'video' && next?.kind === 'audio') {
      y += SEAM_BAR_HEIGHT_PX;
    }
  }
  return tops;
}

export function resolveEffectiveMovingSet(
  tracks: readonly TimelineTrack[],
  seedClipIds: readonly string[],
  moveLinked: boolean
): { readonly clip: TimelineClip; readonly trackIdx: number; readonly kind: TrackKind }[] {
  const byId = new Map<string, { clip: TimelineClip; trackIdx: number; kind: TrackKind }>();
  for (let i = 0; i < tracks.length; i++) {
    const t = tracks[i]!;
    if (t.locked) continue;
    for (const c of t.clips) {
      byId.set(c.id, { clip: c, trackIdx: i, kind: t.kind });
    }
  }
  const seen = new Set<string>();
  const out: { clip: TimelineClip; trackIdx: number; kind: TrackKind }[] = [];
  const add = (id: string): void => {
    if (seen.has(id)) return;
    const e = byId.get(id);
    if (!e) return;
    seen.add(id);
    out.push(e);
    if (moveLinked && e.clip.linkedClipId !== null) add(e.clip.linkedClipId);
  };
  for (const id of seedClipIds) add(id);
  return out;
}

export function computeGroupDragPreview(params: {
  readonly anchorClip: TimelineClip;
  readonly anchorTrackKind: TrackKind;
  readonly anchorTrackIndex: number;
  readonly seedClipIds: readonly string[];
  readonly moveLinked: boolean;
  readonly tracks: readonly TimelineTrack[];
  readonly markers: readonly TimelineMarker[];
  readonly playheadTicks: Ticks;
  readonly dxPx: number;
  readonly dyPx: number;
  readonly pxPerSec: number;
  readonly fps: RationalFps;
  readonly snapEnabled: boolean;
  readonly altKey: boolean;
}): GroupDragPreview {
  const {
    anchorClip,
    anchorTrackKind,
    anchorTrackIndex,
    seedClipIds,
    moveLinked,
    tracks,
    markers,
    playheadTicks,
    dxPx,
    dyPx,
    pxPerSec,
    fps,
    snapEnabled,
    altKey,
  } = params;

  const rawMoving = resolveEffectiveMovingSet(tracks, seedClipIds, moveLinked);
  const movingClipIds = new Set(rawMoving.map((m) => m.clip.id));
  const tops = computeTrackTopOffsets(tracks);

  const origTop = tops[anchorTrackIndex] ?? 0;
  const origH = tracks[anchorTrackIndex]?.heightPx ?? DEFAULT_TRACK_HEIGHT_PX;
  const probeCenterY = origTop + origH * 0.5 + dyPx;

  let candidateIdx = anchorTrackIndex;
  let bestDist = Infinity;
  for (let i = 0; i < tracks.length; i++) {
    const t = tracks[i]!;
    if (t.kind !== anchorTrackKind) continue;
    const h = t.heightPx ?? DEFAULT_TRACK_HEIGHT_PX;
    const center = (tops[i] ?? 0) + h * 0.5;
    const dist = Math.abs(probeCenterY - center);
    if (dist < bestDist) {
      bestDist = dist;
      candidateIdx = i;
    }
  }

  const kindIndices: number[] = [];
  for (let i = 0; i < tracks.length; i++) {
    if (tracks[i]!.kind === anchorTrackKind) kindIndices.push(i);
  }
  const rawTrackDelta =
    kindIndices.indexOf(candidateIdx) - kindIndices.indexOf(anchorTrackIndex);

  const { videoTrackDelta, audioTrackDelta } = resolveEffectiveGroupTrackDeltas(
    tracks,
    rawMoving,
    anchorTrackKind === 'video' ? rawTrackDelta : 0,
    anchorTrackKind === 'audio' ? rawTrackDelta : 0
  );

  const videoIndices: number[] = [];
  const audioIndices: number[] = [];
  for (let i = 0; i < tracks.length; i++) {
    if (tracks[i]!.kind === 'video') videoIndices.push(i);
    else audioIndices.push(i);
  }

  const movingWithDest = rawMoving.map((m) => {
    const indices = m.kind === 'video' ? videoIndices : audioIndices;
    const tDelta = m.kind === 'video' ? videoTrackDelta : audioTrackDelta;
    const destTrackIdx = tDelta === 0 ? m.trackIdx : indices[indices.indexOf(m.trackIdx) + tDelta]!;
    return { clip: m.clip, srcTrackIdx: m.trackIdx, destTrackIdx };
  });

  const rawDeltaTicks = Math.round((dxPx / pxPerSec) * TICKS_PER_SECOND);
  let desiredDelta = snapTicksToFrame(rawDeltaTicks, fps);

  if (snapEnabled) {
    const targets = collectSnapTargets(tracks, movingClipIds, playheadTicks, markers);
    const anchorStart = Math.max(0, anchorClip.timelineStartTicks + desiredDelta);
    const snappedStart = snapTicksWithThreshold(anchorStart, targets, pxPerSec);
    if (snappedStart !== anchorStart) {
      desiredDelta = snappedStart - anchorClip.timelineStartTicks;
    } else {
      const anchorEnd = Math.max(0, anchorClip.timelineStartTicks + anchorClip.durationTicks + desiredDelta);
      const snappedEnd = snapTicksWithThreshold(anchorEnd, targets, pxPerSec);
      if (snappedEnd !== anchorEnd) {
        desiredDelta = snappedEnd - (anchorClip.timelineStartTicks + anchorClip.durationTicks);
      }
    }
  }

  let minStart = Infinity;
  for (const m of rawMoving) {
    if (m.clip.timelineStartTicks < minStart) minStart = m.clip.timelineStartTicks;
  }
  const finalDelta = altKey
    ? Math.max(minStart === Infinity ? 0 : -minStart, snapTicksToFrame(desiredDelta, fps))
    : computeGroupClampedDeltaTicks({
        tracks,
        moving: movingWithDest,
        movingIdSet: movingClipIds,
        desiredDeltaTicks: desiredDelta,
        fps,
      });

  const dyByClipId = new Map<string, number>();
  for (const m of movingWithDest) {
    dyByClipId.set(m.clip.id, (tops[m.destTrackIdx] ?? 0) - (tops[m.srcTrackIdx] ?? 0));
  }

  return {
    movingClipIds,
    deltaTicks: finalDelta,
    videoTrackDelta,
    audioTrackDelta,
    dxPx: ticksToPx(finalDelta, pxPerSec),
    dyByClipId,
    overwrite: altKey,
  };
}
