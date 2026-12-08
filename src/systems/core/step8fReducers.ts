import {
  ClipTitleParams,
  DEFAULT_TRACK_HEIGHT_PX,
  ProjectState,
  TITLE_SYNTHETIC_ASSET_ID,
  Ticks,
  TimelineClip,
  TimelineTrack,
  computeClipSourceSpanTicks,
  createDefaultClipParams,
  createDefaultTitleParams,
  snapTicksToFrame,
  ticksPerFrame,
} from '../../contracts';
import {
  cloneClipKeyframes,
  cloneClipTitle,
  shiftMasksPathKeyframes,
  sliceSpeedRampKeyframesForSegment,
} from './clipSplitTimingHelpers';
import { cloneClipParams } from './projectFactory';
import { clampClipFadesToDuration, pruneTrackTransitions } from './timelineMetaReducers';
import { clearDanglingLinks } from './timelinePlaceMoveReducers';

export interface BatchTitleClipInput {
  readonly clipId: string;
  readonly startTicks: Ticks;
  readonly durationTicks: Ticks;
  readonly text: string;
  readonly titlePatch?: Partial<ClipTitleParams>;
}

export interface CreateTitleClipsBatchCommand {
  readonly type: 'createTitleClipsBatch';
  readonly items: readonly BatchTitleClipInput[];
  readonly targetTrackId?: string;
  readonly newTrackId?: string;
  readonly newTrackName?: string;
}

export interface SilenceTimeRange {
  readonly startTicks: Ticks;
  readonly endTicks: Ticks;
}

export interface StripSilenceRangesCommand {
  readonly type: 'stripSilenceRanges';
  readonly ranges: readonly SilenceTimeRange[];
  readonly idPrefix?: string;
}

function tracksHaveAnyOverlap(
  track: TimelineTrack,
  intervals: readonly { start: Ticks; end: Ticks }[]
): boolean {
  for (const iv of intervals) {
    for (const c of track.clips) {
      if (c.timelineStartTicks < iv.end && c.timelineStartTicks + c.durationTicks > iv.start) {
        return true;
      }
    }
  }
  return false;
}

export function reduceCreateTitleClipsBatch(
  state: ProjectState,
  cmd: CreateTitleClipsBatchCommand
): ProjectState {
  if (cmd.items.length === 0) return state;
  const fps = state.sequence.fps;
  const tpf = ticksPerFrame(fps);
  const baseParams = {
    ...createDefaultClipParams(),
    freezeFrame: true,
    transform: { ...createDefaultClipParams().transform, spatialConform: 'none' as const },
  };

  const normalized = cmd.items
    .map((it) => {
      const start = Math.max(0, snapTicksToFrame(it.startTicks, fps));
      const dur = Math.max(tpf, snapTicksToFrame(it.durationTicks, fps));
      return { ...it, start, dur, end: start + dur };
    })
    .sort((a, b) => a.start - b.start);

  const intervals = normalized.map((n) => ({ start: n.start, end: n.end }));

  let targetTrack = cmd.targetTrackId
    ? state.tracks.find((t) => t.id === cmd.targetTrackId && t.kind === 'video' && !t.locked)
    : undefined;
  if (targetTrack && tracksHaveAnyOverlap(targetTrack, intervals)) {
    targetTrack = undefined;
  }
  if (!targetTrack) {
    const topVideo = state.tracks.find((t) => t.kind === 'video');
    if (topVideo && !topVideo.locked && !tracksHaveAnyOverlap(topVideo, intervals)) {
      targetTrack = topVideo;
    }
  }

  let tracks = state.tracks;
  if (!targetTrack) {
    const newTrack: TimelineTrack = {
      id: cmd.newTrackId ?? `track-sub-${Date.now().toString(36)}`,
      name: cmd.newTrackName ?? `SUBTITLES`,
      kind: 'video',
      visible: true,
      muted: false,
      solo: false,
      locked: false,
      heightPx: DEFAULT_TRACK_HEIGHT_PX,
      clips: [],
      transitions: [],
    };
    tracks = [newTrack, ...tracks];
    targetTrack = newTrack;
  }

  const newClips: TimelineClip[] = normalized.map((it) => {
    const title = createDefaultTitleParams({ ...it.titlePatch, text: it.text });
    const label = it.text.trim().slice(0, 28) || 'Caption';
    return {
      id: it.clipId,
      assetId: TITLE_SYNTHETIC_ASSET_ID,
      trackId: targetTrack!.id,
      name: label,
      timelineStartTicks: it.start,
      durationTicks: it.dur,
      sourceInTicks: 0,
      linkedClipId: null,
      params: cloneClipParams(baseParams),
      title,
    };
  });

  return {
    ...state,
    tracks: tracks.map((track) =>
      track.id === targetTrack!.id
        ? {
            ...track,
            clips: [...track.clips, ...newClips].sort(
              (a, b) => a.timelineStartTicks - b.timelineStartTicks
            ),
          }
        : track
    ),
  };
}

