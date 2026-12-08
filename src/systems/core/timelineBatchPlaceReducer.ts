import {
  MediaAsset,
  ProjectState,
  Ticks,
  TimelineClip,
  TimelineTrack,
  snapTicksToFrame,
} from '../../contracts';
import {
  PartialClipParamsPatch,
  findAssetById,
  findClipLocation,
  mergeClipParams,
} from './projectFactory';
import { pruneTrackTransitions } from './timelineMetaReducers';
import {
  clampClipStartToTrack,
  clearDanglingLinks,
  computePlacedClipTiming,
  insertClipNonOverlapping,
} from './timelinePlaceMoveReducers';

export interface BatchPlaceClipItem {
  readonly clipId: string;
  readonly assetId: string;
  readonly trackId?: string;
  readonly name?: string;
  readonly durationTicks?: Ticks;
  readonly sourceInTicks?: Ticks;
  readonly params?: PartialClipParamsPatch;
}

function isAssetCompatibleWithTrack(track: TimelineTrack, asset: MediaAsset): boolean {
  if (track.locked) return false;
  if (track.kind === 'video') return asset.hasVideo || asset.kind === 'image';
  return asset.hasAudio;
}

function resolveTargetTrackIndex(
  tracks: readonly TimelineTrack[],
  hoveredTrackId: string,
  asset: MediaAsset,
  explicitTrackId?: string
): number {
  if (explicitTrackId) {
    const idx = tracks.findIndex((t) => t.id === explicitTrackId);
    const explicit = idx >= 0 ? tracks[idx] : undefined;
    return explicit && isAssetCompatibleWithTrack(explicit, asset) ? idx : -1;
  }

  const isVisual = asset.hasVideo || asset.kind === 'image';
  const desiredKind = isVisual ? 'video' : asset.hasAudio ? 'audio' : null;
  if (!desiredKind) return -1;

  const hoveredIdx = tracks.findIndex((t) => t.id === hoveredTrackId);
  const hovered = hoveredIdx >= 0 ? tracks[hoveredIdx] : undefined;
  if (hovered && hovered.kind === desiredKind && !hovered.locked) {
    return hoveredIdx;
  }

  return tracks.findIndex((t) => t.kind === desiredKind && !t.locked);
}

function resolveMirroredAudioTrackIndex(
  tracks: TimelineTrack[],
  videoTrackId: string
): number {
  const videoTracks = tracks.filter((t) => t.kind === 'video');
  const vIdx = videoTracks.findIndex((t) => t.id === videoTrackId);
  const videoIndexFromBottom = vIdx >= 0 ? videoTracks.length - 1 - vIdx : 0;

  const audioTracks = tracks.filter((t) => t.kind === 'audio');
  const mirrored = audioTracks[videoIndexFromBottom];
  if (mirrored && !mirrored.locked) {
    return tracks.findIndex((t) => t.id === mirrored.id);
  }
  if (!mirrored) {
    const num = audioTracks.length + 1;
    let newId = `track-a${num}`;
    let suffix = 1;
    while (tracks.some((t) => t.id === newId)) {
      newId = `track-a${num}-${suffix++}`;
    }
    const newTrack: TimelineTrack = {
      id: newId,
      name: `AUDIO ${String(num).padStart(2, '0')}`,
      kind: 'audio',
      visible: true,
      muted: false,
      solo: false,
      locked: false,
      clips: [],
      transitions: [],
    };
    tracks.push(newTrack);
    return tracks.length - 1;
  }

  return tracks.findIndex((t) => t.kind === 'audio' && !t.locked);
}

/**
 * Places multiple clips back-to-back sequentially on their routed tracks in one atomic Undo step.
 * When `spawnLinkedAudio` is enabled (default), video assets with `hasAudio` also spawn a
 * synchronized, bidirectionally linked Audio clip on the mirrored Audio track while muting the
 * Video-track clip (`params.audio.muted = true`) to guarantee zero double-audio.
 */
