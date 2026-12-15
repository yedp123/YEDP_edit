import {
  DEFAULT_TRACK_HEIGHT_PX,
  MAX_TRACK_HEIGHT_PX,
  MIN_TRACK_HEIGHT_PX,
  ProjectState,
  SequenceSettings,
  TimelineTrack,
  TrackKind,
  assertValidRationalFps,
} from '../../contracts';

export function reduceRenameProject(state: ProjectState, projectName: string): ProjectState {
  const trimmed = projectName.trim();
  if (!trimmed || trimmed === state.projectName) return state;
  return { ...state, projectName: trimmed };
}

export function reduceUpdateSequenceSettings(
  state: ProjectState,
  patch: Partial<SequenceSettings>
): ProjectState {
  const nextFps = patch.fps
    ? assertValidRationalFps({ num: patch.fps.num, den: patch.fps.den })
    : state.sequence.fps;
  const width = patch.width ?? state.sequence.width;
  const height = patch.height ?? state.sequence.height;
  const sampleRateHz = patch.sampleRateHz ?? state.sequence.sampleRateHz;
  const backgroundColor =
    patch.backgroundColor !== undefined
      ? patch.backgroundColor
      : (state.sequence.backgroundColor ?? '#000000');

  if (!Number.isSafeInteger(width) || width <= 0 || !Number.isSafeInteger(height) || height <= 0) {
    throw new RangeError(`Invalid sequence dimensions: ${width}x${height}`);
  }
  if (!Number.isSafeInteger(sampleRateHz) || sampleRateHz <= 0) {
    throw new RangeError(`Invalid sequence sampleRateHz: ${sampleRateHz}`);
  }
  if (typeof backgroundColor !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(backgroundColor)) {
    throw new RangeError(`Invalid sequence backgroundColor: ${String(backgroundColor)}`);
  }

  let inPoint =
    patch.inPointTicks !== undefined ? patch.inPointTicks : (state.sequence.inPointTicks ?? null);
  let outPoint =
    patch.outPointTicks !== undefined ? patch.outPointTicks : (state.sequence.outPointTicks ?? null);
  if (inPoint !== null && outPoint !== null && inPoint >= outPoint) {
    outPoint = null;
  }

  return {
    ...state,
    sequence: {
      width,
      height,
      fps: nextFps,
      sampleRateHz,
      backgroundColor,
      inPointTicks: inPoint,
      outPointTicks: outPoint,
    },
  };
}

export function reduceAddTrack(
  state: ProjectState,
  trackId: string,
  name: string,
  kind: TrackKind
): ProjectState {
  if (!trackId || state.tracks.some((t) => t.id === trackId)) return state;
  const sameKindCount = state.tracks.filter((t) => t.kind === kind).length;
  const newTrack: TimelineTrack = {
    id: trackId,
    name: name.trim() || `${kind.toUpperCase()} ${String(sameKindCount + 1).padStart(2, '0')}`,
    kind,
    visible: true,
    muted: false,
    solo: false,
    locked: false,
    clips: [],
    transitions: [],
  };
  return {
    ...state,
    tracks: kind === 'video' ? [newTrack, ...state.tracks] : [...state.tracks, newTrack],
  };
}

export function reduceRemoveTrack(state: ProjectState, trackId: string): ProjectState {
  const target = state.tracks.find((t) => t.id === trackId);
  if (!target || target.locked) return state;
  const sameKindCount = state.tracks.filter((t) => t.kind === target.kind).length;
  if (sameKindCount <= 1) return state;

  const removedClipIds = new Set(target.clips.map((c) => c.id));
  const tracks = state.tracks
    .filter((t) => t.id !== trackId)
    .map((t) => ({
      ...t,
      clips: t.clips.map((c) =>
        c.linkedClipId !== null && removedClipIds.has(c.linkedClipId)
          ? { ...c, linkedClipId: null }
          : c
      ),
    }));
  return { ...state, tracks };
}

export function reduceUpdateTrackFlags(
  state: ProjectState,
  trackId: string,
  flags: { visible?: boolean; muted?: boolean; solo?: boolean; locked?: boolean; name?: string }
): ProjectState {
  const idx = state.tracks.findIndex((t) => t.id === trackId);
  const current = idx >= 0 ? state.tracks[idx] : undefined;
  if (!current) return state;

  const nextName = flags.name !== undefined ? flags.name.trim() || current.name : current.name;
  const nextVisible = flags.visible ?? current.visible;
  const nextMuted = flags.muted ?? current.muted;
  const nextSolo = flags.solo ?? current.solo;
  const nextLocked = flags.locked ?? current.locked;

  if (
    nextName === current.name &&
    nextVisible === current.visible &&
    nextMuted === current.muted &&
    nextSolo === current.solo &&
    nextLocked === current.locked
  ) {
    return state;
  }

  const updated: TimelineTrack = {
    ...current,
    name: nextName,
    visible: nextVisible,
    muted: nextMuted,
    solo: nextSolo,
    locked: nextLocked,
  };
  const tracks = state.tracks.slice();
  tracks[idx] = updated;
  return { ...state, tracks };
}

export function reduceSetTrackHeight(
  state: ProjectState,
  trackId: string,
  heightPx: number
): ProjectState {
  if (!Number.isFinite(heightPx)) return state;
  const clamped = Math.max(MIN_TRACK_HEIGHT_PX, Math.min(MAX_TRACK_HEIGHT_PX, Math.round(heightPx)));
  const idx = state.tracks.findIndex((t) => t.id === trackId);
  const current = idx >= 0 ? state.tracks[idx] : undefined;
  if (!current || (current.heightPx ?? DEFAULT_TRACK_HEIGHT_PX) === clamped) return state;

  const tracks = state.tracks.slice();
  tracks[idx] = { ...current, heightPx: clamped };
  return { ...state, tracks };
}
