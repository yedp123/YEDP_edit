import { ProjectState, Ticks, TimelineMarker, snapTicksToFrame } from '../../contracts';
import { PartialClipParamsPatch, findClipLocation, mergeClipParams } from './projectFactory';

export function reduceAddMarker(
  state: ProjectState,
  markerId: string,
  positionTicks: Ticks,
  label: string,
  color = '#eab308'
): ProjectState {
  if (!markerId) return state;
  const snappedPos = Math.max(0, snapTicksToFrame(positionTicks, state.sequence.fps));
  const marker: TimelineMarker = {
    id: markerId,
    positionTicks: snappedPos,
    label: label.trim() || 'Marker',
    color,
  };
  const remaining = state.markers.filter((m) => m.id !== markerId);
  const markers = [...remaining, marker].sort((a, b) => a.positionTicks - b.positionTicks);
  return { ...state, markers };
}

export function reduceRemoveMarker(state: ProjectState, markerId: string): ProjectState {
  const markers = state.markers.filter((m) => m.id !== markerId);
  if (markers.length === state.markers.length) return state;
  return { ...state, markers };
}

export function reduceMoveMarker(
  state: ProjectState,
  markerId: string,
  positionTicks: Ticks
): ProjectState {
  const idx = state.markers.findIndex((m) => m.id === markerId);
  const existing = idx >= 0 ? state.markers[idx] : undefined;
  if (!existing) return state;
  const snapped = Math.max(0, snapTicksToFrame(positionTicks, state.sequence.fps));
  if (snapped === existing.positionTicks) return state;
  const markers = state.markers
    .map((m) => (m.id === markerId ? { ...m, positionTicks: snapped } : m))
    .sort((a, b) => a.positionTicks - b.positionTicks);
  return { ...state, markers };
}

export function reduceRenameMarker(
  state: ProjectState,
  markerId: string,
  label: string
): ProjectState {
  return reduceUpdateMarker(state, markerId, { label });
}

export function reduceUpdateMarker(
  state: ProjectState,
  markerId: string,
  patch: { readonly label?: string; readonly color?: string }
): ProjectState {
  const idx = state.markers.findIndex((m) => m.id === markerId);
  const existing = idx >= 0 ? state.markers[idx] : undefined;
  if (!existing) return state;
  const nextLabel = patch.label !== undefined ? patch.label.trim() || existing.label : existing.label;
  const nextColor = patch.color !== undefined ? patch.color.trim() || existing.color : existing.color;
  if (nextLabel === existing.label && nextColor === existing.color) return state;
  const markers = state.markers.map((m) =>
    m.id === markerId ? { ...m, label: nextLabel, color: nextColor } : m
  );
  return { ...state, markers };
}

export function reduceUpdateClipParams(
  state: ProjectState,
  clipId: string,
  patch: PartialClipParamsPatch
): ProjectState {
  const loc = findClipLocation(state, clipId);
  if (!loc || loc.track.locked) return state;

  const updatedClip = {
    ...loc.clip,
    params: mergeClipParams(loc.clip.params, patch),
  };

  const nextClips = loc.track.clips.slice();
  nextClips[loc.clipIndex] = updatedClip;

  const nextTracks = state.tracks.slice();
  nextTracks[loc.trackIndex] = { ...loc.track, clips: nextClips };
  return { ...state, tracks: nextTracks };
}

export function reduceBatchUpdateClipParams(
  state: ProjectState,
  updates: readonly { readonly clipId: string; readonly params: PartialClipParamsPatch }[]
): ProjectState {
  if (updates.length === 0) return state;
  let nextState = state;
  for (const item of updates) {
    nextState = reduceUpdateClipParams(nextState, item.clipId, item.params);
  }
  return nextState;
}
