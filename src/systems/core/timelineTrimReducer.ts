import {
  ProjectState,
  Ticks,
  TimelineTrack,
  computeClipSourceSpanTicks,
  snapTicksToFrame,
  ticksPerFrame,
} from '../../contracts';
import {
  cloneClipKeyframes,
  shiftMasksPathKeyframes,
  trimSpeedRampKeyframesIn,
} from './clipSplitTimingHelpers';
import { cloneClipParams, findAssetById, findClipLocation } from './projectFactory';
import { clampClipFadesToDuration, pruneTrackTransitions } from './timelineMetaReducers';

function clampTicks(val: Ticks, min: Ticks, max: Ticks): Ticks {
  return val < min ? min : val > max ? max : val;
}

function applySingleTrackTrim(
  state: ProjectState,
  track: TimelineTrack,
  clipIndex: number,
  edge: 'in' | 'out',
  newBoundaryTicks: Ticks,
  ripple: boolean
): TimelineTrack {
  const clip = track.clips[clipIndex];
  if (!clip) return track;

  const fps = state.sequence.fps;
  const tpf = ticksPerFrame(fps);
  const asset = findAssetById(state, clip.assetId);
  const oldStart = clip.timelineStartTicks;
  const oldEnd = oldStart + clip.durationTicks;
  const snappedBoundary = snapTicksToFrame(newBoundaryTicks, fps);

  const prev = clipIndex > 0 ? track.clips[clipIndex - 1] ?? null : null;
  const next = clipIndex < track.clips.length - 1 ? track.clips[clipIndex + 1] ?? null : null;
  const nextClips = track.clips.slice();

  const isFreeze =
    Boolean(clip.params.freezeFrame) || Boolean(clip.title) || Boolean(clip.isAdjustment);
  const speed = !isFreeze && clip.params.speed > 0 ? clip.params.speed : 1;
  const isReversed = !isFreeze && Boolean(clip.params.reversed);
  const hasBoundedMedia = !isFreeze && Boolean(asset && asset.kind !== 'image' && asset.durationTicks > 0);
  const mediaDurTicks = hasBoundedMedia && asset ? asset.durationTicks : Number.MAX_SAFE_INTEGER;
  const curSourceOut = clip.sourceInTicks + computeClipSourceSpanTicks(clip, clip.durationTicks);

  if (edge === 'in') {
    // Extending 'in' left (delta < 0) consumes media BEFORE sourceInTicks (or AFTER curSourceOut when reversed!)
    const maxExtendLeftTimeline = isFreeze
      ? oldStart
      : isReversed
        ? hasBoundedMedia
          ? snapTicksToFrame(Math.floor(Math.max(0, mediaDurTicks - curSourceOut) / speed), fps, 'floor')
          : Number.MAX_SAFE_INTEGER
        : snapTicksToFrame(Math.floor(clip.sourceInTicks / speed), fps, 'floor');

    if (ripple) {
      const rawDelta = snappedBoundary - oldStart;
      const minDelta = isFreeze ? -oldStart : -maxExtendLeftTimeline;
      const maxDelta = clip.durationTicks - tpf;
      const delta = clampTicks(rawDelta, minDelta, maxDelta);
      if (delta === 0) return track;

      const newDur = clip.durationTicks - delta;
      const consumedDelta =
        delta >= 0 ? computeClipSourceSpanTicks(clip, delta) : Math.round(delta * speed);
      const nextSourceIn = isFreeze
        ? clip.sourceInTicks
        : isReversed
          ? clip.sourceInTicks
          : Math.max(0, clip.sourceInTicks + consumedDelta);

      const kfShift = isFreeze ? -delta : 0;
      const updatedParams = kfShift
        ? shiftMasksPathKeyframes(cloneClipParams(clip.params), kfShift)
        : clip.params;
      const baseKf = kfShift ? cloneClipKeyframes(clip.keyframes, kfShift) : clip.keyframes;
      const updatedKf = isFreeze ? baseKf : trimSpeedRampKeyframesIn(baseKf, speed, delta);

      nextClips[clipIndex] = clampClipFadesToDuration({
        ...clip,
        sourceInTicks: nextSourceIn,
        durationTicks: newDur,
        params: updatedParams,
        ...(updatedKf ? { keyframes: updatedKf } : {}),
      });
      for (let i = clipIndex + 1; i < nextClips.length; i++) {
        const downstream = nextClips[i];
        if (!downstream) continue;
        nextClips[i] = {
          ...downstream,
          timelineStartTicks: downstream.timelineStartTicks - delta,
        };
      }
      return pruneTrackTransitions({ ...track, clips: nextClips });
    }

    const minByNeighbor = prev ? prev.timelineStartTicks + prev.durationTicks : 0;
    const minBySource = isFreeze ? 0 : Math.max(0, oldStart - maxExtendLeftTimeline);
    const minStart = Math.max(0, minByNeighbor, minBySource);
    const maxStart = oldEnd - tpf;
    const clampedStart = clampTicks(snappedBoundary, minStart, maxStart);
    if (clampedStart === oldStart) return track;

    const delta = clampedStart - oldStart;
    const newDur = oldEnd - clampedStart;
    const consumedDelta =
      delta >= 0 ? computeClipSourceSpanTicks(clip, delta) : Math.round(delta * speed);
    const nextSourceIn = isFreeze
      ? clip.sourceInTicks
      : isReversed
        ? clip.sourceInTicks
        : Math.max(0, clip.sourceInTicks + consumedDelta);
    const kfShift = isFreeze ? -delta : 0;
    const updatedParams = kfShift
      ? shiftMasksPathKeyframes(cloneClipParams(clip.params), kfShift)
      : clip.params;
    const baseKf = kfShift ? cloneClipKeyframes(clip.keyframes, kfShift) : clip.keyframes;
    const updatedKf = isFreeze ? baseKf : trimSpeedRampKeyframesIn(baseKf, speed, delta);

    nextClips[clipIndex] = clampClipFadesToDuration({
      ...clip,
      timelineStartTicks: clampedStart,
      durationTicks: newDur,
      sourceInTicks: nextSourceIn,
      params: updatedParams,
      ...(updatedKf ? { keyframes: updatedKf } : {}),
    });
    return pruneTrackTransitions({ ...track, clips: nextClips });
  }

  // edge === 'out'
  const minEnd = oldStart + tpf;
  const maxDurBySource = isFreeze
    ? Number.MAX_SAFE_INTEGER
    : isReversed
      ? Math.max(tpf, snapTicksToFrame(Math.floor(curSourceOut / speed), fps, 'floor'))
      : hasBoundedMedia
        ? Math.max(
            tpf,
            snapTicksToFrame(Math.floor((mediaDurTicks - clip.sourceInTicks) / speed), fps, 'floor')
          )
        : Number.MAX_SAFE_INTEGER;
  const maxEndBySource =
    maxDurBySource === Number.MAX_SAFE_INTEGER ? Number.MAX_SAFE_INTEGER : oldStart + maxDurBySource;
  const maxEnd = ripple
    ? maxEndBySource
    : Math.min(next ? next.timelineStartTicks : Number.MAX_SAFE_INTEGER, maxEndBySource);
  const clampedEnd = clampTicks(snappedBoundary, minEnd, maxEnd);
  if (clampedEnd === oldEnd) return track;

  const endDelta = clampedEnd - oldEnd;
  const newDur = clampedEnd - oldStart;
  const nextSourceIn = isReversed
    ? Math.max(0, curSourceOut - computeClipSourceSpanTicks(clip, newDur))
    : clip.sourceInTicks;

  nextClips[clipIndex] = clampClipFadesToDuration({
    ...clip,
    durationTicks: newDur,
    sourceInTicks: nextSourceIn,
  });
  if (ripple) {
    for (let i = clipIndex + 1; i < nextClips.length; i++) {
      const downstream = nextClips[i];
      if (!downstream) continue;
      nextClips[i] = {
        ...downstream,
        timelineStartTicks: downstream.timelineStartTicks + endDelta,
      };
    }
  }
  return pruneTrackTransitions({ ...track, clips: nextClips });
}

export function reduceTrimClip(
  state: ProjectState,
  cmd: {
    clipId: string;
    edge: 'in' | 'out';
    newBoundaryTicks: Ticks;
    ripple?: boolean;
    trimLinked?: boolean;
  }
): ProjectState {
  const loc = findClipLocation(state, cmd.clipId);
  if (!loc || loc.track.locked) return state;

  const tracks = state.tracks.slice();
  tracks[loc.trackIndex] = applySingleTrackTrim(
    state,
    loc.track,
    loc.clipIndex,
    cmd.edge,
    cmd.newBoundaryTicks,
    cmd.ripple ?? false
  );

  if (cmd.trimLinked !== false && loc.clip.linkedClipId !== null) {
    const linkedLoc = findClipLocation(state, loc.clip.linkedClipId);
    const linkedTrack = linkedLoc ? tracks[linkedLoc.trackIndex] : undefined;
    if (linkedLoc && linkedTrack && !linkedTrack.locked) {
      tracks[linkedLoc.trackIndex] = applySingleTrackTrim(
        state,
        linkedTrack,
        linkedLoc.clipIndex,
        cmd.edge,
        cmd.newBoundaryTicks,
        cmd.ripple ?? false
      );
    }
  }

  return { ...state, tracks };
}
