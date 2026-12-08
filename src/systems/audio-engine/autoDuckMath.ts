import {
  KeyframePoint,
  RationalFps,
  TICKS_PER_SECOND,
  Ticks,
  TimelineClip,
  computeClipSourceTicks,
  snapTicksToFrame,
  ticksPerFrame,
} from '../../contracts';
import { computeClipKeyframeTimeTicks } from '../core';

export interface AutoDuckOptions {
  /** Duck gain reduction in dB (-6 to -20) */
  readonly duckAmountDb: number;
  /** Dialogue detection sensitivity (0..100) */
  readonly sensitivity: number;
  /** Pre-roll fade-down time in ms (50..500) */
  readonly attackMs: number;
  /** Fade-back-up time after dialogue ends in ms (150..1200) */
  readonly releaseMs: number;
}

export const DEFAULT_AUTO_DUCK_OPTIONS: AutoDuckOptions = Object.freeze({
  duckAmountDb: -12,
  sensitivity: 55,
  attackMs: 180,
  releaseMs: 450,
});

export interface DialogueActivitySpan {
  readonly startTicks: Ticks;
  readonly endTicks: Ticks;
}

export function detectDialogueActivitySpans(
  peaks: ArrayLike<number>,
  assetDurationTicks: Ticks,
  clip: TimelineClip,
  sensitivity: number,
  fps: RationalFps
): DialogueActivitySpan[] {
  const n = peaks.length;
  if (n === 0 || assetDurationTicks <= 0 || clip.durationTicks <= 0) return [];

  const threshold = Math.max(0.03, 0.18 - (Math.max(0, Math.min(100, sensitivity)) / 100) * 0.14);
  const stepTicks = Math.max(ticksPerFrame(fps), Math.round(TICKS_PER_SECOND / 20));
  const mergeGapTicks = Math.round(0.28 * TICKS_PER_SECOND);

  const rawSpans: DialogueActivitySpan[] = [];
  let activeStart: Ticks | null = null;

  for (let offset = 0; offset < clip.durationTicks; offset += stepTicks) {
    const srcTicks = computeClipSourceTicks(clip, clip.timelineStartTicks + offset);
    const idx = Math.max(0, Math.min(n - 1, Math.floor((srcTicks / assetDurationTicks) * n)));
    const amp = peaks[idx] ?? 0;
    const tPos = clip.timelineStartTicks + offset;

    if (amp >= threshold) {
      if (activeStart === null) activeStart = tPos;
    } else if (activeStart !== null) {
      rawSpans.push({ startTicks: activeStart, endTicks: tPos });
      activeStart = null;
    }
  }

  if (activeStart !== null) {
    rawSpans.push({
      startTicks: activeStart,
      endTicks: clip.timelineStartTicks + clip.durationTicks,
    });
  }

  if (rawSpans.length === 0) return [];
  const merged: DialogueActivitySpan[] = [rawSpans[0]!];
  for (let i = 1; i < rawSpans.length; i++) {
    const cur = rawSpans[i]!;
    const prev = merged[merged.length - 1]!;
    if (cur.startTicks - prev.endTicks <= mergeGapTicks) {
      merged[merged.length - 1] = { startTicks: prev.startTicks, endTicks: cur.endTicks };
    } else {
      merged.push(cur);
    }
  }
  return merged;
}

export function buildAutoDuckVolumeKeyframes(opts: {
  readonly targetClip: TimelineClip;
  readonly baseVolumeDb: number;
  readonly spans: readonly DialogueActivitySpan[];
  readonly options: AutoDuckOptions;
  readonly fps: RationalFps;
}): KeyframePoint[] {
  const { targetClip, baseVolumeDb, spans, options, fps } = opts;
  const clipStart = targetClip.timelineStartTicks;
  const clipEnd = clipStart + targetClip.durationTicks;
  const attackTicks = Math.round((Math.max(40, options.attackMs) / 1000) * TICKS_PER_SECOND);
  const releaseTicks = Math.round((Math.max(80, options.releaseMs) / 1000) * TICKS_PER_SECOND);
  const duckedDb = Math.max(-48, Math.min(12, baseVolumeDb + options.duckAmountDb));

  const clipped = spans
    .map((s) => ({
      start: Math.max(clipStart, s.startTicks),
      end: Math.min(clipEnd, s.endTicks),
    }))
    .filter((s) => s.end > s.start)
    .sort((a, b) => a.start - b.start);

  if (clipped.length === 0) return [];

  // Merge spans whose attack/release envelopes would overlap
  const regions: { start: Ticks; end: Ticks }[] = [clipped[0]!];
  for (let i = 1; i < clipped.length; i++) {
    const cur = clipped[i]!;
    const prev = regions[regions.length - 1]!;
    if (cur.start - attackTicks <= prev.end + releaseTicks) {
      prev.end = Math.max(prev.end, cur.end);
    } else {
      regions.push({ ...cur });
    }
  }

  const toSourceOffset = (timelineTicks: Ticks): Ticks => {
    const clampedTl = Math.max(clipStart, Math.min(clipEnd, timelineTicks));
    const snappedTl = clipStart + snapTicksToFrame(clampedTl - clipStart, fps);
    return computeClipKeyframeTimeTicks(targetClip, snappedTl);
  };

  const rawPoints: KeyframePoint[] = [];
  const pushPt = (tTicks: Ticks, value: number): void => {
    const off = toSourceOffset(tTicks);
    const prev = rawPoints[rawPoints.length - 1];
    if (prev && prev.sourceOffsetTicks === off) {
      rawPoints[rawPoints.length - 1] = { sourceOffsetTicks: off, value, easing: 'ease-in-out' };
      return;
    }
    rawPoints.push({ sourceOffsetTicks: off, value, easing: 'ease-in-out' });
  };

  for (const reg of regions) {
    const preStart = Math.max(clipStart, reg.start - attackTicks);
    const postEnd = Math.min(clipEnd, reg.end + releaseTicks);
    if (preStart < reg.start) pushPt(preStart, baseVolumeDb);
    pushPt(reg.start, duckedDb);
    if (reg.end > reg.start) pushPt(reg.end, duckedDb);
    if (postEnd > reg.end) pushPt(postEnd, baseVolumeDb);
  }

  // Strip redundant flat-line middle keyframes (keep transitions only)
  const deduped: KeyframePoint[] = [];
  for (let i = 0; i < rawPoints.length; i++) {
    const pt = rawPoints[i]!;
    const prev = deduped[deduped.length - 1];
    const next = rawPoints[i + 1];
    if (
      prev &&
      next &&
      Math.abs(prev.value - pt.value) < 0.01 &&
      Math.abs(next.value - pt.value) < 0.01
    ) {
      continue;
    }
    deduped.push(pt);
  }
  deduped.sort((a, b) => a.sourceOffsetTicks - b.sourceOffsetTicks);
  return deduped;
}