function mergeSilenceRanges(
  ranges: readonly SilenceTimeRange[],
  fps: ProjectState['sequence']['fps']
): SilenceTimeRange[] {
  const tpf = ticksPerFrame(fps);
  const snapped = ranges
    .map((r) => ({
      startTicks: Math.max(0, snapTicksToFrame(r.startTicks, fps)),
      endTicks: Math.max(0, snapTicksToFrame(r.endTicks, fps)),
    }))
    .filter((r) => r.endTicks - r.startTicks >= tpf)
    .sort((a, b) => a.startTicks - b.startTicks);

  if (snapped.length === 0) return [];
  const merged: SilenceTimeRange[] = [snapped[0]!];
  for (let i = 1; i < snapped.length; i++) {
    const cur = snapped[i]!;
    const prev = merged[merged.length - 1]!;
    if (cur.startTicks <= prev.endTicks) {
      merged[merged.length - 1] = {
        startTicks: prev.startTicks,
        endTicks: Math.max(prev.endTicks, cur.endTicks),
      };
    } else {
      merged.push(cur);
    }
  }
  return merged;
}

function shiftTicksByRemoved(t: Ticks, merged: readonly SilenceTimeRange[]): Ticks {
  let removed = 0;
  for (const r of merged) {
    if (r.startTicks >= t) break;
    removed += Math.min(t, r.endTicks) - r.startTicks;
  }
  return Math.max(0, t - removed);
}

function isMidpointInRemovedRange(
  start: Ticks,
  end: Ticks,
  merged: readonly SilenceTimeRange[]
): boolean {
  const mid = (start + end) / 2;
  return merged.some((r) => mid >= r.startTicks && mid <= r.endTicks);
}

export function reduceStripSilenceRanges(
  state: ProjectState,
  cmd: StripSilenceRangesCommand
): ProjectState {
  const merged = mergeSilenceRanges(cmd.ranges, state.sequence.fps);
  if (merged.length === 0) return state;

  const cutPoints = merged.flatMap((r) => [r.startTicks, r.endTicks]);
  const prefix = cmd.idPrefix ?? `sil-${Date.now().toString(36)}`;
  const segIdMap = new Map<string, string>();
  const trackSurviving: TimelineTrack[] = state.tracks.map((track) => {
    if (track.locked) return track;
    const outClips: TimelineClip[] = [];

    for (const clip of track.clips) {
      const cStart = clip.timelineStartTicks;
      const cEnd = cStart + clip.durationTicks;
      const internalCuts = Array.from(
        new Set(cutPoints.filter((pt) => pt > cStart && pt < cEnd))
      ).sort((a, b) => a - b);
      const bounds = [cStart, ...internalCuts, cEnd];
      const isFreeze = Boolean(clip.params.freezeFrame || clip.title || clip.isAdjustment);
      const speed = !isFreeze && clip.params.speed > 0 ? clip.params.speed : 1;
      const isRev = !isFreeze && Boolean(clip.params.reversed);
      const totalSpan = computeClipSourceSpanTicks(clip, clip.durationTicks);

      let keptIdx = 0;
      for (let i = 0; i < bounds.length - 1; i++) {
        const s0 = bounds[i]!;
        const s1 = bounds[i + 1]!;
        if (s1 <= s0 || isMidpointInRemovedRange(s0, s1, merged)) continue;

        const newStart = shiftTicksByRemoved(s0, merged);
        const newEnd = shiftTicksByRemoved(s1, merged);
        const newDur = newEnd - newStart;
        if (newDur <= 0) continue;

        const offset = s0 - cStart;
        const endOffset = s1 - cStart;
        const nextSourceIn = isFreeze
          ? clip.sourceInTicks
          : isRev
            ? clip.sourceInTicks + Math.max(0, totalSpan - computeClipSourceSpanTicks(clip, endOffset))
            : clip.sourceInTicks + computeClipSourceSpanTicks(clip, offset);
        const segId = keptIdx === 0 ? clip.id : `${clip.id}-${prefix}-${keptIdx}`;
        segIdMap.set(`${clip.id}:${i}`, segId);
        keptIdx += 1;

        const kfShift = isFreeze ? -offset : 0;
        const clonedTitle = cloneClipTitle(clip.title);
        const segParams = shiftMasksPathKeyframes(cloneClipParams(clip.params), kfShift);
        const baseKf = cloneClipKeyframes(clip.keyframes, kfShift);
        const segKf = sliceSpeedRampKeyframesForSegment(baseKf, speed, offset, endOffset);
        outClips.push(
          clampClipFadesToDuration({
            ...clip,
            id: segId,
            timelineStartTicks: newStart,
            durationTicks: newDur,
            sourceInTicks: nextSourceIn,
            linkedClipId: clip.linkedClipId ? `${clip.linkedClipId}:${i}` : null,
            params: segParams,
            ...(clonedTitle ? { title: clonedTitle } : {}),
            ...(segKf ? { keyframes: segKf } : {}),
          })
        );
      }
    }

    return pruneTrackTransitions({
      ...track,
      clips: outClips.sort((a, b) => a.timelineStartTicks - b.timelineStartTicks),
    });
  });

  const resolvedLinks = trackSurviving.map((track) => ({
    ...track,
    clips: track.clips.map((c) => ({
      ...c,
      linkedClipId: c.linkedClipId ? (segIdMap.get(c.linkedClipId) ?? null) : null,
    })),
  }));

  return { ...state, tracks: clearDanglingLinks(resolvedLinks) };
}
