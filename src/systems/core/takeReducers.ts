import {
  ClipTakeItem,
  MediaAsset,
  ProjectState,
  Ticks,
  TimelineClip,
  snapTicksToFrame,
  ticksPerFrame,
} from '../../contracts';
import { findAssetById, findClipLocation } from './projectFactory';
import { clampClipFadesToDuration, pruneTrackTransitions } from './timelineMetaReducers';

export interface AddClipTakeCommand {
  readonly type: 'addClipTake';
  readonly clipId: string;
  readonly assetId: string;
  readonly name?: string;
  readonly takeId?: string;
  readonly switchToNew?: boolean;
  readonly addToLinked?: boolean;
}

export interface SwitchClipTakeCommand {
  readonly type: 'switchClipTake';
  readonly clipId: string;
  readonly takeIndex: number;
  readonly switchLinked?: boolean;
}

export interface RemoveClipTakeCommand {
  readonly type: 'removeClipTake';
  readonly clipId: string;
  readonly takeIndex: number;
}

function clampDurationForTakeAsset(
  clip: TimelineClip,
  asset: MediaAsset,
  sourceInTicks: Ticks,
  fps: ProjectState['sequence']['fps']
): { durationTicks: Ticks; sourceInTicks: Ticks } {
  if (asset.kind === 'image' || asset.durationTicks <= 0) {
    return { durationTicks: clip.durationTicks, sourceInTicks };
  }
  const speed = clip.params.speed > 0 ? clip.params.speed : 1;
  const tpf = ticksPerFrame(fps);
  const safeSourceIn = Math.max(0, Math.min(Math.max(0, asset.durationTicks - tpf), sourceInTicks));
  const maxTimelineDur = snapTicksToFrame(
    Math.floor(Math.max(tpf, asset.durationTicks - safeSourceIn) / speed),
    fps,
    'floor'
  );
  return {
    durationTicks: Math.max(tpf, Math.min(clip.durationTicks, maxTimelineDur)),
    sourceInTicks: safeSourceIn,
  };
}

function applyTakeToClip(
  clip: TimelineClip,
  asset: MediaAsset,
  newTake: ClipTakeItem,
  switchToNew: boolean,
  fps: ProjectState['sequence']['fps']
): TimelineClip {
  const existingTakes: readonly ClipTakeItem[] =
    clip.takes && clip.takes.length > 0
      ? clip.takes
      : [
          {
            id: `take-1-${clip.id}`,
            assetId: clip.assetId,
            name: clip.name,
            sourceInTicks: clip.sourceInTicks,
          },
        ];
  const curIdx = Math.max(0, Math.min(existingTakes.length - 1, clip.activeTakeIndex ?? 0));
  const syncedTakes = existingTakes.map((t, idx) =>
    idx === curIdx ? { ...t, sourceInTicks: clip.sourceInTicks } : t
  );
  const nextTakes = [...syncedTakes, newTake];
  const nextIdx = switchToNew ? nextTakes.length - 1 : curIdx;
  if (!switchToNew) {
    return { ...clip, takes: nextTakes, activeTakeIndex: nextIdx };
  }
  const clamped = clampDurationForTakeAsset(clip, asset, newTake.sourceInTicks ?? 0, fps);
  const {
    originalAssetId: _oa,
    originalSourceInTicks: _osi,
    originalDurationTicks: _od,
    upscaledVariants: _uv,
    ...restClip
  } = clip;
  void _oa;
  void _osi;
  void _od;
  void _uv;
  return clampClipFadesToDuration({
    ...restClip,
    assetId: newTake.assetId,
    name: newTake.name,
    sourceInTicks: clamped.sourceInTicks,
    durationTicks: clamped.durationTicks,
    takes: nextTakes,
    activeTakeIndex: nextIdx,
    params: {
      ...clip.params,
      mask: { ...clip.params.mask, aiMattePath: null, aiMatteEnabled: false },
      audio: { ...clip.params.audio, cleanedCachePath: null },
    },
  });
}

export function reduceAddClipTake(state: ProjectState, cmd: AddClipTakeCommand): ProjectState {
  const loc = findClipLocation(state, cmd.clipId);
  const asset = findAssetById(state, cmd.assetId);
  if (!loc || !asset || loc.track.locked || loc.clip.title || loc.clip.isAdjustment) {
    return state;
  }
  const switchToNew = cmd.switchToNew !== false;
  const newTake: ClipTakeItem = {
    id: cmd.takeId ?? `take-${Date.now().toString(36)}`,
    assetId: asset.id,
    name: cmd.name?.trim() ? cmd.name.trim() : asset.name,
    sourceInTicks: 0,
  };

  const partnerLoc =
    cmd.addToLinked !== false && loc.clip.linkedClipId
      ? findClipLocation(state, loc.clip.linkedClipId)
      : null;
  const canUpdatePartner = Boolean(
    partnerLoc &&
      !partnerLoc.track.locked &&
      ((partnerLoc.track.kind === 'audio' && asset.hasAudio) ||
        (partnerLoc.track.kind === 'video' && (asset.hasVideo || asset.kind === 'image')))
  );

  return {
    ...state,
    tracks: state.tracks.map((track) =>
      pruneTrackTransitions({
        ...track,
        clips: track.clips.map((c) => {
          if (c.id === loc.clip.id) {
            return applyTakeToClip(c, asset, newTake, switchToNew, state.sequence.fps);
          }
          if (canUpdatePartner && partnerLoc && c.id === partnerLoc.clip.id) {
            return applyTakeToClip(
              c,
              asset,
              { ...newTake, id: `${newTake.id}-av` },
              switchToNew,
              state.sequence.fps
            );
          }
          return c;
        }),
      })
    ),
  };
}

