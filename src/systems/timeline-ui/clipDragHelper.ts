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
import { clampClipStartToTrack } from '../core';
import { collectSnapTargets, snapTicksWithThreshold, ticksToPx } from './timelineGeometry';

export const LANE_HEIGHT_PX = DEFAULT_TRACK_HEIGHT_PX;
const SEAM_BAR_HEIGHT_PX = 6;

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

export interface ClipDragPreview {
  readonly targetTrackId: string;
  readonly nextStartTicks: Ticks;
  readonly dxPx: number;
  readonly dyPx: number;
  readonly overwrite: boolean;
}

export function computeClipDragPreview(params: {
  readonly clip: TimelineClip;
  readonly trackKind: TrackKind;
  readonly trackIndex: number;
  readonly tracks: readonly TimelineTrack[];
  readonly markers: readonly TimelineMarker[];
  readonly playheadTicks: Ticks;
  readonly origStartTicks: Ticks;
  readonly dxPx: number;
  readonly dyPx: number;
  readonly pxPerSec: number;
  readonly fps: RationalFps;
  readonly snapEnabled: boolean;
  readonly altKey: boolean;
}): ClipDragPreview {
  const {
    clip,
    trackKind,
    trackIndex,
    tracks,
    markers,
    playheadTicks,
    origStartTicks,
    dxPx,
    dyPx,
    pxPerSec,
    fps,
    snapEnabled,
    altKey,
  } = params;

  const tops = computeTrackTopOffsets(tracks);
  const origTop = tops[trackIndex] ?? 0;
  const origH = tracks[trackIndex]?.heightPx ?? DEFAULT_TRACK_HEIGHT_PX;
  const probeCenterY = origTop + origH * 0.5 + dyPx;

  let candidateIdx = trackIndex;
  let bestDist = Infinity;
  for (let i = 0; i < tracks.length; i++) {
    const t = tracks[i]!;
    if (t.kind !== trackKind) continue;
    const h = t.heightPx ?? DEFAULT_TRACK_HEIGHT_PX;
    const center = (tops[i] ?? 0) + h * 0.5;
    const dist = Math.abs(probeCenterY - center);
    if (dist < bestDist) {
      bestDist = dist;
      candidateIdx = i;
    }
  }

  const candidateTrack = tracks[candidateIdx];
  const canSwitch =
    candidateTrack !== undefined && candidateTrack.kind === trackKind && !candidateTrack.locked;

  const resolvedIdx = canSwitch ? candidateIdx : trackIndex;
  const destTrack = tracks[resolvedIdx]!;

  const deltaTicks = Math.round((dxPx / pxPerSec) * TICKS_PER_SECOND);
  let nextStart = snapTicksToFrame(Math.max(0, origStartTicks + deltaTicks), fps);

  if (snapEnabled) {
    const targets = collectSnapTargets(tracks, clip.id, playheadTicks, markers);
    nextStart = snapTicksWithThreshold(nextStart, targets, pxPerSec);
  }

  if (!altKey) {
    nextStart = clampClipStartToTrack(destTrack.clips, clip.id, nextStart, clip.durationTicks, fps);
  }

  return {
    targetTrackId: destTrack.id,
    nextStartTicks: nextStart,
    dxPx: ticksToPx(nextStart - origStartTicks, pxPerSec),
    dyPx: (tops[resolvedIdx] ?? origTop) - origTop,
    overwrite: altKey,
  };
}