export function reducePlaceClipsBatch(
  state: ProjectState,
  cmd: {
    readonly targetTrackId: string;
    readonly startTicks: Ticks;
    readonly items: readonly BatchPlaceClipItem[];
    readonly overwrite?: boolean;
    readonly spawnLinkedAudio?: boolean;
  }
): ProjectState {
  if (cmd.items.length === 0) return state;

  const fps = state.sequence.fps;
  const initialCursor = Math.max(0, snapTicksToFrame(cmd.startTicks, fps));
  const tracks = state.tracks.slice();
  const cursorByTrackId = new Map<string, Ticks>();
  const usedClipIds = new Set<string>();
  const spawnAudio = cmd.spawnLinkedAudio !== false;
  let placedAny = false;

  for (const item of cmd.items) {
    if (!item.clipId || usedClipIds.has(item.clipId)) continue;
    if (findClipLocation({ ...state, tracks }, item.clipId)) continue;

    const asset = findAssetById(state, item.assetId);
    if (!asset) continue;

    const destIdx = resolveTargetTrackIndex(tracks, cmd.targetTrackId, asset, item.trackId);
    if (destIdx < 0) continue;
    const destTrack = tracks[destIdx];
    if (!destTrack) continue;

    const rawCursor = cursorByTrackId.get(destTrack.id) ?? initialCursor;
    const { sourceIn, finalDuration } = computePlacedClipTiming(
      asset,
      item.sourceInTicks,
      item.durationTicks,
      fps
    );
    const cursor = cmd.overwrite
      ? rawCursor
      : clampClipStartToTrack(destTrack.clips, item.clipId, rawCursor, finalDuration, fps);

    const shouldSpawnAudio = spawnAudio && destTrack.kind === 'video' && asset.hasAudio;
    let audioTrackIdx = -1;
    let audioClipId: string | null = null;
    if (shouldSpawnAudio) {
      audioTrackIdx = resolveMirroredAudioTrackIndex(tracks, destTrack.id);
      if (audioTrackIdx >= 0) {
        const candidateId = `${item.clipId}__aud`;
        if (!usedClipIds.has(candidateId) && !findClipLocation({ ...state, tracks }, candidateId)) {
          audioClipId = candidateId;
        }
      }
    }

    const videoParams = audioClipId
      ? mergeClipParams(undefined, {
          ...item.params,
          audio: { ...item.params?.audio, muted: true },
        })
      : mergeClipParams(undefined, item.params);

    const newClip: TimelineClip = {
      id: item.clipId,
      assetId: asset.id,
      trackId: destTrack.id,
      name: item.name?.trim() || asset.name,
      timelineStartTicks: cursor,
      durationTicks: finalDuration,
      sourceInTicks: sourceIn,
      linkedClipId: audioClipId,
      params: videoParams,
    };

    tracks[destIdx] = pruneTrackTransitions({
      ...destTrack,
      clips: insertClipNonOverlapping(destTrack.clips, newClip),
    });
    usedClipIds.add(item.clipId);

    if (audioClipId && audioTrackIdx >= 0) {
      const audioTrack = tracks[audioTrackIdx];
      if (audioTrack) {
        const audioClip: TimelineClip = {
          id: audioClipId,
          assetId: asset.id,
          trackId: audioTrack.id,
          name: item.name?.trim() || asset.name,
          timelineStartTicks: cursor,
          durationTicks: finalDuration,
          sourceInTicks: sourceIn,
          linkedClipId: item.clipId,
          params: mergeClipParams(undefined, item.params),
        };
        tracks[audioTrackIdx] = pruneTrackTransitions({
          ...audioTrack,
          clips: insertClipNonOverlapping(audioTrack.clips, audioClip),
        });
        usedClipIds.add(audioClipId);
      }
    }

    cursorByTrackId.set(destTrack.id, cursor + finalDuration);
    placedAny = true;
  }

  if (!placedAny) return state;
  return { ...state, tracks: clearDanglingLinks(tracks) };
}