function switchSingleClipTake(
  state: ProjectState,
  clip: TimelineClip,
  takeIndex: number
): TimelineClip {
  const takes = clip.takes;
  if (!takes || takes.length === 0) return clip;
  const nextIdx = Math.max(0, Math.min(takes.length - 1, Math.trunc(takeIndex)));
  const curIdx = Math.max(0, Math.min(takes.length - 1, clip.activeTakeIndex ?? 0));
  if (nextIdx === curIdx) return clip;

  const targetTake = takes[nextIdx]!;
  const targetAsset = findAssetById(state, targetTake.assetId);
  if (!targetAsset) return clip;

  const syncedTakes = takes.map((t, idx) =>
    idx === curIdx ? { ...t, sourceInTicks: clip.sourceInTicks } : t
  );
  const clamped = clampDurationForTakeAsset(
    clip,
    targetAsset,
    targetTake.sourceInTicks ?? 0,
    state.sequence.fps
  );
  const {
    originalAssetId: _oa,
    originalSourceInTicks: _osi,
    originalDurationTicks: _od,
    upscaledVariants: _uv,
    ...restClip
  } = clip;
  void _oa;
  void _osi;
  void _od;
  void _uv;
  return clampClipFadesToDuration({
    ...restClip,
    assetId: targetTake.assetId,
    name: targetTake.name,
    sourceInTicks: clamped.sourceInTicks,
    durationTicks: clamped.durationTicks,
    takes: syncedTakes,
    activeTakeIndex: nextIdx,
    params: {
      ...clip.params,
      mask: { ...clip.params.mask, aiMattePath: null, aiMatteEnabled: false },
      audio: { ...clip.params.audio, cleanedCachePath: null },
    },
  });
}

export function reduceSwitchClipTake(state: ProjectState, cmd: SwitchClipTakeCommand): ProjectState {
  const loc = findClipLocation(state, cmd.clipId);
  if (!loc || loc.track.locked || !loc.clip.takes || loc.clip.takes.length === 0) return state;

  const partnerLoc =
    cmd.switchLinked !== false && loc.clip.linkedClipId
      ? findClipLocation(state, loc.clip.linkedClipId)
      : null;

  return {
    ...state,
    tracks: state.tracks.map((track) =>
      pruneTrackTransitions({
        ...track,
        clips: track.clips.map((c) => {
          if (c.id === loc.clip.id) return switchSingleClipTake(state, c, cmd.takeIndex);
          if (
            partnerLoc &&
            !partnerLoc.track.locked &&
            c.id === partnerLoc.clip.id &&
            c.takes &&
            cmd.takeIndex < c.takes.length
          ) {
            return switchSingleClipTake(state, c, cmd.takeIndex);
          }
          return c;
        }),
      })
    ),
  };
}

export function reduceRemoveClipTake(state: ProjectState, cmd: RemoveClipTakeCommand): ProjectState {
  const loc = findClipLocation(state, cmd.clipId);
  if (!loc || loc.track.locked || !loc.clip.takes || loc.clip.takes.length <= 1) return state;
  const idx = Math.max(0, Math.min(loc.clip.takes.length - 1, Math.trunc(cmd.takeIndex)));
  const curIdx = Math.max(0, Math.min(loc.clip.takes.length - 1, loc.clip.activeTakeIndex ?? 0));
  const remaining = loc.clip.takes.filter((_, i) => i !== idx);
  let nextClip: TimelineClip = loc.clip;
  if (idx === curIdx) {
    const switched = switchSingleClipTake(state, loc.clip, idx > 0 ? idx - 1 : 1);
    nextClip = switched;
  }
  const adjustedIdx =
    idx < curIdx ? curIdx - 1 : idx === curIdx ? Math.max(0, Math.min(remaining.length - 1, curIdx)) : curIdx;
  const finalClip: TimelineClip =
    remaining.length <= 1
      ? (({ takes: _t, activeTakeIndex: _a, ...rest }) => rest)(nextClip)
      : { ...nextClip, takes: remaining, activeTakeIndex: adjustedIdx };

  return {
    ...state,
    tracks: state.tracks.map((track) =>
      track.id === loc.track.id
        ? pruneTrackTransitions({
            ...track,
            clips: track.clips.map((c) => (c.id === loc.clip.id ? finalClip : c)),
          })
        : track
    ),
  };
}
