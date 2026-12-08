import {
  ProjectState,
  Ticks,
  TimelineClip,
  snapTicksToFrame,
} from '../../contracts';
import {
  PartialClipParamsPatch,
  findAssetById,
  findClipLocation,
  mergeClipParams,
} from './projectFactory';
import {
  clampClipStartToTrack,
  clearDanglingLinks,
  computePlacedClipTiming,
  insertClipNonOverlapping,
} from './timelineClampAndInsert';
import { pruneTrackTransitions, reduceSetClipLink } from './timelineMetaReducers';

export {
  clampClipStartToTrack,
  clearDanglingLinks,
  computePlacedClipTiming,
  insertClipNonOverlapping,
};

export function reducePlaceClip(
  state: ProjectState,
  cmd: {
    clipId: string;
    assetId: string;
    trackId: string;
    timelineStartTicks: Ticks;
    durationTicks?: Ticks;
    sourceInTicks?: Ticks;
    name?: string;
    linkedClipId?: string | null;
    params?: PartialClipParamsPatch;
    overwrite?: boolean;
  }
): ProjectState {
  if (!cmd.clipId || findClipLocation(state, cmd.clipId)) return state;
  const asset = findAssetById(state, cmd.assetId);
  if (!asset) return state;
  const trackIdx = state.tracks.findIndex((t) => t.id === cmd.trackId);
  const track = trackIdx >= 0 ? state.tracks[trackIdx] : undefined;
  if (!track || track.locked) return state;

  if (track.kind === 'video' && !asset.hasVideo && asset.kind !== 'image') return state;
  if (track.kind === 'audio' && !asset.hasAudio) return state;

  const fps = state.sequence.fps;
  const { sourceIn, finalDuration } = computePlacedClipTiming(
    asset,
    cmd.sourceInTicks,
    cmd.durationTicks,
    fps
  );
  const rawStart = Math.max(0, snapTicksToFrame(cmd.timelineStartTicks, fps));
  const start = cmd.overwrite
    ? rawStart
    : clampClipStartToTrack(track.clips, null, rawStart, finalDuration, fps);

  const newClip: TimelineClip = {
    id: cmd.clipId,
    assetId: asset.id,
    trackId: track.id,
    name: cmd.name?.trim() || asset.name,
    timelineStartTicks: start,
    durationTicks: finalDuration,
    sourceInTicks: sourceIn,
    linkedClipId: null,
    params: mergeClipParams(undefined, cmd.params),
  };

  const tracks = state.tracks.slice();
  tracks[trackIdx] = pruneTrackTransitions({
    ...track,
    clips: insertClipNonOverlapping(track.clips, newClip),
  });
  const placedState: ProjectState = { ...state, tracks: clearDanglingLinks(tracks) };
  return cmd.linkedClipId
    ? reduceSetClipLink(placedState, newClip.id, cmd.linkedClipId)
    : placedState;
}

export function reduceMoveClip(
  state: ProjectState,
  cmd: {
    clipId: string;
    targetTrackId?: string;
    timelineStartTicks: Ticks;
    moveLinked?: boolean;
    overwrite?: boolean;
  }
): ProjectState {
  const loc = findClipLocation(state, cmd.clipId);
  if (!loc || loc.track.locked) return state;

  const destTrackId = cmd.targetTrackId ?? loc.track.id;
  const destTrackIdx = state.tracks.findIndex((t) => t.id === destTrackId);
  const destTrack = destTrackIdx >= 0 ? state.tracks[destTrackIdx] : undefined;
  if (!destTrack || destTrack.locked || destTrack.kind !== loc.track.kind) return state;

  const fps = state.sequence.fps;
  const rawNewStart = Math.max(0, snapTicksToFrame(cmd.timelineStartTicks, fps));
  const destExisting =
    destTrackId === loc.track.id
      ? destTrack.clips.filter((c) => c.id !== loc.clip.id)
      : destTrack.clips;
  const newStart = cmd.overwrite
    ? rawNewStart
    : clampClipStartToTrack(destExisting, loc.clip.id, rawNewStart, loc.clip.durationTicks, fps);

  const deltaTicks = newStart - loc.clip.timelineStartTicks;
  if (deltaTicks === 0 && destTrackId === loc.track.id) return state;

  const tracks = state.tracks.slice();
  const srcTrack = tracks[loc.trackIndex];
  if (!srcTrack) return state;
  const srcWithoutClip = srcTrack.clips.filter((c) => c.id !== loc.clip.id);
  tracks[loc.trackIndex] = pruneTrackTransitions({ ...srcTrack, clips: srcWithoutClip });

  const updatedDest = tracks[destTrackIdx];
  if (!updatedDest) return state;
  const movedClip: TimelineClip = {
    ...loc.clip,
    trackId: destTrackId,
    timelineStartTicks: newStart,
  };
  tracks[destTrackIdx] = pruneTrackTransitions({
    ...updatedDest,
    clips: insertClipNonOverlapping(updatedDest.clips, movedClip),
  });

  if (cmd.moveLinked !== false && loc.clip.linkedClipId !== null) {
    const linkedLoc = findClipLocation({ ...state, tracks }, loc.clip.linkedClipId);
    if (linkedLoc && !linkedLoc.track.locked) {
      const linkedTrack = tracks[linkedLoc.trackIndex];
      if (linkedTrack) {
        const rawLinkedStart = Math.max(0, linkedLoc.clip.timelineStartTicks + deltaTicks);
        const withoutLinked = linkedTrack.clips.filter((c) => c.id !== linkedLoc.clip.id);
        const linkedNewStart = cmd.overwrite
          ? rawLinkedStart
          : clampClipStartToTrack(
              withoutLinked,
              linkedLoc.clip.id,
              rawLinkedStart,
              linkedLoc.clip.durationTicks,
              fps
            );
        const movedLinked: TimelineClip = {
          ...linkedLoc.clip,
          timelineStartTicks: linkedNewStart,
        };
        tracks[linkedLoc.trackIndex] = pruneTrackTransitions({
          ...linkedTrack,
          clips: insertClipNonOverlapping(withoutLinked, movedLinked),
        });
      }
    }
  }

  return { ...state, tracks: clearDanglingLinks(tracks) };
}
