import {
  ClipTransition,
  ProjectState,
  RationalFps,
  Ticks,
  TimelineClip,
  TimelineTrack,
  TrackKind,
  snapTicksToFrame,
} from '../../contracts';
import { clearDanglingLinks, insertClipNonOverlapping } from './timelineClampAndInsert';
import { pruneTrackTransitions } from './timelineMetaReducers';

export interface MoveClipsCommand {
  readonly type: 'moveClips';
  readonly clipIds: readonly string[];
  readonly deltaTicks: Ticks;
  readonly videoTrackDelta?: number;
  readonly audioTrackDelta?: number;
  readonly moveLinked?: boolean;
  readonly overwrite?: boolean;
}

interface MovingEntry {
  readonly clip: TimelineClip;
  readonly srcTrackIdx: number;
  readonly destTrackIdx: number;
  readonly kind: TrackKind;
}

interface OpenInterval {
  readonly lo: Ticks;
  readonly hi: Ticks;
}

export function resolveEffectiveGroupTrackDeltas(
  tracks: readonly TimelineTrack[],
  movingClips: readonly { readonly clip: TimelineClip; readonly trackIdx: number; readonly kind: TrackKind }[],
  rawVideoDelta: number,
  rawAudioDelta: number
): { readonly videoTrackDelta: number; readonly audioTrackDelta: number } {
  const videoIndices: number[] = [];
  const audioIndices: number[] = [];
  for (let i = 0; i < tracks.length; i++) {
    if (tracks[i]!.kind === 'video') videoIndices.push(i);
    else audioIndices.push(i);
  }

  const checkDelta = (kind: TrackKind, indices: readonly number[], delta: number): number => {
    if (!Number.isInteger(delta) || delta === 0) return 0;
    for (const m of movingClips) {
      if (m.kind !== kind) continue;
      const pos = indices.indexOf(m.trackIdx);
      const nextPos = pos + delta;
      if (pos < 0 || nextPos < 0 || nextPos >= indices.length) return 0;
      const destTrack = tracks[indices[nextPos]!];
      if (!destTrack || destTrack.locked) return 0;
    }
    return delta;
  };

  return {
    videoTrackDelta: checkDelta('video', videoIndices, rawVideoDelta),
    audioTrackDelta: checkDelta('audio', audioIndices, rawAudioDelta),
  };
}

function collectMovingClips(
  tracks: readonly TimelineTrack[],
  clipIds: readonly string[],
  moveLinked: boolean
): { readonly clip: TimelineClip; readonly trackIdx: number; readonly kind: TrackKind }[] {
  const byId = new Map<string, { clip: TimelineClip; trackIdx: number; kind: TrackKind }>();
  for (let i = 0; i < tracks.length; i++) {
    const t = tracks[i]!;
    if (t.locked) continue;
    for (const c of t.clips) {
      byId.set(c.id, { clip: c, trackIdx: i, kind: t.kind });
    }
  }

  const seen = new Set<string>();
  const result: { clip: TimelineClip; trackIdx: number; kind: TrackKind }[] = [];
  const addEntry = (id: string): void => {
    if (seen.has(id)) return;
    const entry = byId.get(id);
    if (!entry) return;
    seen.add(id);
    result.push(entry);
    if (moveLinked && entry.clip.linkedClipId !== null) {
      addEntry(entry.clip.linkedClipId);
    }
  };

  for (const id of clipIds) {
    addEntry(id);
  }
  return result;
}

/**
 * Computes a single rigid-body `deltaTicks` applied identically to all moving clips
 * so no clip crosses `< 0` or overlaps any static clip on its destination track.
 */
export function computeGroupClampedDeltaTicks(opts: {
  readonly tracks: readonly TimelineTrack[];
  readonly moving: readonly { readonly clip: TimelineClip; readonly destTrackIdx: number }[];
  readonly movingIdSet: ReadonlySet<string>;
  readonly desiredDeltaTicks: Ticks;
  readonly fps: RationalFps;
}): Ticks {
  const { tracks, moving, movingIdSet, desiredDeltaTicks, fps } = opts;
  if (moving.length === 0) return 0;

  let minStart = Infinity;
  for (const m of moving) {
    if (m.clip.timelineStartTicks < minStart) minStart = m.clip.timelineStartTicks;
  }
  const minDelta = -minStart;
  const snappedDesired = Math.max(minDelta, snapTicksToFrame(desiredDeltaTicks, fps));

  const staticByTrack = new Map<number, TimelineClip[]>();
  const rawIntervals: OpenInterval[] = [];

  for (const m of moving) {
    let staticClips = staticByTrack.get(m.destTrackIdx);
    if (!staticClips) {
      const track = tracks[m.destTrackIdx];
      staticClips = track ? track.clips.filter((c) => !movingIdSet.has(c.id)) : [];
      staticByTrack.set(m.destTrackIdx, staticClips);
    }
    const mStart = m.clip.timelineStartTicks;
    const mEnd = mStart + m.clip.durationTicks;
    for (const s of staticClips) {
      const sStart = s.timelineStartTicks;
      const sEnd = sStart + s.durationTicks;
      // Open forbidden interval where (mStart + d < sEnd) && (mEnd + d > sStart)
      rawIntervals.push({ lo: sStart - mEnd, hi: sEnd - mStart });
    }
  }

  if (rawIntervals.length === 0) return snappedDesired;
  rawIntervals.sort((a, b) => a.lo - b.lo || a.hi - b.hi);

  const merged: OpenInterval[] = [rawIntervals[0]!];
  for (let i = 1; i < rawIntervals.length; i++) {
    const cur = merged[merged.length - 1]!;
    const next = rawIntervals[i]!;
    // Strict `<` preserves zero-gap flush boundaries between intervals
    if (next.lo < cur.hi) {
      merged[merged.length - 1] = { lo: cur.lo, hi: Math.max(cur.hi, next.hi) };
    } else {
      merged.push(next);
    }
  }

  for (const iv of merged) {
    if (snappedDesired > iv.lo && snappedDesired < iv.hi) {
      const loValid = iv.lo >= minDelta;
      const distLo = Math.abs(snappedDesired - iv.lo);
      const distHi = Math.abs(iv.hi - snappedDesired);
      const chosen = loValid && distLo <= distHi ? iv.lo : iv.hi;
      return Math.max(minDelta, snapTicksToFrame(chosen, fps));
    }
  }
  return snappedDesired;
}

