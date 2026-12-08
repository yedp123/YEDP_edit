import {
  RationalFps,
  Ticks,
  TimelineClip,
  TimelineTrack,
  snapTicksToFrame,
  ticksPerFrame,
} from '../../contracts';
import {
  cloneClipKeyframes,
  cloneClipTitle,
  computeSplitSourceInTicks,
  shiftMasksPathKeyframes,
} from './clipSplitTimingHelpers';
import { cloneClipParams } from './projectFactory';
import { clampClipFadesToDuration } from './timelineMetaReducers';

/**
 * Clamps `desiredStartTicks` against neighboring clips on a track so the incoming clip
 * butts solidly flush against adjacent edges (0-tick gap, zero overlap) and never erases
 * existing clips. When dropped on an occupied region, snaps to the nearest open gap/edge.
 */
export function clampClipStartToTrack(
  existingClips: readonly TimelineClip[],
  excludeClipId: string | null,
  desiredStartTicks: Ticks,
  durationTicks: Ticks,
  fps: RationalFps
): Ticks {
  const desired = Math.max(0, snapTicksToFrame(desiredStartTicks, fps));
  const others = existingClips
    .filter((c) => c.id !== excludeClipId)
    .sort((a, b) => a.timelineStartTicks - b.timelineStartTicks);
  if (others.length === 0) return desired;

  const desiredEnd = desired + durationTicks;
  const hasOverlap = others.some(
    (c) => c.timelineStartTicks < desiredEnd && c.timelineStartTicks + c.durationTicks > desired
  );
  if (!hasOverlap) return desired;

  const candidates: Ticks[] = [];
  const first = others[0]!;
  if (first.timelineStartTicks >= durationTicks) {
    candidates.push(first.timelineStartTicks - durationTicks);
  }

  for (let i = 0; i < others.length - 1; i++) {
    const prevEnd = others[i]!.timelineStartTicks + others[i]!.durationTicks;
    const nextStart = others[i + 1]!.timelineStartTicks;
    if (nextStart - prevEnd >= durationTicks) {
      candidates.push(prevEnd);
      candidates.push(nextStart - durationTicks);
    }
  }

  const last = others[others.length - 1]!;
  candidates.push(last.timelineStartTicks + last.durationTicks);

  let best = candidates[0] ?? 0;
  let bestDist = Math.abs(best - desired);
  for (let i = 1; i < candidates.length; i++) {
    const c = candidates[i]!;
    const dist = Math.abs(c - desired);
    if (dist < bestDist || (dist === bestDist && c < best)) {
      best = c;
      bestDist = dist;
    }
  }
  return Math.max(0, snapTicksToFrame(best, fps));
}

/**
 * Inserts `incoming` into `existingClips`, splitting or trimming any overlapped clips
 * on the exact frame grid so a track never has overlaps or sub-frame drift.
 */
