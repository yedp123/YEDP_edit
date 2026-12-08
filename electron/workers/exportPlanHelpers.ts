import {
  ClipTransition,
  ProjectState,
  TimelineClip,
  TimelineTrack,
} from '../../src/contracts/project-types';
import { Ticks, ticksToSeconds } from '../../src/contracts/time';

export interface SlicedExportClip {
  readonly relStartTicks: Ticks;
  readonly sliceOffsetTicks: Ticks;
  readonly effDurTicks: Ticks;
  readonly effSourceInTicks: Ticks;
  readonly sourceSpanTicks: Ticks;
  readonly clipSpeed: number;
  readonly clipReversed: boolean;
  readonly isFreeze: boolean;
}

export function isTrackAudible(track: TimelineTrack, anySolo: boolean): boolean {
  if (track.muted) return false;
  if (anySolo && !track.solo) return false;
  return true;
}

export function getTimelineMaxTicks(project: ProjectState): Ticks {
  let maxTicks = 0;
  for (const track of project.tracks) {
    for (const clip of track.clips) {
      const end = clip.timelineStartTicks + clip.durationTicks;
      if (end > maxTicks) maxTicks = end;
    }
  }
  return maxTicks;
}

export function findFadeDurationsSec(
  clip: TimelineClip,
  transitions: readonly ClipTransition[],
  sliceStartOffsetTicks: Ticks,
  sliceDurTicks: Ticks
): { fadeInSec: number; fadeOutSec: number } {
  let fadeInTicks = clip.fadeInTicks ?? 0;
  let fadeOutTicks = clip.fadeOutTicks ?? 0;
  const halfTicks = Math.floor(clip.durationTicks * 0.5);
  for (const tr of transitions) {
    const dur = Math.min(halfTicks, tr.durationTicks);
    if (tr.toClipId === clip.id && dur > fadeInTicks) fadeInTicks = dur;
    if (tr.fromClipId === clip.id && dur > fadeOutTicks) fadeOutTicks = dur;
  }
  const remFadeInTicks = Math.max(0, Math.min(sliceDurTicks, fadeInTicks - sliceStartOffsetTicks));
  const sliceEndOffsetTicks = sliceStartOffsetTicks + sliceDurTicks;
  const fadeOutStartTicks = Math.max(0, clip.durationTicks - fadeOutTicks);
  const remFadeOutTicks = Math.max(
    0,
    Math.min(sliceDurTicks, sliceEndOffsetTicks - fadeOutStartTicks)
  );
  return {
    fadeInSec: ticksToSeconds(remFadeInTicks),
    fadeOutSec: ticksToSeconds(remFadeOutTicks),
  };
}

export function appendAtempoFilters(parts: string[], speed: number): void {
  if (Math.abs(speed - 1) <= 0.001) return;
  let rem = Math.max(0.25, Math.min(4, speed));
  while (rem < 0.5) {
    parts.push('atempo=0.5');
    rem /= 0.5;
  }
  while (rem > 2.0) {
    parts.push('atempo=2.0');
    rem /= 2.0;
  }
  if (Math.abs(rem - 1) > 0.001) {
    parts.push(`atempo=${rem.toFixed(6)}`);
  }
}

export function sliceClipToExportRange(
  clip: TimelineClip,
  rangeStartTicks: Ticks,
  rangeEndTicks: Ticks
): SlicedExportClip | null {
  const clipStart = clip.timelineStartTicks;
  const clipEnd = clipStart + clip.durationTicks;
  if (clipEnd <= rangeStartTicks || clipStart >= rangeEndTicks) return null;

  const effStart = Math.max(clipStart, rangeStartTicks);
  const effEnd = Math.min(clipEnd, rangeEndTicks);
  const effDurTicks = effEnd - effStart;
  if (effDurTicks <= 0) return null;

  const rawSpeed = clip.params.speed;
  const clipSpeed =
    typeof rawSpeed === 'number' && Number.isFinite(rawSpeed) && rawSpeed > 0
      ? Math.max(0.25, Math.min(4, rawSpeed))
      : 1;
  const clipReversed = Boolean(clip.params.reversed);
  const isFreeze = Boolean(clip.params.freezeFrame);
  const sliceOffsetTicks = effStart - clipStart;

  let effSourceInTicks = clip.sourceInTicks;
  const sourceSpanTicks = Math.max(1, Math.round(effDurTicks * clipSpeed));

  if (!isFreeze) {
    if (clipReversed) {
      const fullSourceOut = clip.sourceInTicks + Math.round(clip.durationTicks * clipSpeed);
      const revEnd = fullSourceOut - Math.round(sliceOffsetTicks * clipSpeed);
      effSourceInTicks = Math.max(0, revEnd - sourceSpanTicks);
    } else {
      effSourceInTicks = clip.sourceInTicks + Math.round(sliceOffsetTicks * clipSpeed);
    }
  }

  return {
    relStartTicks: effStart - rangeStartTicks,
    sliceOffsetTicks,
    effDurTicks,
    effSourceInTicks,
    sourceSpanTicks,
    clipSpeed,
    clipReversed,
    isFreeze,
  };
}
