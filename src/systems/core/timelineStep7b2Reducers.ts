import {
  ProjectState,
  TICKS_PER_SECOND,
  Ticks,
  TimelineClip,
  TimelineTrack,
  computeClipSourceTicks,
  snapTicksToFrame,
  ticksPerFrame,
} from '../../contracts';
import {
  cloneClipKeyframes,
  cloneClipTitle,
  computeSplitSourceInTicks,
  shiftMasksPathKeyframes,
} from './clipSplitTimingHelpers';
import { cloneClipParams, findAssetById, findClipLocation } from './projectFactory';
import { clampClipFadesToDuration, pruneTrackTransitions } from './timelineMetaReducers';

function computeTailInsertShift(track: TimelineTrack, tailTicks: Ticks, freezeEnd: Ticks): Ticks {
  const nextClipAfter = track.clips.find((c) => c.timelineStartTicks >= tailTicks);
  return nextClipAfter && nextClipAfter.timelineStartTicks < freezeEnd
    ? freezeEnd - nextClipAfter.timelineStartTicks
    : 0;
}

export function reduceFreezeFrameAtPlayhead(
  state: ProjectState,
  cmd: {
    readonly clipId: string;
    readonly playheadTicks: Ticks;
    readonly freezeClipId: string;
    readonly rightClipId: string;
    readonly durationTicks?: Ticks;
  }
): ProjectState {
  if (!cmd.freezeClipId || !cmd.rightClipId) return state;
  if (findClipLocation(state, cmd.freezeClipId) || findClipLocation(state, cmd.rightClipId)) {
    return state;
  }
  const loc = findClipLocation(state, cmd.clipId);
  if (!loc || loc.track.locked || loc.track.kind !== 'video') return state;

  const fps = state.sequence.fps;
  const tpf = ticksPerFrame(fps);
  const freezeDuration = Math.max(
    tpf,
    snapTicksToFrame(cmd.durationTicks ?? TICKS_PER_SECOND * 2, fps)
  );
  const clip = loc.clip;
  const start = clip.timelineStartTicks;
  const end = start + clip.durationTicks;
  const splitAt = snapTicksToFrame(cmd.playheadTicks, fps);
  const clampedPlayhead = Math.max(start, Math.min(end - tpf, splitAt));

  const asset = findAssetById(state, clip.assetId);
  let holdSourceTicks = computeClipSourceTicks(clip, clampedPlayhead);
  if (asset && asset.kind !== 'image' && asset.durationTicks > 0) {
    holdSourceTicks = Math.max(0, Math.min(holdSourceTicks, Math.max(0, asset.durationTicks - tpf)));
  }

  const clonedParams = cloneClipParams(clip.params);
  const buildFreezeClip = (atTicks: Ticks): TimelineClip => ({
    id: cmd.freezeClipId,
    assetId: clip.assetId,
    trackId: loc.track.id,
    name: `${clip.name} (Freeze)`,
    timelineStartTicks: atTicks,
    durationTicks: freezeDuration,
    sourceInTicks: holdSourceTicks,
    linkedClipId: null,
    ...(clip.title ? { title: cloneClipTitle(clip.title) } : {}),
    params: {
      ...clonedParams,
      speed: 1,
      reversed: false,
      freezeFrame: true,
      audio: { ...clonedParams.audio, muted: true },
    },
    ...(clip.originalAssetId ? { originalAssetId: clip.originalAssetId } : {}),
    ...(clip.upscaledVariants ? { upscaledVariants: clip.upscaledVariants } : {}),
  });

  const tracks = state.tracks.slice();
  const isMidClip = splitAt >= start + tpf && splitAt <= end - tpf;

  if (isMidClip) {
    const leftDuration = splitAt - start;
    const rightDuration = end - splitAt;
    const { leftSourceIn, rightSourceIn, rightKfShiftTicks } = computeSplitSourceInTicks(
      clip,
      leftDuration,
      rightDuration
    );
    const { fadeOutTicks: _lfo, ...leftRest } = clip;
    void _lfo;
    const leftClip: TimelineClip = clampClipFadesToDuration({
      ...leftRest,
      durationTicks: leftDuration,
      sourceInTicks: leftSourceIn,
    });
    const freezeClip = buildFreezeClip(splitAt);

    const partnerLoc =
      clip.linkedClipId !== null ? findClipLocation(state, clip.linkedClipId) : null;
    const canSplitPartner =
      partnerLoc !== null &&
      !partnerLoc.track.locked &&
      splitAt >= partnerLoc.clip.timelineStartTicks + tpf &&
      splitAt <= partnerLoc.clip.timelineStartTicks + partnerLoc.clip.durationTicks - tpf;
    const partnerRightId = canSplitPartner ? `${partnerLoc.clip.id}-r-${freezeClip.id}` : null;

    const { fadeInTicks: _rfi, keyframes: _rkf, title: _rti, ...rightRest } = clip;
    void _rfi; void _rkf; void _rti;
    const rightParams = shiftMasksPathKeyframes(cloneClipParams(clip.params), rightKfShiftTicks);
    const rightKf = cloneClipKeyframes(clip.keyframes, rightKfShiftTicks);
    const rightClip: TimelineClip = clampClipFadesToDuration({
      ...rightRest,
      id: cmd.rightClipId,
      timelineStartTicks: splitAt + freezeDuration,
      durationTicks: rightDuration,
      sourceInTicks: rightSourceIn,
      linkedClipId: partnerRightId,
      params: rightParams,
      ...(clip.title ? { title: cloneClipTitle(clip.title) } : {}),
      ...(rightKf ? { keyframes: rightKf } : {}),
    });

    const nextClips = loc.track.clips.flatMap((c) => {
      if (c.id === clip.id) return [leftClip, freezeClip, rightClip];
      if (c.timelineStartTicks >= end) {
        return [{ ...c, timelineStartTicks: c.timelineStartTicks + freezeDuration }];
      }
      return [c];
    });
    tracks[loc.trackIndex] = pruneTrackTransitions({ ...loc.track, clips: nextClips });

    if (canSplitPartner && partnerLoc && partnerRightId) {
      const pClip = partnerLoc.clip;
      const pLeftDur = splitAt - pClip.timelineStartTicks;
      const pRightDur = pClip.timelineStartTicks + pClip.durationTicks - splitAt;
      const pEnd = pClip.timelineStartTicks + pClip.durationTicks;
      const pSplit = computeSplitSourceInTicks(pClip, pLeftDur, pRightDur);
      const { fadeOutTicks: _pfo, ...pLeftRest } = pClip;
      void _pfo;
      const pLeft: TimelineClip = clampClipFadesToDuration({
        ...pLeftRest,
        durationTicks: pLeftDur,
        sourceInTicks: pSplit.leftSourceIn,
      });
      const { fadeInTicks: _pfi, keyframes: _pkf, ...pRightRest } = pClip;
      void _pfi; void _pkf;
      const pRightKf = cloneClipKeyframes(pClip.keyframes, pSplit.rightKfShiftTicks);
      const pRight: TimelineClip = clampClipFadesToDuration({
        ...pRightRest,
        id: partnerRightId,
        timelineStartTicks: splitAt + freezeDuration,
        durationTicks: pRightDur,
        sourceInTicks: pSplit.rightSourceIn,
        linkedClipId: rightClip.id,
        params: cloneClipParams(pClip.params),
        ...(pRightKf ? { keyframes: pRightKf } : {}),
      });
      const nextPClips = partnerLoc.track.clips.flatMap((c) => {
        if (c.id === pClip.id) return [pLeft, pRight];
        if (c.timelineStartTicks >= pEnd) {
          return [{ ...c, timelineStartTicks: c.timelineStartTicks + freezeDuration }];
        }
        return [c];
      });
      tracks[partnerLoc.trackIndex] = pruneTrackTransitions({
        ...partnerLoc.track,
        clips: nextPClips,
      });
    } else if (partnerLoc && !partnerLoc.track.locked) {
      // Partner didn't span splitAt (e.g. J/L-cut): still shift downstream partner clips >= end!
      const pCut = Math.max(end, partnerLoc.clip.timelineStartTicks + partnerLoc.clip.durationTicks);
      const nextPClips = partnerLoc.track.clips.map((c) =>
        c.timelineStartTicks >= pCut
          ? { ...c, timelineStartTicks: c.timelineStartTicks + freezeDuration }
          : c
      );
      tracks[partnerLoc.trackIndex] = pruneTrackTransitions({
        ...partnerLoc.track,
        clips: nextPClips,
      });
    }
    return { ...state, tracks };
  }

  // Boundary/tail freeze fallback (keeps linked audio track downstream in sync!)
  const tailTicks = end;
  const freezeEnd = tailTicks + freezeDuration;
  const freezeClip = buildFreezeClip(tailTicks);
  const partnerLoc = clip.linkedClipId !== null ? findClipLocation(state, clip.linkedClipId) : null;
  const vShift = computeTailInsertShift(loc.track, tailTicks, freezeEnd);
  const aCut = partnerLoc
    ? Math.max(tailTicks, partnerLoc.clip.timelineStartTicks + partnerLoc.clip.durationTicks)
    : tailTicks;
  const nextClips = loc.track.clips.map((c) =>
    vShift > 0 && c.timelineStartTicks >= tailTicks
      ? { ...c, timelineStartTicks: c.timelineStartTicks + vShift }
      : c
  );
  nextClips.push(freezeClip);
  nextClips.sort((a, b) => a.timelineStartTicks - b.timelineStartTicks);
  tracks[loc.trackIndex] = pruneTrackTransitions({ ...loc.track, clips: nextClips });

  if (vShift > 0 && partnerLoc && !partnerLoc.track.locked) {
    const nextPClips = partnerLoc.track.clips.map((c) =>
      c.timelineStartTicks >= aCut
        ? { ...c, timelineStartTicks: c.timelineStartTicks + vShift }
        : c
    );
    tracks[partnerLoc.trackIndex] = pruneTrackTransitions({
      ...partnerLoc.track,
      clips: nextPClips,
    });
  }
  return { ...state, tracks };
}

