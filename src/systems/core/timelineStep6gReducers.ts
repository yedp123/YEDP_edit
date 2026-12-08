import {
  ProjectState,
  Ticks,
  TimelineClip,
  TimelineTrack,
  computeClipSourceSpanTicks,
  snapTicksToFrame,
  ticksPerFrame,
} from '../../contracts';
import { findAssetById, findClipLocation } from './projectFactory';
import { clampClipFadesToDuration, pruneTrackTransitions } from './timelineMetaReducers';
export type { ClipboardClipItem } from './timelinePasteReducers';
export { reducePasteClips } from './timelinePasteReducers';

function computeRequiredDownstreamShift(
  track: TimelineTrack,
  clipIndex: number,
  newDuration: Ticks
): Ticks {
  if (clipIndex < 0 || clipIndex >= track.clips.length) return 0;
  const target = track.clips[clipIndex]!;
  const newEnd = target.timelineStartTicks + newDuration;
  const nextClip = track.clips[clipIndex + 1];
  return nextClip && newEnd > nextClip.timelineStartTicks
    ? newEnd - nextClip.timelineStartTicks
    : 0;
}

function applySpeedToTrackClip(
  track: TimelineTrack,
  clipId: string,
  newSpeed: number,
  newReversed: boolean | undefined,
  newDuration: Ticks,
  shiftDelta: Ticks
): TimelineTrack {
  const idx = track.clips.findIndex((c) => c.id === clipId);
  if (idx < 0) return track;
  const target = track.clips[idx]!;
  const oldEnd = target.timelineStartTicks + target.durationTicks;

  const nextClips = track.clips.map((c, i) => {
    if (i === idx) {
      return clampClipFadesToDuration({
        ...c,
        durationTicks: newDuration,
        params: {
          ...c.params,
          speed: newSpeed,
          reversed: newReversed ?? c.params.reversed ?? false,
        },
      });
    }
    if (shiftDelta > 0 && c.timelineStartTicks >= oldEnd) {
      return { ...c, timelineStartTicks: c.timelineStartTicks + shiftDelta };
    }
    return c;
  });

  return pruneTrackTransitions({ ...track, clips: nextClips });
}

export function reduceSetClipSpeed(
  state: ProjectState,
  cmd: {
    readonly clipId: string;
    readonly speed: number;
    readonly reversed?: boolean;
    readonly updateLinked?: boolean;
  }
): ProjectState {
  const loc = findClipLocation(state, cmd.clipId);
  if (!loc || loc.track.locked) return state;

  const fps = state.sequence.fps;
  const tpf = ticksPerFrame(fps);
  const clampedSpeed = Math.max(0.25, Math.min(4, Number.isFinite(cmd.speed) ? cmd.speed : 1));
  const sourceSpanTicks = Math.max(tpf, computeClipSourceSpanTicks(loc.clip, loc.clip.durationTicks));
  let newDuration = Math.max(tpf, snapTicksToFrame(Math.round(sourceSpanTicks / clampedSpeed), fps));

  const asset = findAssetById(state, loc.clip.assetId);
  if (asset && asset.kind !== 'image' && !loc.clip.params.freezeFrame && asset.durationTicks > 0) {
    const maxSourceSpan = Math.max(tpf, asset.durationTicks - loc.clip.sourceInTicks);
    if (Math.round(newDuration * clampedSpeed) > maxSourceSpan) {
      newDuration = Math.max(tpf, snapTicksToFrame(Math.floor(maxSourceSpan / clampedSpeed), fps));
    }
  }

  const rawPartnerLoc =
    cmd.updateLinked !== false && loc.clip.linkedClipId
      ? findClipLocation(state, loc.clip.linkedClipId)
      : null;
  const partnerLoc = rawPartnerLoc && !rawPartnerLoc.track.locked ? rawPartnerLoc : null;

  const primaryShift = computeRequiredDownstreamShift(loc.track, loc.clipIndex, newDuration);
  const partnerShift = partnerLoc
    ? computeRequiredDownstreamShift(partnerLoc.track, partnerLoc.clipIndex, newDuration)
    : 0;
  const unifiedShift = Math.max(primaryShift, partnerShift);

  const tracks = state.tracks.map((track) => {
    let next = track;
    if (track.id === loc.track.id) {
      next = applySpeedToTrackClip(
        next,
        loc.clip.id,
        clampedSpeed,
        cmd.reversed,
        newDuration,
        unifiedShift
      );
    }
    if (partnerLoc && track.id === partnerLoc.track.id) {
      next = applySpeedToTrackClip(
        next,
        partnerLoc.clip.id,
        clampedSpeed,
        cmd.reversed,
        newDuration,
        unifiedShift
      );
    }
    return next;
  });

  return { ...state, tracks };
}

export function reduceDeleteClips(
  state: ProjectState,
  cmd: { readonly clipIds: readonly string[]; readonly deleteLinked?: boolean }
): ProjectState {
  if (cmd.clipIds.length === 0) return state;
  const toDelete = new Set<string>(cmd.clipIds);

  if (cmd.deleteLinked !== false) {
    for (const id of cmd.clipIds) {
      const loc = findClipLocation(state, id);
      if (loc && !loc.track.locked && loc.clip.linkedClipId) {
        const partner = findClipLocation(state, loc.clip.linkedClipId);
        if (partner && !partner.track.locked) {
          toDelete.add(partner.clip.id);
        }
      }
    }
  }

  const actuallyRemoved = new Set<string>();
  const firstPassTracks = state.tracks.map((track) => {
    if (track.locked) return track;
    let changed = false;
    const remaining: TimelineClip[] = [];
    for (const clip of track.clips) {
      if (toDelete.has(clip.id)) {
        changed = true;
        actuallyRemoved.add(clip.id);
        continue;
      }
      remaining.push(clip);
    }
    return changed ? pruneTrackTransitions({ ...track, clips: remaining }) : track;
  });

  if (actuallyRemoved.size === 0) return state;

  const tracks = firstPassTracks.map((track) => ({
    ...track,
    clips: track.clips.map((clip) =>
      clip.linkedClipId && actuallyRemoved.has(clip.linkedClipId)
        ? { ...clip, linkedClipId: null }
        : clip
    ),
  }));

  return { ...state, tracks };
}

export function reduceSetInOutRange(
  state: ProjectState,
  cmd: { readonly inPointTicks?: Ticks | null; readonly outPointTicks?: Ticks | null }
): ProjectState {
  const fps = state.sequence.fps;
  let inPoint = state.sequence.inPointTicks ?? null;
  let outPoint = state.sequence.outPointTicks ?? null;

  if (cmd.inPointTicks !== undefined) {
    inPoint = cmd.inPointTicks === null ? null : Math.max(0, snapTicksToFrame(cmd.inPointTicks, fps));
    if (inPoint !== null && outPoint !== null && inPoint >= outPoint) {
      outPoint = null;
    }
  }
  if (cmd.outPointTicks !== undefined) {
    outPoint = cmd.outPointTicks === null ? null : Math.max(0, snapTicksToFrame(cmd.outPointTicks, fps));
    if (inPoint !== null && outPoint !== null && outPoint <= inPoint) {
      inPoint = null;
    }
  }

  return {
    ...state,
    sequence: {
      ...state.sequence,
      inPointTicks: inPoint,
      outPointTicks: outPoint,
    },
  };
}
