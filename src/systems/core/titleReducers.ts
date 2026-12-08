import {
  ClipTitleParams,
  DEFAULT_TRACK_HEIGHT_PX,
  ProjectState,
  TICKS_PER_SECOND,
  TITLE_SYNTHETIC_ASSET_ID,
  Ticks,
  TimelineClip,
  TimelineTrack,
  createDefaultClipParams,
  createDefaultTitleParams,
  snapTicksToFrame,
  ticksPerFrame,
} from '../../contracts';
import { findClipLocation } from './projectFactory';

export interface CreateTitleClipCommand {
  readonly type: 'createTitleClip';
  readonly clipId: string;
  readonly startTicks: Ticks;
  readonly durationTicks?: Ticks;
  readonly targetTrackId?: string;
  readonly newTrackId?: string;
  readonly newTrackName?: string;
  readonly title?: Partial<ClipTitleParams>;
}

export interface UpdateClipTitleCommand {
  readonly type: 'updateClipTitle';
  readonly clipId: string;
  readonly patch: Partial<ClipTitleParams>;
}

function hasOverlap(track: TimelineTrack, startTicks: Ticks, endTicks: Ticks): boolean {
  for (const clip of track.clips) {
    const clipEnd = clip.timelineStartTicks + clip.durationTicks;
    if (clip.timelineStartTicks < endTicks && clipEnd > startTicks) {
      return true;
    }
  }
  return false;
}

function buildTitleClipName(title: ClipTitleParams): string {
  const firstLine = (title.text.split(/\r?\n/)[0] ?? '').trim();
  if (!firstLine) return 'Title';
  return firstLine.length > 28 ? `${firstLine.slice(0, 28)}…` : firstLine;
}

export function reduceCreateTitleClip(
  state: ProjectState,
  cmd: CreateTitleClipCommand
): ProjectState {
  const fps = state.sequence.fps;
  const tpf = ticksPerFrame(fps);
  const startTicks = Math.max(0, snapTicksToFrame(cmd.startTicks, fps));
  const rawDuration = cmd.durationTicks ?? 5 * TICKS_PER_SECOND;
  const durationTicks = Math.max(tpf, snapTicksToFrame(rawDuration, fps));
  const endTicks = startTicks + durationTicks;

  const title = createDefaultTitleParams(cmd.title);
  const params = {
    ...createDefaultClipParams(),
    freezeFrame: true,
    transform: {
      ...createDefaultClipParams().transform,
      spatialConform: 'none' as const,
    },
  };

  let targetTrack: TimelineTrack | undefined;
  if (cmd.targetTrackId) {
    const requested = state.tracks.find(
      (t) => t.id === cmd.targetTrackId && t.kind === 'video' && !t.locked
    );
    if (requested && !hasOverlap(requested, startTicks, endTicks)) {
      targetTrack = requested;
    }
  }

  if (!targetTrack) {
    targetTrack = state.tracks.find(
      (t) => t.kind === 'video' && !t.locked && !hasOverlap(t, startTicks, endTicks)
    );
  }

  let tracks = state.tracks;
  if (!targetTrack) {
    const videoCount = state.tracks.filter((t) => t.kind === 'video').length;
    const newTrack: TimelineTrack = {
      id: cmd.newTrackId ?? `track-v${videoCount + 1}`,
      name: cmd.newTrackName ?? `VIDEO ${String(videoCount + 1).padStart(2, '0')}`,
      kind: 'video',
      visible: true,
      muted: false,
      solo: false,
      locked: false,
      heightPx: DEFAULT_TRACK_HEIGHT_PX,
      clips: [],
      transitions: [],
    };
    tracks = [newTrack, ...tracks];
    targetTrack = newTrack;
  }

  const newClip: TimelineClip = {
    id: cmd.clipId,
    assetId: TITLE_SYNTHETIC_ASSET_ID,
    trackId: targetTrack.id,
    name: buildTitleClipName(title),
    timelineStartTicks: startTicks,
    durationTicks,
    sourceInTicks: 0,
    linkedClipId: null,
    params,
    title,
  };

  const nextTracks = tracks.map((track) => {
    if (track.id !== targetTrack!.id) return track;
    const nextClips = [...track.clips, newClip].sort(
      (a, b) => a.timelineStartTicks - b.timelineStartTicks
    );
    return { ...track, clips: nextClips };
  });

  return {
    ...state,
    tracks: nextTracks,
  };
}

export function reduceUpdateClipTitle(
  state: ProjectState,
  cmd: UpdateClipTitleCommand
): ProjectState {
  const loc = findClipLocation(state, cmd.clipId);
  if (!loc || loc.track.locked || !loc.clip.title) return state;

  const prev = loc.clip.title;
  const nextTitle: ClipTitleParams = {
    ...prev,
    ...cmd.patch,
    outline: { ...prev.outline, ...(cmd.patch.outline ?? {}) },
    shadow: { ...prev.shadow, ...(cmd.patch.shadow ?? {}) },
    glow: { ...prev.glow, ...(cmd.patch.glow ?? {}) },
    backgroundBox: { ...prev.backgroundBox, ...(cmd.patch.backgroundBox ?? {}) },
  };

  const nextTracks = state.tracks.map((track, tIdx) => {
    if (tIdx !== loc.trackIndex) return track;
    const nextClips = track.clips.map((clip, cIdx) =>
      cIdx === loc.clipIndex
        ? {
            ...clip,
            name: buildTitleClipName(nextTitle),
            title: nextTitle,
          }
        : clip
    );
    return { ...track, clips: nextClips };
  });

  return {
    ...state,
    tracks: nextTracks,
  };
}
