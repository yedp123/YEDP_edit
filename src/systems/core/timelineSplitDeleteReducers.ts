import {
  ProjectState,
  Ticks,
  TimelineClip,
  TimelineTrack,
  snapTicksToFrame,
  ticksPerFrame,
} from '../../contracts';
import {
  cloneClipTitle,
  computeSplitSourceInTicks,
  shiftMasksPathKeyframes,
  splitClipKeyframesForHalf,
} from './clipSplitTimingHelpers';
import { cloneClipParams, findClipLocation } from './projectFactory';
import { pruneTrackTransitions } from './timelineMetaReducers';
export { reduceCloseTrackGap, reduceRippleDeleteClip } from './timelineRippleGapReducers';

export function splitClipOnTrack(
  track: TimelineTrack,
  clipIndex: number,
  splitTicks: Ticks,
  rightClipId: string,
  rightLinkedClipId: string | null
): TimelineTrack {
  const clip = track.clips[clipIndex];
  if (!clip) return track;

  const start = clip.timelineStartTicks;
  const end = start + clip.durationTicks;
  const leftDuration = splitTicks - start;
  const rightDuration = end - splitTicks;

  const { leftSourceIn, rightSourceIn, rightKfShiftTicks } = computeSplitSourceInTicks(
    clip,
    leftDuration,
    rightDuration
  );

  // Outer fades stay on outer edges only (clamped to new half durations); inner cut is clean!
  const leftFadeIn =
    clip.fadeInTicks !== undefined ? Math.max(0, Math.min(leftDuration, clip.fadeInTicks)) : undefined;
  const rightFadeOut =
    clip.fadeOutTicks !== undefined ? Math.max(0, Math.min(rightDuration, clip.fadeOutTicks)) : undefined;

  const { fadeInTicks: _fi, fadeOutTicks: _fo, keyframes: _kf, title: _ti, ...baseRest } = clip;
  void _fi; void _fo; void _kf; void _ti;

  const leftKf = splitClipKeyframesForHalf(
    clip.keyframes,
    clip.params.speed,
    leftDuration,
    'left',
    0
  );
  const syncSplitTakes = (
    takes: TimelineClip['takes'],
    activeTakeIndex: number | undefined,
    newSourceIn: Ticks
  ): TimelineClip['takes'] | undefined => {
    if (!takes || takes.length === 0) return undefined;
    const curIdx = Math.max(0, Math.min(takes.length - 1, activeTakeIndex ?? 0));
    return takes.map((t, idx) =>
      idx === curIdx ? { ...t, sourceInTicks: newSourceIn } : t
    );
  };

  const leftTakes = syncSplitTakes(clip.takes, clip.activeTakeIndex, leftSourceIn);
  const leftClip: TimelineClip = {
    ...baseRest,
    durationTicks: leftDuration,
    sourceInTicks: leftSourceIn,
    params: cloneClipParams(clip.params),
    ...(leftFadeIn !== undefined ? { fadeInTicks: leftFadeIn } : {}),
    ...(clip.title ? { title: cloneClipTitle(clip.title) } : {}),
    ...(leftKf ? { keyframes: leftKf } : {}),
    ...(leftTakes ? { takes: leftTakes } : {}),
  };

  const rightClonedParams = shiftMasksPathKeyframes(
    cloneClipParams(clip.params),
    rightKfShiftTicks
  );
  const rightKf = splitClipKeyframesForHalf(
    clip.keyframes,
    clip.params.speed,
    leftDuration,
    'right',
    rightKfShiftTicks
  );
  const rightTakes = syncSplitTakes(clip.takes, clip.activeTakeIndex, rightSourceIn);
  const rightClip: TimelineClip = {
    ...baseRest,
    id: rightClipId,
    timelineStartTicks: splitTicks,
    durationTicks: rightDuration,
    sourceInTicks: rightSourceIn,
    linkedClipId: rightLinkedClipId,
    params: rightClonedParams,
    ...(rightFadeOut !== undefined ? { fadeOutTicks: rightFadeOut } : {}),
    ...(clip.title ? { title: cloneClipTitle(clip.title) } : {}),
    ...(rightKf ? { keyframes: rightKf } : {}),
    ...(rightTakes ? { takes: rightTakes } : {}),
  };

  const nextClips = [
    ...track.clips.slice(0, clipIndex),
    leftClip,
    rightClip,
    ...track.clips.slice(clipIndex + 1),
  ];

  const nextTransitions = track.transitions.map((tr) =>
    tr.fromClipId === clip.id ? { ...tr, fromClipId: rightClipId } : tr
  );

  return pruneTrackTransitions({ ...track, clips: nextClips, transitions: nextTransitions });
}