export function reduceMoveClips(state: ProjectState, cmd: MoveClipsCommand): ProjectState {
  const moveLinked = cmd.moveLinked !== false;
  const rawMoving = collectMovingClips(state.tracks, cmd.clipIds, moveLinked);
  if (rawMoving.length === 0) return state;

  const { videoTrackDelta, audioTrackDelta } = resolveEffectiveGroupTrackDeltas(
    state.tracks,
    rawMoving,
    cmd.videoTrackDelta ?? 0,
    cmd.audioTrackDelta ?? 0
  );

  const videoIndices: number[] = [];
  const audioIndices: number[] = [];
  for (let i = 0; i < state.tracks.length; i++) {
    if (state.tracks[i]!.kind === 'video') videoIndices.push(i);
    else audioIndices.push(i);
  }

  const moving: MovingEntry[] = rawMoving.map((m) => {
    const indices = m.kind === 'video' ? videoIndices : audioIndices;
    const tDelta = m.kind === 'video' ? videoTrackDelta : audioTrackDelta;
    const destTrackIdx = tDelta === 0 ? m.trackIdx : indices[indices.indexOf(m.trackIdx) + tDelta]!;
    return { clip: m.clip, srcTrackIdx: m.trackIdx, destTrackIdx, kind: m.kind };
  });

  const movingIdSet = new Set(moving.map((m) => m.clip.id));
  const destIdxByClipId = new Map(moving.map((m) => [m.clip.id, m.destTrackIdx]));
  const fps = state.sequence.fps;

  let minStart = Infinity;
  for (const m of moving) {
    if (m.clip.timelineStartTicks < minStart) minStart = m.clip.timelineStartTicks;
  }
  const finalDelta = cmd.overwrite
    ? Math.max(-minStart, snapTicksToFrame(cmd.deltaTicks, fps))
    : computeGroupClampedDeltaTicks({
        tracks: state.tracks,
        moving,
        movingIdSet,
        desiredDeltaTicks: cmd.deltaTicks,
        fps,
      });

  if (finalDelta === 0 && videoTrackDelta === 0 && audioTrackDelta === 0) return state;

  // Migrate transitions whose participating moving clips all land on the same destination track
  const migratedByDest = new Map<number, ClipTransition[]>();
  const tracks = state.tracks.map((track, tIdx) => {
    const keptTransitions: ClipTransition[] = [];
    for (const tr of track.transitions) {
      const fromMoving = tr.fromClipId !== null && movingIdSet.has(tr.fromClipId);
      const toMoving = tr.toClipId !== null && movingIdSet.has(tr.toClipId);
      if (!fromMoving && !toMoving) {
        keptTransitions.push(tr);
        continue;
      }
      const fromDest = tr.fromClipId !== null ? destIdxByClipId.get(tr.fromClipId) : undefined;
      const toDest = tr.toClipId !== null ? destIdxByClipId.get(tr.toClipId) : undefined;
      const sameTarget =
        (tr.fromClipId === null || fromDest !== undefined) &&
        (tr.toClipId === null || toDest !== undefined) &&
        (fromDest === undefined || toDest === undefined || fromDest === toDest);
      const targetIdx = fromDest ?? toDest;
      if (sameTarget && targetIdx !== undefined) {
        if (targetIdx === tIdx) {
          keptTransitions.push(tr);
        } else {
          const list = migratedByDest.get(targetIdx) ?? [];
          list.push({ ...tr, trackId: state.tracks[targetIdx]!.id });
          migratedByDest.set(targetIdx, list);
        }
      }
    }
    return {
      ...track,
      clips: track.clips.filter((c) => !movingIdSet.has(c.id)),
      transitions: keptTransitions,
    };
  });

  for (const m of moving) {
    const destTrack = tracks[m.destTrackIdx]!;
    const movedClip: TimelineClip = {
      ...m.clip,
      trackId: destTrack.id,
      timelineStartTicks: m.clip.timelineStartTicks + finalDelta,
    };
    tracks[m.destTrackIdx] = {
      ...destTrack,
      clips: insertClipNonOverlapping(destTrack.clips, movedClip),
    };
  }

  for (const [destIdx, extraTrs] of migratedByDest.entries()) {
    const t = tracks[destIdx]!;
    tracks[destIdx] = { ...t, transitions: [...t.transitions, ...extraTrs] };
  }

  const pruned = tracks.map((t) => pruneTrackTransitions(t));
  return { ...state, tracks: clearDanglingLinks(pruned) };
}
