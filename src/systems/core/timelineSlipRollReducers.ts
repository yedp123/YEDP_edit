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
import { pruneTrackTransitions } from './timelineMetaReducers';

export interface SlipClipCommand {
  readonly type: 'slipClip';
  readonly clipId: string;
  readonly newSourceInTicks: Ticks;
  readonly slipLinked?: boolean;
}

export interface RollEditCommand {
  readonly type: 'rollEdit';
  readonly leftClipId: string;
  readonly rightClipId: string;
  readonly newCutTicks: Ticks;
  readonly rollLinked?: boolean;
}

function getSlipBounds(
  state: ProjectState,
  clip: TimelineClip
): { minSourceIn: Ticks; maxSourceIn: Ticks } | null {
  if (clip.params.freezeFrame || clip.title || clip.isAdjustment) return null;
  const asset = findAssetById(state, clip.assetId);
  if (!asset || asset.kind === 'image' || asset.durationTicks <= 0) return null;
  const sourceSpan = computeClipSourceSpanTicks(clip, clip.durationTicks);
  const maxSourceIn = Math.max(0, asset.durationTicks - sourceSpan);
  return { minSourceIn: 0, maxSourceIn };
}

export function reduceSlipClip(state: ProjectState, cmd: SlipClipCommand): ProjectState {
  const loc = findClipLocation(state, cmd.clipId);
  if (!loc || loc.track.locked) return state;
  const bounds = getSlipBounds(state, loc.clip);
  if (!bounds) return state;

  const speed = loc.clip.params.speed > 0 ? loc.clip.params.speed : 1;
  const target =
    Math.abs(speed - 1) < 0.001
      ? snapTicksToFrame(cmd.newSourceInTicks, state.sequence.fps)
      : Math.round(cmd.newSourceInTicks);
  let deltaSource = target - loc.clip.sourceInTicks;
  deltaSource = Math.max(
    bounds.minSourceIn - loc.clip.sourceInTicks,
    Math.min(bounds.maxSourceIn - loc.clip.sourceInTicks, deltaSource)
  );

  const partnerLoc =
    cmd.slipLinked !== false && loc.clip.linkedClipId
      ? findClipLocation(state, loc.clip.linkedClipId)
      : null;
  const partnerBounds =
    partnerLoc && !partnerLoc.track.locked ? getSlipBounds(state, partnerLoc.clip) : null;
  if (partnerLoc && partnerBounds) {
    deltaSource = Math.max(
      partnerBounds.minSourceIn - partnerLoc.clip.sourceInTicks,
      Math.min(partnerBounds.maxSourceIn - partnerLoc.clip.sourceInTicks, deltaSource)
    );
  }

  if (deltaSource === 0) return state;

  const applySlip = (c: TimelineClip): TimelineClip => {
    const nextIn = Math.max(0, c.sourceInTicks + deltaSource);
    const nextTakes =
      c.takes && c.takes.length > 0
        ? c.takes.map((t, idx) =>
            idx === (c.activeTakeIndex ?? 0) ? { ...t, sourceInTicks: nextIn } : t
          )
        : undefined;
    return {
      ...c,
      sourceInTicks: nextIn,
      ...(nextTakes ? { takes: nextTakes } : {}),
    };
  };

  return {
    ...state,
    tracks: state.tracks.map((track) => ({
      ...track,
      clips: track.clips.map((c) => {
        if (c.id === loc.clip.id) return applySlip(c);
        if (partnerLoc && partnerBounds && c.id === partnerLoc.clip.id) return applySlip(c);
        return c;
      }),
    })),
  };
}

function computeRollDeltaBounds(
  state: ProjectState,
  left: TimelineClip,
  right: TimelineClip
): [Ticks, Ticks] {
  const fps = state.sequence.fps;
  const tpf = ticksPerFrame(fps);
  const minDeltaBase = -(left.durationTicks - tpf);
  const maxDeltaBase = right.durationTicks - tpf;

  const leftFreeze = Boolean(left.params.freezeFrame || left.title || left.isAdjustment);
  const leftAsset = findAssetById(state, left.assetId);
  const leftSpeed = !leftFreeze && left.params.speed > 0 ? left.params.speed : 1;
  const leftRev = !leftFreeze && Boolean(left.params.reversed);
  const leftBounded = !leftFreeze && Boolean(leftAsset && leftAsset.kind !== 'image' && leftAsset.durationTicks > 0);
  const leftCurOut = left.sourceInTicks + computeClipSourceSpanTicks(left, left.durationTicks);
  const leftMaxExtend = leftFreeze
    ? Number.MAX_SAFE_INTEGER
    : leftRev
      ? snapTicksToFrame(Math.floor(left.sourceInTicks / leftSpeed), fps, 'floor')
      : leftBounded && leftAsset
        ? snapTicksToFrame(Math.floor(Math.max(0, leftAsset.durationTicks - leftCurOut) / leftSpeed), fps, 'floor')
        : Number.MAX_SAFE_INTEGER;

  const rightFreeze = Boolean(right.params.freezeFrame || right.title || right.isAdjustment);
  const rightAsset = findAssetById(state, right.assetId);
  const rightSpeed = !rightFreeze && right.params.speed > 0 ? right.params.speed : 1;
  const rightRev = !rightFreeze && Boolean(right.params.reversed);
  const rightBounded = !rightFreeze && Boolean(rightAsset && rightAsset.kind !== 'image' && rightAsset.durationTicks > 0);
  const rightCurOut = right.sourceInTicks + computeClipSourceSpanTicks(right, right.durationTicks);
  const rightMaxExtendLeft = rightFreeze
    ? Number.MAX_SAFE_INTEGER
    : rightRev
      ? rightBounded && rightAsset
        ? snapTicksToFrame(Math.floor(Math.max(0, rightAsset.durationTicks - rightCurOut) / rightSpeed), fps, 'floor')
        : Number.MAX_SAFE_INTEGER
      : snapTicksToFrame(Math.floor(right.sourceInTicks / rightSpeed), fps, 'floor');

  return [
    Math.max(minDeltaBase, -rightMaxExtendLeft),
    Math.min(maxDeltaBase, leftMaxExtend),
  ];
}

