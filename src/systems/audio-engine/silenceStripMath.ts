import {
  RationalFps,
  TICKS_PER_SECOND,
  Ticks,
  TimelineClip,
  computeClipSourceTicks,
  snapTicksToFrame,
  ticksPerFrame,
} from '../../contracts';

export interface SilenceStripOptions {
  /** Minimum contiguous silence duration in ms before cutting (150..2000) */
  readonly minSilenceMs: number;
  /** Silence threshold in dBFS (-55..-18) */
  readonly thresholdDb: number;
  /** Safety padding kept on each side of speech in ms (0..300) */
  readonly paddingMs: number;
}

export const DEFAULT_SILENCE_STRIP_OPTIONS: SilenceStripOptions = Object.freeze({
  minSilenceMs: 450,
  thresholdDb: -34,
  paddingMs: 100,
});

export interface DetectedSilenceResult {
  readonly ranges: readonly { readonly startTicks: Ticks; readonly endTicks: Ticks }[];
  readonly totalRemovedTicks: Ticks;
}

export function detectSilentRangesFromPeaks(opts: {
  readonly peaks: ArrayLike<number>;
  readonly assetDurationTicks: Ticks;
  readonly clip: TimelineClip;
  readonly options: SilenceStripOptions;
  readonly fps: RationalFps;
}): DetectedSilenceResult {
  const { peaks, assetDurationTicks, clip, options, fps } = opts;
  const n = peaks.length;
  if (n === 0 || assetDurationTicks <= 0 || clip.durationTicks <= 0) {
    return { ranges: [], totalRemovedTicks: 0 };
  }

  const thresholdLin = Math.pow(10, Math.max(-60, Math.min(-10, options.thresholdDb)) / 20);
  const tpf = ticksPerFrame(fps);
  const stepTicks = Math.max(tpf, Math.round(TICKS_PER_SECOND / 25));
  const minSilenceTicks = Math.round((Math.max(100, options.minSilenceMs) / 1000) * TICKS_PER_SECOND);
  const padTicks = Math.round((Math.max(0, options.paddingMs) / 1000) * TICKS_PER_SECOND);

  const rawSilent: { start: Ticks; end: Ticks }[] = [];
  let silStart: Ticks | null = null;

  for (let offset = 0; offset < clip.durationTicks; offset += stepTicks) {
    const srcTicks = computeClipSourceTicks(clip, clip.timelineStartTicks + offset);
    const idx = Math.max(0, Math.min(n - 1, Math.floor((srcTicks / assetDurationTicks) * n)));
    const amp = peaks[idx] ?? 0;
    const tPos = clip.timelineStartTicks + offset;

    if (amp < thresholdLin) {
      if (silStart === null) silStart = tPos;
    } else if (silStart !== null) {
      rawSilent.push({ start: silStart, end: tPos });
      silStart = null;
    }
  }
  if (silStart !== null) {
    rawSilent.push({ start: silStart, end: clip.timelineStartTicks + clip.durationTicks });
  }

  const ranges: { startTicks: Ticks; endTicks: Ticks }[] = [];
  let totalRemovedTicks = 0;

  for (const seg of rawSilent) {
    if (seg.end - seg.start < minSilenceTicks) continue;
    const paddedStart = snapTicksToFrame(seg.start + padTicks, fps);
    const paddedEnd = snapTicksToFrame(seg.end - padTicks, fps);
    if (paddedEnd - paddedStart >= tpf) {
      ranges.push({ startTicks: paddedStart, endTicks: paddedEnd });
      totalRemovedTicks += paddedEnd - paddedStart;
    }
  }

  return { ranges, totalRemovedTicks };
}