export function reduceFreezeLastFrame(
  state: ProjectState,
  cmd: {
    readonly clipId: string;
    readonly freezeClipId: string;
    readonly durationTicks?: Ticks;
  }
): ProjectState {
  if (!cmd.freezeClipId || findClipLocation(state, cmd.freezeClipId)) return state;
  const loc = findClipLocation(state, cmd.clipId);
  if (!loc || loc.track.locked || loc.track.kind !== 'video') return state;

  const fps = state.sequence.fps;
  const tpf = ticksPerFrame(fps);
  const freezeDuration = Math.max(
    tpf,
    snapTicksToFrame(cmd.durationTicks ?? TICKS_PER_SECOND * 2, fps)
  );

  const clip = loc.clip;
  const asset = findAssetById(state, clip.assetId);
  const speed = clip.params.speed > 0 ? clip.params.speed : 1;
  const reversed = Boolean(clip.params.reversed);

  let holdSourceTicks = clip.sourceInTicks;
  if (!clip.params.freezeFrame && !clip.title && asset?.kind !== 'image') {
    if (reversed) {
      holdSourceTicks = clip.sourceInTicks;
    } else {
      const rawLast = clip.sourceInTicks + Math.round(clip.durationTicks * speed) - tpf;
      const maxSource =
        asset && asset.durationTicks > 0 ? Math.max(0, asset.durationTicks - tpf) : rawLast;
      holdSourceTicks = Math.max(0, Math.min(rawLast, maxSource));
    }
  }

  const tailTicks = clip.timelineStartTicks + clip.durationTicks;
  const freezeEnd = tailTicks + freezeDuration;
  const clonedParams = cloneClipParams(clip.params);
  const freezeClip: TimelineClip = {
    id: cmd.freezeClipId,
    assetId: clip.assetId,
    trackId: loc.track.id,
    name: `${clip.name} (Freeze)`,
    timelineStartTicks: tailTicks,
    durationTicks: freezeDuration,
    sourceInTicks: holdSourceTicks,
    linkedClipId: null,
    ...(clip.title ? { title: cloneClipTitle(clip.title) } : {}),
    params: {
      ...clonedParams,
      speed: 1,
      reversed: false,
      freezeFrame: true,
      audio: { ...clonedParams.audio, muted: true },
    },
    ...(clip.originalAssetId ? { originalAssetId: clip.originalAssetId } : {}),
    ...(clip.upscaledVariants ? { upscaledVariants: clip.upscaledVariants } : {}),
  };

  const shiftDelta = computeTailInsertShift(loc.track, tailTicks, freezeEnd);
  const nextClips = loc.track.clips.map((c) =>
    shiftDelta > 0 && c.timelineStartTicks >= tailTicks
      ? { ...c, timelineStartTicks: c.timelineStartTicks + shiftDelta }
      : c
  );
  nextClips.push(freezeClip);
  nextClips.sort((a, b) => a.timelineStartTicks - b.timelineStartTicks);

  const tracks = state.tracks.slice();
  tracks[loc.trackIndex] = pruneTrackTransitions({ ...loc.track, clips: nextClips });

  // Also shift downstream clips on the linked audio track so downstream A/V pairs never lose sync!
  const partnerLoc = clip.linkedClipId !== null ? findClipLocation(state, clip.linkedClipId) : null;
  if (shiftDelta > 0 && partnerLoc && !partnerLoc.track.locked) {
    const aCut = Math.max(tailTicks, partnerLoc.clip.timelineStartTicks + partnerLoc.clip.durationTicks);
    const nextPClips = partnerLoc.track.clips.map((c) =>
      c.timelineStartTicks >= aCut
        ? { ...c, timelineStartTicks: c.timelineStartTicks + shiftDelta }
        : c
    );
    tracks[partnerLoc.trackIndex] = pruneTrackTransitions({
      ...partnerLoc.track,
      clips: nextPClips,
    });
  }

  return { ...state, tracks };
}
