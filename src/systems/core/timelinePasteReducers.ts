import {
  ADJUSTMENT_SYNTHETIC_ASSET_ID,
  ClipAssetVariant,
  ClipKeyframeMap,
  ClipParams,
  ClipTakeItem,
  ClipTitleParams,
  ProjectState,
  TITLE_SYNTHETIC_ASSET_ID,
  Ticks,
  TimelineClip,
  snapTicksToFrame,
} from '../../contracts';
import { cloneClipKeyframes, cloneClipTitle } from './clipSplitTimingHelpers';
import { cloneClipParams, findAssetById, findClipLocation } from './projectFactory';
import { clampClipFadesToDuration, pruneTrackTransitions } from './timelineMetaReducers';
import { clampClipStartToTrack } from './timelinePlaceMoveReducers';

export interface ClipboardClipItem {
  readonly newClipId: string;
  readonly originalClipId: string;
  readonly trackId: string;
  readonly trackKind: 'video' | 'audio';
  readonly assetId: string;
  readonly name: string;
  readonly offsetTicks: Ticks;
  readonly durationTicks: Ticks;
  readonly sourceInTicks: Ticks;
  readonly linkedOriginalClipId: string | null;
  readonly params: ClipParams;
  readonly fadeInTicks?: Ticks;
  readonly fadeOutTicks?: Ticks;
  readonly title?: ClipTitleParams;
  readonly isAdjustment?: boolean;
  readonly keyframes?: ClipKeyframeMap;
  readonly originalAssetId?: string | null;
  readonly originalSourceInTicks?: Ticks;
  readonly originalDurationTicks?: Ticks;
  readonly upscaledVariants?: readonly ClipAssetVariant[];
  readonly takes?: readonly ClipTakeItem[];
  readonly activeTakeIndex?: number;
}

export function reducePasteClips(
  state: ProjectState,
  cmd: {
    readonly clips: readonly ClipboardClipItem[];
    readonly targetStartTicks: Ticks;
    readonly targetVideoTrackId?: string | null;
    readonly targetAudioTrackId?: string | null;
  }
): ProjectState {
  if (cmd.clips.length === 0) return state;
  const fps = state.sequence.fps;
  const baseStart = Math.max(0, snapTicksToFrame(cmd.targetStartTicks, fps));

  const copiedIdToNewId = new Map<string, string>();
  for (const item of cmd.clips) {
    if (!item.newClipId || findClipLocation(state, item.newClipId)) return state;
    const isSynthetic =
      Boolean(item.title) ||
      item.assetId === TITLE_SYNTHETIC_ASSET_ID ||
      Boolean(item.isAdjustment) ||
      item.assetId === ADJUSTMENT_SYNTHETIC_ASSET_ID;
    if (!isSynthetic && !findAssetById(state, item.assetId)) return state;
    copiedIdToNewId.set(item.originalClipId, item.newClipId);
  }

  const tracks = state.tracks.slice();
  const resolveTargetTrackIdx = (item: ClipboardClipItem): number => {
    if (item.trackKind === 'video' && cmd.targetVideoTrackId) {
      const idx = tracks.findIndex(
        (t) => t.id === cmd.targetVideoTrackId && t.kind === 'video' && !t.locked
      );
      if (idx >= 0) return idx;
    }
    if (item.trackKind === 'audio') {
      if (cmd.targetAudioTrackId) {
        const idx = tracks.findIndex(
          (t) => t.id === cmd.targetAudioTrackId && t.kind === 'audio' && !t.locked
        );
        if (idx >= 0) return idx;
      }
      if (cmd.targetVideoTrackId) {
        const videoTracks = tracks.filter((t) => t.kind === 'video');
        const audioTracks = tracks.filter((t) => t.kind === 'audio');
        const vOrder = videoTracks
          .slice()
          .reverse()
          .findIndex((t) => t.id === cmd.targetVideoTrackId);
        const mirrored = vOrder >= 0 ? audioTracks[vOrder] : undefined;
        if (mirrored && !mirrored.locked) {
          return tracks.findIndex((t) => t.id === mirrored.id);
        }
      }
    }
    const origIdx = tracks.findIndex((t) => t.id === item.trackId && !t.locked);
    if (origIdx >= 0) return origIdx;
    return tracks.findIndex((t) => t.kind === item.trackKind && !t.locked);
  };

  let groupShift = 0;
  for (const item of cmd.clips) {
    const tIdx = resolveTargetTrackIdx(item);
    if (tIdx < 0) continue;
    const desired = baseStart + item.offsetTicks + groupShift;
    const clamped = clampClipStartToTrack(tracks[tIdx]!.clips, null, desired, item.durationTicks, fps);
    if (clamped > desired) {
      groupShift += clamped - desired;
    }
  }

  const placedIds = new Set<string>();
  for (const item of cmd.clips) {
    const targetTrackIdx = resolveTargetTrackIdx(item);
    if (targetTrackIdx < 0) continue;

    const targetTrack = tracks[targetTrackIdx]!;
    const desiredStart = baseStart + item.offsetTicks + groupShift;
    const clampedStart = clampClipStartToTrack(
      targetTrack.clips,
      null,
      desiredStart,
      item.durationTicks,
      fps
    );

    const linkedNewId =
      item.linkedOriginalClipId !== null
        ? copiedIdToNewId.get(item.linkedOriginalClipId) ?? null
        : null;

    const clonedTitle = cloneClipTitle(item.title);
    const clonedKf = cloneClipKeyframes(item.keyframes, 0);
    const newClip: TimelineClip = clampClipFadesToDuration({
      id: item.newClipId,
      assetId: item.assetId,
      trackId: targetTrack.id,
      name: item.name,
      timelineStartTicks: clampedStart,
      durationTicks: item.durationTicks,
      sourceInTicks: item.sourceInTicks,
      linkedClipId: linkedNewId,
      params: cloneClipParams(item.params),
      ...(item.fadeInTicks !== undefined ? { fadeInTicks: item.fadeInTicks } : {}),
      ...(item.fadeOutTicks !== undefined ? { fadeOutTicks: item.fadeOutTicks } : {}),
      ...(clonedTitle ? { title: clonedTitle } : {}),
      ...(item.isAdjustment ? { isAdjustment: true } : {}),
      ...(clonedKf ? { keyframes: clonedKf } : {}),
      ...(item.originalAssetId ? { originalAssetId: item.originalAssetId } : {}),
      ...(item.originalSourceInTicks !== undefined
        ? { originalSourceInTicks: item.originalSourceInTicks }
        : {}),
      ...(item.originalDurationTicks !== undefined
        ? { originalDurationTicks: item.originalDurationTicks }
        : {}),
      ...(item.upscaledVariants ? { upscaledVariants: item.upscaledVariants } : {}),
      ...(item.takes && item.takes.length > 0
        ? {
            takes: item.takes.map((t) => ({ ...t })),
            activeTakeIndex: item.activeTakeIndex ?? 0,
          }
        : {}),
    });

    placedIds.add(newClip.id);
    const nextClips = [...targetTrack.clips, newClip].sort(
      (a, b) => a.timelineStartTicks - b.timelineStartTicks
    );
    tracks[targetTrackIdx] = pruneTrackTransitions({ ...targetTrack, clips: nextClips });
  }

  const sanitizedTracks = tracks.map((t) => ({
    ...t,
    clips: t.clips.map((c) =>
      placedIds.has(c.id) && c.linkedClipId !== null && !placedIds.has(c.linkedClipId)
        ? { ...c, linkedClipId: null }
        : c
    ),
  }));

  return { ...state, tracks: sanitizedTracks };
}
