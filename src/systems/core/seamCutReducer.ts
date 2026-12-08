import {
  ProjectState,
  Ticks,
  TimelineTrack,
  snapTicksToFrame,
  ticksPerFrame,
} from '../../contracts';
import { findClipLocation } from './projectFactory';
import { pruneTrackTransitions } from './timelineMetaReducers';

export interface ApplySeamlessCutPointCommand {
  readonly type: 'applySeamlessCutPoint';
  readonly leftClipId: string;
  readonly rightClipId: string;
  readonly leftNewEndTicks: Ticks;
  readonly rightNewStartTicks: Ticks;
  readonly trimLinked?: boolean;
}

function applySeamPairToTrack(
  track: TimelineTrack,
  leftId: string,
  rightId: string,
  leftNewDur: Ticks,
  rightInDelta: Ticks,
  gapCloseDelta: Ticks
): TimelineTrack {
  const rightOrig = track.clips.find((c) => c.id === rightId);
  const rightOrigStart = rightOrig ? rightOrig.timelineStartTicks : 0;

  const nextClips = track.clips.map((c) => {
    if (c.id === leftId) {
      const isFreeze = Boolean(c.params.freezeFrame || c.title || c.isAdjustment);
      const speed = !isFreeze && c.params.speed > 0 ? c.params.speed : 1;
      const rev = !isFreeze && Boolean(c.params.reversed);
      const deltaDur = leftNewDur - c.durationTicks;
      const nextSourceIn = rev ? Math.max(0, c.sourceInTicks - Math.round(deltaDur * speed)) : c.sourceInTicks;
      return {
        ...c,
        durationTicks: leftNewDur,
        sourceInTicks: nextSourceIn,
        fadeInTicks: c.fadeInTicks !== undefined ? Math.min(c.fadeInTicks, leftNewDur) : undefined,
        fadeOutTicks: c.fadeOutTicks !== undefined ? Math.min(c.fadeOutTicks, leftNewDur) : undefined,
      };
    }
    if (c.id === rightId) {
      const isFreeze = Boolean(c.params.freezeFrame || c.title || c.isAdjustment);
      const speed = !isFreeze && c.params.speed > 0 ? c.params.speed : 1;
      const rev = !isFreeze && Boolean(c.params.reversed);
      const nextSourceIn =
        isFreeze || rev ? c.sourceInTicks : Math.max(0, c.sourceInTicks + Math.round(rightInDelta * speed));
      const nextDur = Math.max(1, c.durationTicks - rightInDelta);
      return {
        ...c,
        timelineStartTicks: Math.max(0, c.timelineStartTicks + rightInDelta - gapCloseDelta),
        durationTicks: nextDur,
        sourceInTicks: nextSourceIn,
        fadeInTicks: c.fadeInTicks !== undefined ? Math.min(c.fadeInTicks, nextDur) : undefined,
        fadeOutTicks: c.fadeOutTicks !== undefined ? Math.min(c.fadeOutTicks, nextDur) : undefined,
      };
    }
    if (gapCloseDelta > 0 && c.timelineStartTicks > rightOrigStart) {
      return {
        ...c,
        timelineStartTicks: Math.max(0, c.timelineStartTicks - gapCloseDelta),
      };
    }
    return c;
  });

  return pruneTrackTransitions({ ...track, clips: nextClips });
}

export function reduceApplySeamlessCutPoint(
  state: ProjectState,
  cmd: ApplySeamlessCutPointCommand
): ProjectState {
  const leftLoc = findClipLocation(state, cmd.leftClipId);
  const rightLoc = findClipLocation(state, cmd.rightClipId);
  if (!leftLoc || !rightLoc || leftLoc.track.id !== rightLoc.track.id || leftLoc.track.locked) {
    return state;
  }

  const fps = state.sequence.fps;
  const tpf = ticksPerFrame(fps);
  const oldCut = leftLoc.clip.timelineStartTicks + leftLoc.clip.durationTicks;
  if (oldCut !== rightLoc.clip.timelineStartTicks) return state;

  const minLeftEnd = leftLoc.clip.timelineStartTicks + tpf;
  const maxLeftEnd = oldCut;
  const snappedLeftEnd = snapTicksToFrame(cmd.leftNewEndTicks, fps);
  const clampedLeftEnd = Math.max(minLeftEnd, Math.min(maxLeftEnd, snappedLeftEnd));

  const minRightStart = oldCut;
  const maxRightStart = rightLoc.clip.timelineStartTicks + rightLoc.clip.durationTicks - tpf;
  const snappedRightStart = snapTicksToFrame(cmd.rightNewStartTicks, fps);
  const clampedRightStart = Math.max(minRightStart, Math.min(maxRightStart, snappedRightStart));

  const leftNewDur = clampedLeftEnd - leftLoc.clip.timelineStartTicks;
  const rightInDelta = clampedRightStart - oldCut;
  const gapCloseDelta = clampedRightStart - clampedLeftEnd;

  if (leftNewDur === leftLoc.clip.durationTicks && rightInDelta === 0) {
    return state;
  }

  let partnerPair: { trackId: string; leftId: string; rightId: string } | null = null;
  if (cmd.trimLinked !== false && leftLoc.clip.linkedClipId && rightLoc.clip.linkedClipId) {
    const pLeft = findClipLocation(state, leftLoc.clip.linkedClipId);
    const pRight = findClipLocation(state, rightLoc.clip.linkedClipId);
    if (
      pLeft &&
      pRight &&
      pLeft.track.id === pRight.track.id &&
      !pLeft.track.locked &&
      pLeft.clip.timelineStartTicks + pLeft.clip.durationTicks === pRight.clip.timelineStartTicks &&
      pLeft.clip.timelineStartTicks + pLeft.clip.durationTicks === oldCut &&
      pLeft.clip.durationTicks > oldCut - clampedLeftEnd &&
      pRight.clip.durationTicks > rightInDelta
    ) {
      partnerPair = { trackId: pLeft.track.id, leftId: pLeft.clip.id, rightId: pRight.clip.id };
    }
  }

  return {
    ...state,
    tracks: state.tracks.map((track) => {
      if (track.id === leftLoc.track.id) {
        return applySeamPairToTrack(
          track,
          leftLoc.clip.id,
          rightLoc.clip.id,
          leftNewDur,
          rightInDelta,
          gapCloseDelta
        );
      }
      if (partnerPair && track.id === partnerPair.trackId) {
        return applySeamPairToTrack(
          track,
          partnerPair.leftId,
          partnerPair.rightId,
          leftNewDur,
          rightInDelta,
          gapCloseDelta
        );
      }
      return track;
    }),
  };
}
