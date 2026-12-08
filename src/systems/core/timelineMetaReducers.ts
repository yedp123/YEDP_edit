import {
  ClipTransition,
  ProjectState,
  Ticks,
  TimelineClip,
  TimelineTrack,
  TransitionAlignment,
  TransitionKind,
  snapTicksToFrame,
  ticksPerFrame,
} from '../../contracts';
import { findClipLocation } from './projectFactory';
export {
  reduceAddMarker,
  reduceBatchUpdateClipParams,
  reduceMoveMarker,
  reduceRemoveMarker,
  reduceRenameMarker,
  reduceUpdateClipParams,
  reduceUpdateMarker,
} from './timelineMarkerParamReducers';

export function clampClipFadesToDuration(clip: TimelineClip): TimelineClip {
  const dur = clip.durationTicks;
  const fIn = clip.fadeInTicks !== undefined ? Math.max(0, Math.min(dur, clip.fadeInTicks)) : undefined;
  const fOut = clip.fadeOutTicks !== undefined ? Math.max(0, Math.min(dur, clip.fadeOutTicks)) : undefined;
  if (fIn === clip.fadeInTicks && fOut === clip.fadeOutTicks) return clip;
  return {
    ...clip,
    ...(fIn !== undefined ? { fadeInTicks: fIn } : {}),
    ...(fOut !== undefined ? { fadeOutTicks: fOut } : {}),
  };
}

export function pruneTrackTransitions(track: TimelineTrack): TimelineTrack {
  if (track.transitions.length === 0) return track;
  const clipById = new Map<string, TimelineClip>();
  for (const clip of track.clips) {
    clipById.set(clip.id, clip);
  }

  let mutated = false;
  const validTransitions: ClipTransition[] = [];
  for (const tr of track.transitions) {
    if (tr.fromClipId === null && tr.toClipId === null) {
      mutated = true;
      continue;
    }
    const fromClip = tr.fromClipId !== null ? clipById.get(tr.fromClipId) : null;
    const toClip = tr.toClipId !== null ? clipById.get(tr.toClipId) : null;
    if (tr.fromClipId !== null && !fromClip) {
      mutated = true;
      continue;
    }
    if (tr.toClipId !== null && !toClip) {
      mutated = true;
      continue;
    }
    if (fromClip && toClip) {
      const fromEnd = fromClip.timelineStartTicks + fromClip.durationTicks;
      if (fromEnd !== toClip.timelineStartTicks) {
        mutated = true;
        continue;
      }
    }
    const maxDur = Math.min(
      fromClip ? fromClip.durationTicks : tr.durationTicks,
      toClip ? toClip.durationTicks : tr.durationTicks
    );
    const clampedDur = Math.max(1, Math.min(tr.durationTicks, maxDur));
    if (clampedDur !== tr.durationTicks) {
      mutated = true;
      validTransitions.push({ ...tr, durationTicks: clampedDur });
    } else {
      validTransitions.push(tr);
    }
  }

  if (!mutated && validTransitions.length === track.transitions.length) return track;
  return { ...track, transitions: validTransitions };
}

export function reduceSetClipLink(
  state: ProjectState,
  clipId: string,
  linkedClipId: string | null
): ProjectState {
  if (clipId === linkedClipId) return state;
  const locA = findClipLocation(state, clipId);
  if (!locA) return state;

  if (linkedClipId !== null) {
    const locB = findClipLocation(state, linkedClipId);
    if (!locB || locB.track.id === locA.track.id) return state;
  }

  const oldPartnerOfA = locA.clip.linkedClipId;
  const oldPartnerOfB =
    linkedClipId !== null ? findClipLocation(state, linkedClipId)?.clip.linkedClipId ?? null : null;

  const tracks = state.tracks.map((track) => {
    let changed = false;
    const clips = track.clips.map((clip) => {
      if (clip.id === clipId) {
        changed = true;
        return { ...clip, linkedClipId };
      }
      if (linkedClipId !== null && clip.id === linkedClipId) {
        changed = true;
        return { ...clip, linkedClipId: clipId };
      }
      if (
        (oldPartnerOfA !== null && clip.id === oldPartnerOfA && clip.id !== linkedClipId) ||
        (oldPartnerOfB !== null && clip.id === oldPartnerOfB && clip.id !== clipId)
      ) {
        changed = true;
        return { ...clip, linkedClipId: null };
      }
      return clip;
    });
    return changed ? { ...track, clips } : track;
  });

  return { ...state, tracks };
}