function applyRollToTrackPair(
  track: TimelineTrack,
  leftId: string,
  rightId: string,
  delta: Ticks
): TimelineTrack {
  const nextClips = track.clips.map((c) => {
    if (c.id === leftId) {
      const isFreeze = Boolean(c.params.freezeFrame || c.title || c.isAdjustment);
      const speed = !isFreeze && c.params.speed > 0 ? c.params.speed : 1;
      const rev = !isFreeze && Boolean(c.params.reversed);
      const nextSourceIn = rev ? Math.max(0, c.sourceInTicks - Math.round(delta * speed)) : c.sourceInTicks;
      const nextDur = c.durationTicks + delta;
      return {
        ...c,
        durationTicks: nextDur,
        sourceInTicks: nextSourceIn,
        fadeInTicks: c.fadeInTicks !== undefined ? Math.min(c.fadeInTicks, nextDur) : undefined,
        fadeOutTicks: c.fadeOutTicks !== undefined ? Math.min(c.fadeOutTicks, nextDur) : undefined,
      };
    }
    if (c.id === rightId) {
      const isFreeze = Boolean(c.params.freezeFrame || c.title || c.isAdjustment);
      const speed = !isFreeze && c.params.speed > 0 ? c.params.speed : 1;
      const rev = !isFreeze && Boolean(c.params.reversed);
      const nextSourceIn = isFreeze || rev ? c.sourceInTicks : Math.max(0, c.sourceInTicks + Math.round(delta * speed));
      const nextDur = c.durationTicks - delta;
      return {
        ...c,
        timelineStartTicks: c.timelineStartTicks + delta,
        durationTicks: nextDur,
        sourceInTicks: nextSourceIn,
        fadeInTicks: c.fadeInTicks !== undefined ? Math.min(c.fadeInTicks, nextDur) : undefined,
        fadeOutTicks: c.fadeOutTicks !== undefined ? Math.min(c.fadeOutTicks, nextDur) : undefined,
      };
    }
    return c;
  });
  return pruneTrackTransitions({ ...track, clips: nextClips });
}

export function reduceRollEdit(state: ProjectState, cmd: RollEditCommand): ProjectState {
  const leftLoc = findClipLocation(state, cmd.leftClipId);
  const rightLoc = findClipLocation(state, cmd.rightClipId);
  if (!leftLoc || !rightLoc || leftLoc.track.id !== rightLoc.track.id || leftLoc.track.locked) {
    return state;
  }
  const oldCut = leftLoc.clip.timelineStartTicks + leftLoc.clip.durationTicks;
  if (oldCut !== rightLoc.clip.timelineStartTicks) return state;

  const snappedCut = snapTicksToFrame(Math.max(0, cmd.newCutTicks), state.sequence.fps);
  const rawDelta = snappedCut - oldCut;
  let [minDelta, maxDelta] = computeRollDeltaBounds(state, leftLoc.clip, rightLoc.clip);

  let partnerPair: { trackId: string; leftId: string; rightId: string } | null = null;
  if (cmd.rollLinked !== false && leftLoc.clip.linkedClipId && rightLoc.clip.linkedClipId) {
    const pLeft = findClipLocation(state, leftLoc.clip.linkedClipId);
    const pRight = findClipLocation(state, rightLoc.clip.linkedClipId);
    if (
      pLeft &&
      pRight &&
      pLeft.track.id === pRight.track.id &&
      !pLeft.track.locked &&
      pLeft.clip.timelineStartTicks + pLeft.clip.durationTicks === pRight.clip.timelineStartTicks &&
      pLeft.clip.timelineStartTicks + pLeft.clip.durationTicks === oldCut
    ) {
      const [pMin, pMax] = computeRollDeltaBounds(state, pLeft.clip, pRight.clip);
      minDelta = Math.max(minDelta, pMin);
      maxDelta = Math.min(maxDelta, pMax);
      partnerPair = { trackId: pLeft.track.id, leftId: pLeft.clip.id, rightId: pRight.clip.id };
    }
  }

  const delta = Math.max(minDelta, Math.min(maxDelta, rawDelta));
  if (delta === 0) return state;

  return {
    ...state,
    tracks: state.tracks.map((track) => {
      if (track.id === leftLoc.track.id) {
        return applyRollToTrackPair(track, leftLoc.clip.id, rightLoc.clip.id, delta);
      }
      if (partnerPair && track.id === partnerPair.trackId) {
        return applyRollToTrackPair(track, partnerPair.leftId, partnerPair.rightId, delta);
      }
      return track;
    }),
  };
}
