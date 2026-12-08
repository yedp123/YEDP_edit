import {
  ADJUSTMENT_SYNTHETIC_ASSET_ID,
  DEFAULT_TRACK_HEIGHT_PX,
  ProjectState,
  TICKS_PER_SECOND,
  Ticks,
  TimelineClip,
  TimelineTrack,
  createDefaultClipParams,
  snapTicksToFrame,
  ticksPerFrame,
} from '../../contracts';

export interface CreateAdjustmentClipCommand {
  readonly type: 'createAdjustmentClip';
  readonly clipId: string;
  readonly startTicks: Ticks;
  readonly durationTicks?: Ticks;
  readonly targetTrackId?: string;
  readonly newTrackId?: string;
  readonly newTrackName?: string;
  readonly name?: string;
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

export function reduceCreateAdjustmentClip(
  state: ProjectState,
  cmd: CreateAdjustmentClipCommand
): ProjectState {
  const fps = state.sequence.fps;
  const tpf = ticksPerFrame(fps);
  const startTicks = Math.max(0, snapTicksToFrame(cmd.startTicks, fps));
  const rawDuration = cmd.durationTicks ?? 5 * TICKS_PER_SECOND;
  const durationTicks = Math.max(tpf, snapTicksToFrame(rawDuration, fps));
  const endTicks = startTicks + durationTicks;

  const baseParams = createDefaultClipParams();
  const params = {
    ...baseParams,
    freezeFrame: true,
    transform: {
      ...baseParams.transform,
      spatialConform: 'fill' as const,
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
    const topVideo = state.tracks.find((t) => t.kind === 'video');
    if (topVideo && !topVideo.locked && !hasOverlap(topVideo, startTicks, endTicks)) {
      targetTrack = topVideo;
    }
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
    assetId: ADJUSTMENT_SYNTHETIC_ASSET_ID,
    trackId: targetTrack.id,
    name: cmd.name?.trim() ? cmd.name.trim() : 'Adjustment Layer',
    timelineStartTicks: startTicks,
    durationTicks,
    sourceInTicks: 0,
    linkedClipId: null,
    params,
    isAdjustment: true,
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
