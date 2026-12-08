import {
  MediaAsset,
  ProjectState,
  Ticks,
  TimelineClip,
  TimelineTrack,
  computeMorphCutCacheKey,
  ticksToSeconds,
} from '../../contracts';
import {
  ensureMorphCutGenerated,
  getCachedMorphCutPath,
  useEditorStore,
} from '../../shared';
import { findAssetById } from '../core';
import { acquireDecoderSlot } from './decoderHandleHelpers';
import {
  ActiveVideoLayer,
  DecoderSlot,
  pathToMediaUrl,
  syncVideoSlotPlayback,
} from './decoderSlotHelpers';

export function resolveMorphBridgeLayer(opts: {
  readonly slots: DecoderSlot[];
  readonly project: ProjectState;
  readonly track: TimelineTrack;
  readonly fromClip: TimelineClip;
  readonly activeClip: TimelineClip;
  readonly playheadTicks: Ticks;
  readonly isPlaying: boolean;
  readonly playbackRate: number;
  readonly nowMs: number;
  readonly protectedKeys: Set<string>;
  readonly maxPoolSize: number;
}): ActiveVideoLayer | null {
  const {
    slots,
    project,
    track,
    fromClip,
    activeClip,
    playheadTicks,
    isPlaying,
    playbackRate,
    nowMs,
    protectedKeys,
    maxPoolSize,
  } = opts;

  const localTicks = playheadTicks - activeClip.timelineStartTicks;
  if (localTicks < 0) return null;

  const tr = track.transitions.find(
    (t) =>
      t.kind === 'morph-cut' &&
      t.fromClipId === fromClip.id &&
      t.toClipId === activeClip.id &&
      localTicks < Math.max(1, t.durationTicks)
  );
  if (!tr) return null;

  const assetA = findAssetById(project, fromClip.assetId);
  const assetB = findAssetById(project, activeClip.assetId);
  if (!assetA || !assetB) return null;

  const cacheKey = computeMorphCutCacheKey({
    clipA: fromClip,
    assetA,
    clipB: activeClip,
    assetB,
    transitionDurationTicks: tr.durationTicks,
    fps: project.sequence.fps,
  });

  const morphPath = getCachedMorphCutPath(cacheKey);
  if (!morphPath) {
    ensureMorphCutGenerated({
      transition: tr,
      clipA: fromClip,
      assetA,
      clipB: activeClip,
      assetB,
      seqWidth: project.sequence.width,
      seqHeight: project.sequence.height,
      fps: project.sequence.fps,
      projectFilePath: useEditorStore.getState().projectFilePath,
    });
    return null;
  }

  const slotKey = `morph:${tr.id}`;
  protectedKeys.add(slotKey);
  const slot = acquireDecoderSlot(
    slots,
    slotKey,
    track.id,
    pathToMediaUrl(morphPath),
    nowMs,
    protectedKeys,
    maxPoolSize
  );

  syncVideoSlotPlayback(
    slot,
    ticksToSeconds(localTicks),
    isPlaying,
    Math.min(4, Math.max(0.25, playbackRate)),
    null,
    nowMs
  );

  const liveReady = slot.video.readyState >= 2 && !slot.isSeeking;
  const heldCanvas = slot.hasCachedFrame ? slot.frameCache : null;
  if (!liveReady && !heldCanvas) {
    return null;
  }

  const bridgeAsset: MediaAsset = {
    ...assetB,
    id: `__morph_${tr.id}`,
    width: project.sequence.width,
    height: project.sequence.height,
    hasAudio: false,
  };
  const bridgeClip: TimelineClip = {
    ...activeClip,
    params: {
      ...activeClip.params,
      transform: { ...activeClip.params.transform, spatialConform: 'fit' },
    },
  };

  return {
    trackId: track.id,
    clip: bridgeClip,
    asset: bridgeAsset,
    element: liveReady ? slot.video : heldCanvas!,
    ready: true,
    isMorphBridge: true,
  };
}