export function reduceAddTransition(
  state: ProjectState,
  cmd: {
    transitionId: string;
    trackId: string;
    fromClipId: string | null;
    toClipId: string | null;
    kind: TransitionKind;
    alignment?: TransitionAlignment;
    durationTicks: Ticks;
  }
): ProjectState {
  if (!cmd.transitionId || (cmd.fromClipId === null && cmd.toClipId === null)) return state;
  const trackIdx = state.tracks.findIndex((t) => t.id === cmd.trackId);
  const track = trackIdx >= 0 ? state.tracks[trackIdx] : undefined;
  if (!track || track.locked) return state;

  const fromClip =
    cmd.fromClipId !== null ? track.clips.find((c) => c.id === cmd.fromClipId) ?? null : null;
  const toClip =
    cmd.toClipId !== null ? track.clips.find((c) => c.id === cmd.toClipId) ?? null : null;

  if (cmd.fromClipId !== null && !fromClip) return state;
  if (cmd.toClipId !== null && !toClip) return state;
  if (fromClip && toClip) {
    const fromEnd = fromClip.timelineStartTicks + fromClip.durationTicks;
    if (fromEnd !== toClip.timelineStartTicks) return state;
  }

  const fps = state.sequence.fps;
  const tpf = ticksPerFrame(fps);
  const snappedDuration = Math.max(tpf, snapTicksToFrame(cmd.durationTicks, fps));
  const maxAllowed = Math.min(
    fromClip ? fromClip.durationTicks : snappedDuration,
    toClip ? toClip.durationTicks : snappedDuration
  );
  const finalDuration = Math.max(tpf, Math.min(snappedDuration, maxAllowed));

  const transition: ClipTransition = {
    id: cmd.transitionId,
    trackId: track.id,
    fromClipId: cmd.fromClipId,
    toClipId: cmd.toClipId,
    kind: cmd.kind,
    alignment: cmd.alignment ?? 'center-on-cut',
    durationTicks: finalDuration,
  };

  const filtered = track.transitions.filter(
    (tr) =>
      tr.id !== cmd.transitionId &&
      !(tr.fromClipId === cmd.fromClipId && tr.toClipId === cmd.toClipId)
  );

  const tracks = state.tracks.slice();
  tracks[trackIdx] = { ...track, transitions: [...filtered, transition] };
  return { ...state, tracks };
}

export function reduceRemoveTransition(state: ProjectState, transitionId: string): ProjectState {
  let changed = false;
  const tracks = state.tracks.map((track) => {
    if (track.locked) return track;
    const next = track.transitions.filter((tr) => tr.id !== transitionId);
    if (next.length !== track.transitions.length) {
      changed = true;
      return { ...track, transitions: next };
    }
    return track;
  });
  return changed ? { ...state, tracks } : state;
}

export function reduceUpdateTransition(
  state: ProjectState,
  cmd: {
    readonly transitionId: string;
    readonly kind?: TransitionKind;
    readonly durationTicks?: Ticks;
  }
): ProjectState {
  const fps = state.sequence.fps;
  const tpf = ticksPerFrame(fps);
  let changed = false;
  const tracks = state.tracks.map((track) => {
    if (track.locked) return track;
    const idx = track.transitions.findIndex((t) => t.id === cmd.transitionId);
    if (idx < 0) return track;
    const tr = track.transitions[idx]!;
    const fromClip = tr.fromClipId ? track.clips.find((c) => c.id === tr.fromClipId) ?? null : null;
    const toClip = tr.toClipId ? track.clips.find((c) => c.id === tr.toClipId) ?? null : null;
    const rawDur =
      cmd.durationTicks !== undefined ? snapTicksToFrame(cmd.durationTicks, fps) : tr.durationTicks;
    const maxAllowed = Math.min(
      fromClip ? fromClip.durationTicks : rawDur,
      toClip ? toClip.durationTicks : rawDur
    );
    const nextDur = Math.max(tpf, Math.min(rawDur, maxAllowed));
    const nextKind = cmd.kind ?? tr.kind;
    if (nextKind === tr.kind && nextDur === tr.durationTicks) return track;
    changed = true;
    const nextTransitions = track.transitions.slice();
    nextTransitions[idx] = { ...tr, kind: nextKind, durationTicks: nextDur };
    return { ...track, transitions: nextTransitions };
  });
  return changed ? { ...state, tracks } : state;
}

export function reduceSetClipFades(
  state: ProjectState,
  cmd: {
    readonly clipId: string;
    readonly fadeInTicks?: Ticks;
    readonly fadeOutTicks?: Ticks;
    readonly updateLinked?: boolean;
  }
): ProjectState {
  const loc = findClipLocation(state, cmd.clipId);
  if (!loc || loc.track.locked) return state;
  const fps = state.sequence.fps;

  const patchClip = (clip: TimelineClip): TimelineClip => {
    const nextIn =
      cmd.fadeInTicks !== undefined
        ? Math.max(0, Math.min(clip.durationTicks, snapTicksToFrame(cmd.fadeInTicks, fps)))
        : (clip.fadeInTicks ?? 0);
    const nextOut =
      cmd.fadeOutTicks !== undefined
        ? Math.max(0, Math.min(clip.durationTicks, snapTicksToFrame(cmd.fadeOutTicks, fps)))
        : (clip.fadeOutTicks ?? 0);
    return { ...clip, fadeInTicks: nextIn, fadeOutTicks: nextOut };
  };

  const partnerId = cmd.updateLinked !== false ? loc.clip.linkedClipId : null;
  const tracks = state.tracks.map((track) => {
    if (track.locked) return track;
    let touched = false;
    const clips = track.clips.map((c) => {
      if (c.id === loc.clip.id || (partnerId !== null && c.id === partnerId)) {
        touched = true;
        return patchClip(c);
      }
      return c;
    });
    return touched ? { ...track, clips } : track;
  });
  return { ...state, tracks };
}
