import {
  DEFAULT_TRACK_HEIGHT_PX,
  MediaAsset,
  ProjectState,
  TimelineClip,
  TimelineTrack,
  createDefaultClipParams,
} from '../../contracts';
import { cloneClipParams, findClipLocation } from './projectFactory';

export interface ApplyStemSplitCommand {
  readonly type: 'applyStemSplit';
  readonly clipId: string;
  readonly stemsFolderId: string;
  readonly voiceAsset: MediaAsset;
  readonly backgroundAsset: MediaAsset;
  readonly backgroundClipId: string;
  readonly voiceClipId?: string;
  readonly newAudioTrackId?: string;
}

function hasOverlap(track: TimelineTrack, start: number, end: number): boolean {
  for (const c of track.clips) {
    if (c.timelineStartTicks < end && c.timelineStartTicks + c.durationTicks > start) {
      return true;
    }
  }
  return false;
}

function insertClipSorted(track: TimelineTrack, clip: TimelineClip): TimelineTrack {
  return {
    ...track,
    clips: [...track.clips, clip].sort((a, b) => a.timelineStartTicks - b.timelineStartTicks),
  };
}

export function reduceApplyStemSplit(
  state: ProjectState,
  cmd: ApplyStemSplitCommand
): ProjectState {
  const loc = findClipLocation(state, cmd.clipId);
  if (!loc || loc.track.locked) return state;

  // 1. Ensure 'Audio Stems' folder
  const existingFolder = state.folders.find(
    (f) => f.name.toLowerCase() === 'audio stems'
  );
  const folderId = existingFolder ? existingFolder.id : cmd.stemsFolderId;
  const folders = existingFolder
    ? state.folders
    : [...state.folders, { id: folderId, name: 'Audio Stems', parentId: null }];

  // 2. Register both WAV stem assets inside 'Audio Stems'
  const voiceAsset: MediaAsset = { ...cmd.voiceAsset, folderId };
  const backgroundAsset: MediaAsset = { ...cmd.backgroundAsset, folderId };
  const filteredAssets = state.assets.filter(
    (a) => a.id !== voiceAsset.id && a.id !== backgroundAsset.id
  );
  const assets = [...filteredAssets, voiceAsset, backgroundAsset];

  let tracks = state.tracks.slice();
  let primaryAudioLoc =
    loc.track.kind === 'audio'
      ? loc
      : loc.clip.linkedClipId
        ? findClipLocation(state, loc.clip.linkedClipId)
        : null;
  if (primaryAudioLoc && primaryAudioLoc.track.kind !== 'audio') {
    primaryAudioLoc = null;
  }
  if (primaryAudioLoc && primaryAudioLoc.track.locked) {
    return state;
  }

  const refClip = primaryAudioLoc ? primaryAudioLoc.clip : loc.clip;
  const startTicks = refClip.timelineStartTicks;
  const durTicks = refClip.durationTicks;
  const endTicks = startTicks + durTicks;
  const sourceInTicks = refClip.sourceInTicks;

  let voiceTrackIndex = -1;

  if (primaryAudioLoc) {
    voiceTrackIndex = primaryAudioLoc.trackIndex;
    const t = tracks[voiceTrackIndex]!;
    tracks[voiceTrackIndex] = {
      ...t,
      clips: t.clips.map((c, idx) =>
        idx === primaryAudioLoc!.clipIndex
          ? {
              ...c,
              assetId: voiceAsset.id,
              name: voiceAsset.name,
              params: {
                ...cloneClipParams(c.params),
                audio: {
                  ...c.params.audio,
                  noiseReductionEnabled: false,
                  cleanedCachePath: null,
                },
              },
            }
          : c
      ),
    };
  } else {
    // Video clip without linked audio clip -> mute embedded video audio & place Voice on AUDIO 01
    const vTrack = tracks[loc.trackIndex]!;
    const newVoiceClipId = cmd.voiceClipId ?? `${loc.clip.id}_voice`;
    tracks[loc.trackIndex] = {
      ...vTrack,
      clips: vTrack.clips.map((c, idx) =>
        idx === loc.clipIndex
          ? {
              ...c,
              linkedClipId: newVoiceClipId,
              params: {
                ...cloneClipParams(c.params),
                audio: { ...c.params.audio, muted: true },
              },
            }
          : c
      ),
    };

    voiceTrackIndex = tracks.findIndex(
      (t) => t.kind === 'audio' && !t.locked && !hasOverlap(t, startTicks, endTicks)
    );
    if (voiceTrackIndex < 0) {
      const audioCount = tracks.filter((t) => t.kind === 'audio').length;
      const newVoiceTrack: TimelineTrack = {
        id: `track-a${audioCount + 1}`,
        name: `AUDIO ${String(audioCount + 1).padStart(2, '0')}`,
        kind: 'audio',
        visible: true,
        muted: false,
        solo: false,
        locked: false,
        heightPx: DEFAULT_TRACK_HEIGHT_PX,
        clips: [],
        transitions: [],
      };
      tracks = [...tracks, newVoiceTrack];
      voiceTrackIndex = tracks.length - 1;
    }

    const voiceClip: TimelineClip = {
      id: newVoiceClipId,
      assetId: voiceAsset.id,
      trackId: tracks[voiceTrackIndex]!.id,
      name: voiceAsset.name,
      timelineStartTicks: startTicks,
      durationTicks: durTicks,
      sourceInTicks,
      linkedClipId: loc.clip.id,
      params: {
        ...createDefaultClipParams(),
        speed: refClip.params.speed,
        reversed: refClip.params.reversed,
      },
    };
    tracks[voiceTrackIndex] = insertClipSorted(tracks[voiceTrackIndex]!, voiceClip);
  }

  // 4. Find or create an audio track BELOW voiceTrackIndex for synchronized Background stem
  let bgTrackIndex = -1;
  for (let i = voiceTrackIndex + 1; i < tracks.length; i++) {
    const tr = tracks[i]!;
    if (tr.kind === 'audio' && !tr.locked && !hasOverlap(tr, startTicks, endTicks)) {
      bgTrackIndex = i;
      break;
    }
  }
  if (bgTrackIndex < 0) {
    for (let i = 0; i < tracks.length; i++) {
      if (i === voiceTrackIndex) continue;
      const tr = tracks[i]!;
      if (tr.kind === 'audio' && !tr.locked && !hasOverlap(tr, startTicks, endTicks)) {
        bgTrackIndex = i;
        break;
      }
    }
  }
  if (bgTrackIndex < 0) {
    const audioCount = tracks.filter((t) => t.kind === 'audio').length;
    const newBgTrack: TimelineTrack = {
      id: cmd.newAudioTrackId ?? `track-a${audioCount + 1}`,
      name: `AUDIO ${String(audioCount + 1).padStart(2, '0')}`,
      kind: 'audio',
      visible: true,
      muted: false,
      solo: false,
      locked: false,
      heightPx: DEFAULT_TRACK_HEIGHT_PX,
      clips: [],
      transitions: [],
    };
    tracks = [...tracks, newBgTrack];
    bgTrackIndex = tracks.length - 1;
  }

  const bgClip: TimelineClip = {
    id: cmd.backgroundClipId,
    assetId: backgroundAsset.id,
    trackId: tracks[bgTrackIndex]!.id,
    name: backgroundAsset.name,
    timelineStartTicks: startTicks,
    durationTicks: durTicks,
    sourceInTicks,
    linkedClipId: null,
    fadeInTicks: refClip.fadeInTicks,
    fadeOutTicks: refClip.fadeOutTicks,
    params: {
      ...createDefaultClipParams(),
      speed: refClip.params.speed,
      reversed: refClip.params.reversed,
    },
  };
  tracks[bgTrackIndex] = insertClipSorted(tracks[bgTrackIndex]!, bgClip);

  return {
    ...state,
    folders,
    assets,
    tracks,
  };
}
