import {
  ProjectState,
  Ticks,
  TimelineClip,
  TimelineTrack,
  snapTicksToFrame,
} from '../../contracts';
import { findClipLocation } from './projectFactory';
import { pruneTrackTransitions } from './timelineMetaReducers';

function rippleShiftTrackAfterCut(
  track: TimelineTrack,
  removedIds: ReadonlySet<string>,
  cutEndTicks: Ticks,
  shiftTicks: Ticks
): TimelineTrack {
  const kept: TimelineClip[] = [];
  for (const c of track.clips) {
    if (removedIds.has(c.id)) continue;
    let nextClip =
      c.linkedClipId !== null && removedIds.has(c.linkedClipId)
        ? { ...c, linkedClipId: null }
        : c;

    if (nextClip.timelineStartTicks >= cutEndTicks) {
      const prevClip = kept.length > 0 ? kept[kept.length - 1] : undefined;
      const prevEnd = prevClip ? prevClip.timelineStartTicks + prevClip.durationTicks : 0;
      const shiftedStart = Math.max(prevEnd, nextClip.timelineStartTicks - shiftTicks);
      nextClip = { ...nextClip, timelineStartTicks: shiftedStart };
    }
    kept.push(nextClip);
  }
  return pruneTrackTransitions({ ...track, clips: kept });
}

export function reduceRippleDeleteClip(
  state: ProjectState,
  cmd: {
    clipId: string;
    deleteLinked?: boolean;
    rippleAllUnlockedTracks?: boolean;
  }
): ProjectState {
  const loc = findClipLocation(state, cmd.clipId);
  if (!loc || loc.track.locked) return state;

  const shiftTicks = loc.clip.durationTicks;
  const cutEndTicks = loc.clip.timelineStartTicks + loc.clip.durationTicks;

  const removedIds = new Set<string>([loc.clip.id]);
  const affectedTrackIds = new Set<string>([loc.track.id]);

  if (cmd.deleteLinked !== false && loc.clip.linkedClipId !== null) {
    const partner = findClipLocation(state, loc.clip.linkedClipId);
    if (partner && !partner.track.locked) {
      removedIds.add(partner.clip.id);
      affectedTrackIds.add(partner.track.id);
    }
  }

  const tracks = state.tracks.map((track) => {
    if (track.locked) return track;
    const shouldShift = cmd.rippleAllUnlockedTracks || affectedTrackIds.has(track.id);
    if (!shouldShift) {
      const cleaned = track.clips.map((c) =>
        c.linkedClipId !== null && removedIds.has(c.linkedClipId)
          ? { ...c, linkedClipId: null }
          : c
      );
      return { ...track, clips: cleaned };
    }
    return rippleShiftTrackAfterCut(track, removedIds, cutEndTicks, shiftTicks);
  });

  return { ...state, tracks };
}

export function reduceCloseTrackGap(
  state: ProjectState,
  cmd: { trackId: string; gapStartTicks: Ticks; gapEndTicks: Ticks }
): ProjectState {
  const idx = state.tracks.findIndex((t) => t.id === cmd.trackId);
  const track = idx >= 0 ? state.tracks[idx] : undefined;
  if (!track || track.locked) return state;

  const fps = state.sequence.fps;
  const start = snapTicksToFrame(Math.max(0, cmd.gapStartTicks), fps);
  const end = snapTicksToFrame(Math.max(0, cmd.gapEndTicks), fps);
  const shift = end - start;
  if (shift <= 0) return state;

  const hasOverlap = track.clips.some(
    (c) => c.timelineStartTicks < end && c.timelineStartTicks + c.durationTicks > start
  );
  if (hasOverlap) return state;

  const shiftedLinkedPartners = new Set<string>();
  const nextClips = track.clips.map((c) => {
    if (c.timelineStartTicks < end) return c;
    if (c.linkedClipId) shiftedLinkedPartners.add(c.linkedClipId);
    return {
      ...c,
      timelineStartTicks: snapTicksToFrame(Math.max(0, c.timelineStartTicks - shift), fps),
    };
  });

  const tracks = state.tracks.slice();
  tracks[idx] = pruneTrackTransitions({ ...track, clips: nextClips });

  // Shift linked partner clips on unlocked partner tracks if clean, or unlink if blocked!
  if (shiftedLinkedPartners.size > 0) {
    const unlinkedPrimaryIds = new Set<string>();
    for (let t = 0; t < tracks.length; t++) {
      if (t === idx) continue;
      const tr = tracks[t]!;
      const hasPartner = tr.clips.some((c) => shiftedLinkedPartners.has(c.id));
      if (!hasPartner) continue;
      if (tr.locked) {
        for (const c of tr.clips) {
          if (shiftedLinkedPartners.has(c.id) && c.linkedClipId) unlinkedPrimaryIds.add(c.linkedClipId);
        }
        tracks[t] = {
          ...tr,
          clips: tr.clips.map((c) =>
            shiftedLinkedPartners.has(c.id) ? { ...c, linkedClipId: null } : c
          ),
        };
        continue;
      }
      const partnerBlocked = tr.clips.some(
        (c) => !shiftedLinkedPartners.has(c.id) && c.timelineStartTicks < end && c.timelineStartTicks + c.durationTicks > start
      );
      if (!partnerBlocked) {
        const shiftedP = tr.clips.map((c) =>
          c.timelineStartTicks >= end
            ? { ...c, timelineStartTicks: snapTicksToFrame(Math.max(0, c.timelineStartTicks - shift), fps) }
            : c
        );
        tracks[t] = pruneTrackTransitions({ ...tr, clips: shiftedP });
      }
    }
    if (unlinkedPrimaryIds.size > 0) {
      tracks[idx] = {
        ...tracks[idx]!,
        clips: tracks[idx]!.clips.map((c) =>
          unlinkedPrimaryIds.has(c.id) ? { ...c, linkedClipId: null } : c
        ),
      };
    }
  }

  return { ...state, tracks };
}