export function reduceSplitClip(
  state: ProjectState,
  cmd: {
    clipId: string;
    splitAtTicks: Ticks;
    rightClipId: string;
    splitLinked?: boolean;
    linkedRightClipId?: string;
  }
): ProjectState {
  if (!cmd.rightClipId || findClipLocation(state, cmd.rightClipId)) return state;
  const loc = findClipLocation(state, cmd.clipId);
  if (!loc || loc.track.locked) return state;

  const fps = state.sequence.fps;
  const tpf = ticksPerFrame(fps);
  const splitTicks = snapTicksToFrame(cmd.splitAtTicks, fps);
  const start = loc.clip.timelineStartTicks;
  const end = start + loc.clip.durationTicks;

  if (splitTicks < start + tpf || splitTicks > end - tpf) {
    return state;
  }

  const tracks = state.tracks.slice();
  let partnerLoc =
    cmd.splitLinked !== false && loc.clip.linkedClipId !== null
      ? findClipLocation(state, loc.clip.linkedClipId)
      : null;

  if (partnerLoc) {
    const pStart = partnerLoc.clip.timelineStartTicks;
    const pEnd = pStart + partnerLoc.clip.durationTicks;
    const canSplitPartner =
      !partnerLoc.track.locked && splitTicks >= pStart + tpf && splitTicks <= pEnd - tpf;
    if (!canSplitPartner) partnerLoc = null;
  }

  const partnerRightId = partnerLoc
    ? cmd.linkedRightClipId ?? `${partnerLoc.clip.id}__split_${splitTicks}`
    : null;
  if (partnerRightId && findClipLocation(state, partnerRightId)) return state;

  tracks[loc.trackIndex] = splitClipOnTrack(
    loc.track,
    loc.clipIndex,
    splitTicks,
    cmd.rightClipId,
    partnerRightId
  );

  if (partnerLoc && partnerRightId) {
    const partnerTrack = tracks[partnerLoc.trackIndex];
    if (partnerTrack) {
      tracks[partnerLoc.trackIndex] = splitClipOnTrack(
        partnerTrack,
        partnerLoc.clipIndex,
        splitTicks,
        partnerRightId,
        cmd.rightClipId
      );
    }
  }

  return { ...state, tracks };
}

export function reduceDeleteClip(
  state: ProjectState,
  cmd: { clipId: string; deleteLinked?: boolean }
): ProjectState {
  const loc = findClipLocation(state, cmd.clipId);
  if (!loc || loc.track.locked) return state;

  const toDelete = new Set<string>([loc.clip.id]);
  if (cmd.deleteLinked !== false && loc.clip.linkedClipId !== null) {
    const partner = findClipLocation(state, loc.clip.linkedClipId);
    if (partner && !partner.track.locked) {
      toDelete.add(partner.clip.id);
    }
  }

  const tracks = state.tracks.map((track) => {
    const kept = track.clips
      .filter((c) => !toDelete.has(c.id))
      .map((c) =>
        c.linkedClipId !== null && toDelete.has(c.linkedClipId)
          ? { ...c, linkedClipId: null }
          : c
      );
    if (kept.length === track.clips.length && kept.every((c, i) => c === track.clips[i])) {
      return track;
    }
    return pruneTrackTransitions({ ...track, clips: kept });
  });

  return { ...state, tracks };
}
