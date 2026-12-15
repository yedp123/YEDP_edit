import {
  RationalFps,
  TICKS_PER_SECOND,
  Ticks,
  TimelineMarker,
  TimelineTrack,
  snapTicksToFrame,
} from '../../contracts';

export const MAX_TIMELINE_PX_PER_SEC = 2400;
export const DEFAULT_MIN_PX_PER_SEC = 6;

export function computeMinPxPerSec(
  timelineDurationTicks: Ticks,
  viewportWidthPx = 900
): number {
  const durSec = Math.max(20, timelineDurationTicks / TICKS_PER_SECOND);
  const fitPxPerSec = Math.max(0.02, (Math.max(300, viewportWidthPx) * 0.88) / durSec);
  return Math.min(DEFAULT_MIN_PX_PER_SEC, fitPxPerSec);
}

export function zoomToPxPerSec(zoom: number, minPxPerSec = DEFAULT_MIN_PX_PER_SEC): number {
  const safeMin = Math.max(0.02, Math.min(DEFAULT_MIN_PX_PER_SEC, minPxPerSec));
  const t = Math.max(0, Math.min(1, zoom / 100));
  return safeMin * Math.pow(MAX_TIMELINE_PX_PER_SEC / safeMin, t);
}

export function pxPerSecToZoom(
  pxPerSec: number,
  minPxPerSec = DEFAULT_MIN_PX_PER_SEC
): number {
  const safeMin = Math.max(0.02, Math.min(DEFAULT_MIN_PX_PER_SEC, minPxPerSec));
  const clamped = Math.max(safeMin, Math.min(MAX_TIMELINE_PX_PER_SEC, pxPerSec));
  const t = Math.log(clamped / safeMin) / Math.log(MAX_TIMELINE_PX_PER_SEC / safeMin);
  return Math.max(0, Math.min(100, Math.round(t * 1000) / 10));
}

export function computeAnchoredZoomScrollLeft(opts: {
  readonly scrollLeft: number;
  readonly clientWidth: number;
  readonly prevPxPerSec: number;
  readonly nextPxPerSec: number;
  readonly playheadTicks: Ticks;
}): number {
  const { scrollLeft, clientWidth, prevPxPerSec, nextPxPerSec, playheadTicks } = opts;
  const playheadPx = ticksToPx(playheadTicks, prevPxPerSec);
  const playheadVisible = playheadPx >= scrollLeft && playheadPx <= scrollLeft + clientWidth;
  const anchorOffsetPx = playheadVisible ? playheadPx - scrollLeft : clientWidth * 0.5;
  const anchorTicks = playheadVisible
    ? playheadTicks
    : Math.max(0, Math.round(((scrollLeft + anchorOffsetPx) / prevPxPerSec) * TICKS_PER_SECOND));
  return Math.max(0, ticksToPx(anchorTicks, nextPxPerSec) - anchorOffsetPx);
}

export function ticksToPx(ticks: Ticks, pxPerSec: number): number {
  return (ticks / TICKS_PER_SECOND) * pxPerSec;
}

export function pxToTicks(px: number, pxPerSec: number, fps: RationalFps): Ticks {
  const raw = Math.max(0, Math.round((px / pxPerSec) * TICKS_PER_SECOND));
  return snapTicksToFrame(raw, fps);
}

export interface TrackGapRange {
  readonly trackId: string;
  readonly startTicks: Ticks;
  readonly endTicks: Ticks;
}

export function findGapAtTrackTicks(
  track: TimelineTrack,
  ticks: Ticks
): TrackGapRange | null {
  if (track.clips.length === 0 || ticks < 0) return null;
  const sorted = track.clips
    .slice()
    .sort((a, b) => a.timelineStartTicks - b.timelineStartTicks);
  let cursor = 0;
  for (const clip of sorted) {
    if (clip.timelineStartTicks > cursor) {
      if (ticks >= cursor && ticks <= clip.timelineStartTicks) {
        return { trackId: track.id, startTicks: cursor, endTicks: clip.timelineStartTicks };
      }
    }
    cursor = Math.max(cursor, clip.timelineStartTicks + clip.durationTicks);
  }
  return null;
}

export function collectSnapTargets(
  tracks: readonly TimelineTrack[],
  excludeClipIds: string | ReadonlySet<string> | null,
  playheadTicks: Ticks,
  markers: readonly TimelineMarker[] = []
): Ticks[] {
  const targets: Ticks[] = [0, playheadTicks];
  for (const m of markers) {
    targets.push(m.positionTicks);
  }
  for (const track of tracks) {
    for (const clip of track.clips) {
      if (
        excludeClipIds !== null &&
        (typeof excludeClipIds === 'string'
          ? clip.id === excludeClipIds
          : excludeClipIds.has(clip.id))
      ) {
        continue;
      }
      targets.push(clip.timelineStartTicks);
      targets.push(clip.timelineStartTicks + clip.durationTicks);
    }
  }
  return targets;
}

export function snapTicksWithThreshold(
  candidateTicks: Ticks,
  targets: readonly Ticks[],
  pxPerSec: number,
  thresholdPx = 8
): Ticks {
  const thresholdTicks = Math.round((thresholdPx / pxPerSec) * TICKS_PER_SECOND);
  let best = candidateTicks;
  let bestDist = thresholdTicks + 1;
  for (const t of targets) {
    const dist = Math.abs(candidateTicks - t);
    if (dist <= thresholdTicks && dist < bestDist) {
      bestDist = dist;
      best = t;
    }
  }
  return best;
}