export function insertClipNonOverlapping(
  existingClips: readonly TimelineClip[],
  incoming: TimelineClip
): TimelineClip[] {
  const inStart = incoming.timelineStartTicks;
  const inEnd = incoming.timelineStartTicks + incoming.durationTicks;
  const result: TimelineClip[] = [];

  for (const c of existingClips) {
    if (c.id === incoming.id) continue;
    const cStart = c.timelineStartTicks;
    const cEnd = c.timelineStartTicks + c.durationTicks;

    if (cEnd <= inStart || cStart >= inEnd) {
      result.push(c);
    } else if (cStart >= inStart && cEnd <= inEnd) {
      continue;
    } else if (cStart < inStart && cEnd <= inEnd) {
      const leftDur = inStart - cStart;
      const rightTrimmed = cEnd - inStart;
      const { leftSourceIn } = computeSplitSourceInTicks(c, leftDur, rightTrimmed);
      const { fadeOutTicks: _fo, ...rest } = c;
      void _fo;
      result.push(
        clampClipFadesToDuration({
          ...rest,
          durationTicks: leftDur,
          sourceInTicks: leftSourceIn,
          linkedClipId: null,
        })
      );
    } else if (cStart >= inStart && cEnd > inEnd) {
      const leftTrimmed = inEnd - cStart;
      const rightDur = cEnd - inEnd;
      const { rightSourceIn, rightKfShiftTicks } = computeSplitSourceInTicks(
        c,
        leftTrimmed,
        rightDur
      );
      const { fadeInTicks: _fi, keyframes: _kf, ...rest } = c;
      void _fi; void _kf;
      const nextParams = shiftMasksPathKeyframes(cloneClipParams(c.params), rightKfShiftTicks);
      const nextKf = cloneClipKeyframes(c.keyframes, rightKfShiftTicks);
      result.push(
        clampClipFadesToDuration({
          ...rest,
          timelineStartTicks: inEnd,
          durationTicks: rightDur,
          sourceInTicks: rightSourceIn,
          linkedClipId: null,
          params: nextParams,
          ...(nextKf ? { keyframes: nextKf } : {}),
        })
      );
    } else {
      const leftDur = inStart - cStart;
      const tailDur = cEnd - inEnd;
      const { leftSourceIn } = computeSplitSourceInTicks(c, leftDur, cEnd - inStart);
      const { rightSourceIn, rightKfShiftTicks } = computeSplitSourceInTicks(
        c,
        inEnd - cStart,
        tailDur
      );
      const { fadeOutTicks: _fo, ...leftRest } = c;
      void _fo;
      result.push(
        clampClipFadesToDuration({
          ...leftRest,
          durationTicks: leftDur,
          sourceInTicks: leftSourceIn,
          linkedClipId: null,
        })
      );
      const { fadeInTicks: _fi, keyframes: _kf, title: _ti, ...tailRest } = c;
      void _fi; void _kf; void _ti;
      const tailParams = shiftMasksPathKeyframes(cloneClipParams(c.params), rightKfShiftTicks);
      const tailKf = cloneClipKeyframes(c.keyframes, rightKfShiftTicks);
      result.push(
        clampClipFadesToDuration({
          ...tailRest,
          id: `${c.id}__tail_${inEnd}`,
          timelineStartTicks: inEnd,
          durationTicks: tailDur,
          sourceInTicks: rightSourceIn,
          linkedClipId: null,
          params: tailParams,
          ...(c.title ? { title: cloneClipTitle(c.title) } : {}),
          ...(tailKf ? { keyframes: tailKf } : {}),
        })
      );
    }
  }

  result.push(incoming);
  result.sort((a, b) => a.timelineStartTicks - b.timelineStartTicks);
  return result;
}

export function clearDanglingLinks(tracks: TimelineTrack[]): TimelineTrack[] {
  const presentIds = new Set<string>();
  for (const t of tracks) {
    for (const c of t.clips) presentIds.add(c.id);
  }
  return tracks.map((t) => ({
    ...t,
    clips: t.clips.map((c) =>
      c.linkedClipId !== null && !presentIds.has(c.linkedClipId)
        ? { ...c, linkedClipId: null }
        : c
    ),
  }));
}

export function computePlacedClipTiming(
  asset: { readonly kind: string; readonly durationTicks: Ticks },
  sourceInTicks: Ticks | undefined,
  durationTicks: Ticks | undefined,
  fps: RationalFps
): { readonly sourceIn: Ticks; readonly finalDuration: Ticks } {
  const tpf = ticksPerFrame(fps);
  const sourceIn = Math.max(0, snapTicksToFrame(sourceInTicks ?? 0, fps));
  const fallbackDefault = tpf * 120;
  const availableMedia =
    asset.kind !== 'image' && asset.durationTicks > 0
      ? Math.max(tpf, snapTicksToFrame(asset.durationTicks - sourceIn, fps, 'floor'))
      : fallbackDefault;

  const requestedDuration =
    durationTicks !== undefined
      ? Math.max(tpf, snapTicksToFrame(durationTicks, fps))
      : availableMedia;

  const finalDuration =
    asset.kind !== 'image' && asset.durationTicks > 0
      ? Math.min(requestedDuration, availableMedia)
      : requestedDuration;

  return { sourceIn, finalDuration };
}
