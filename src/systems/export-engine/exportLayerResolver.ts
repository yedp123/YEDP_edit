import {
  ClipTransition,
  ExportRequest,
  MediaAsset,
  ProjectState,
  Ticks,
  TimelineClip,
  TimelineTrack,
  computeClipSourceTicks,
  computeMorphCutCacheKey,
  ticksToSeconds,
} from '../../contracts';
import { getCachedMorphCutPath } from '../../shared';
import { isDefaultGrade } from '../color-grade';
import { evaluateClipParamsAtTicks, findAssetById } from '../core';
import {
  CompositorLayerInput,
  createSyntheticTitleAsset,
  getCachedTitleCanvas,
  resolveLayerTransitionState,
} from '../viewer-compositor';
import { seekVideoExact } from './exportDecoderHelpers';
import { ExportMediaPool, computeExportHandleSourceTicks } from './exportMediaPool';

export function projectNeedsCompositorPipe(
  project: ProjectState,
  exportWidth?: number,
  exportHeight?: number
): boolean {
  const visibleVideoTracks = project.tracks.filter((t) => t.kind === 'video' && t.visible);
  if (visibleVideoTracks.length > 1 && visibleVideoTracks.some((t) => t.clips.length > 0)) {
    const activeTrackCount = visibleVideoTracks.filter((t) => t.clips.length > 0).length;
    if (activeTrackCount > 1) return true;
  }

  const outW = exportWidth ?? project.sequence.width;
  const outH = exportHeight ?? project.sequence.height;

  for (const track of visibleVideoTracks) {
    if (track.transitions.length > 0) return true;
    for (const clip of track.clips) {
      if (clip.title || clip.isAdjustment) return true;
      if (clip.keyframes && Object.values(clip.keyframes).some((k) => k && k.length > 0)) {
        return true;
      }
      if ((clip.params.masks?.length ?? 0) > 0) return true;
      const { transform, crop, opacity, blendMode, mask, colorKey, grade } = clip.params;
      const asset = findAssetById(project, clip.assetId);
      const conform = transform.spatialConform ?? 'none';
      const needsSpatialPipe =
        conform === 'fill' ||
        (conform === 'none' &&
          ((outW !== project.sequence.width || outH !== project.sequence.height) ||
            (asset !== null &&
              asset.width > 0 &&
              asset.height > 0 &&
              (asset.width !== project.sequence.width || asset.height !== project.sequence.height))));
      if (
        (clip.fadeInTicks ?? 0) > 0 ||
        (clip.fadeOutTicks ?? 0) > 0 ||
        needsSpatialPipe ||
        Math.abs(transform.positionX) > 0.5 ||
        Math.abs(transform.positionY) > 0.5 ||
        Math.abs(transform.scaleX - 100) > 0.5 ||
        Math.abs(transform.scaleY - 100) > 0.5 ||
        Math.abs(transform.rotationDeg) > 0.5 ||
        crop.left > 0 ||
        crop.top > 0 ||
        crop.right > 0 ||
        crop.bottom > 0 ||
        opacity < 99.9 ||
        blendMode !== 'normal' ||
        mask.shape !== 'none' ||
        Boolean(mask.aiMattePath && mask.aiMatteEnabled) ||
        colorKey?.enabled === true ||
        !isDefaultGrade(grade)
      ) {
        return true;
      }
    }
  }
  return false;
}

export async function resolveExportLayer(opts: {
  readonly req: ExportRequest;
  readonly pool: ExportMediaPool;
  readonly track: TimelineTrack;
  readonly clip: TimelineClip;
  readonly playheadTicks: Ticks;
  readonly frameIdx: number;
  readonly protectedClipIds: ReadonlySet<string>;
  readonly isOutgoingHandle: boolean;
}): Promise<CompositorLayerInput | null> {
  const { req, pool, track, clip, playheadTicks, frameIdx, protectedClipIds, isOutgoingHandle } = opts;
  const evalTicks = isOutgoingHandle
    ? Math.max(clip.timelineStartTicks, clip.timelineStartTicks + clip.durationTicks - 1)
    : playheadTicks;
  const evalClip = { ...clip, params: evaluateClipParamsAtTicks(clip, evalTicks) };
  const trState = isOutgoingHandle
    ? { alpha: 1, fadeAlpha: 1, transAlpha: 1, transKindId: -1, transProg: 0, isIncoming: false }
    : resolveLayerTransitionState(clip, track.transitions, playheadTicks);

  if (clip.title || clip.isAdjustment) {
    const titleCanvas = clip.title
      ? getCachedTitleCanvas(
          clip.id,
          clip.title,
          req.project.sequence.width,
          req.project.sequence.height
        )
      : null;
    return {
      trackId: track.id,
      clip: evalClip,
      asset: createSyntheticTitleAsset(req.project.sequence.width, req.project.sequence.height),
      element: titleCanvas,
      ready: true,
      transitionAlpha: trState.alpha,
      fadeAlpha: trState.fadeAlpha,
      transAlpha: trState.transAlpha,
      transKindId: trState.transKindId,
      transProg: trState.transProg,
      transIn: trState.isIncoming,
    };
  }

  const asset = findAssetById(req.project, clip.assetId);
  if (!asset || asset.isOffline || asset.filePath.startsWith('mock://')) return null;
  if (asset.kind === 'image') {
    const img = await pool.getImage(asset);
    return {
      trackId: track.id,
      clip: evalClip,
      asset,
      element: img,
      ready: true,
      transitionAlpha: trState.alpha,
      fadeAlpha: trState.fadeAlpha,
      transAlpha: trState.transAlpha,
      transKindId: trState.transKindId,
      transProg: trState.transProg,
      transIn: trState.isIncoming,
    };
  }
  if (!asset.hasVideo) return null;

  const video = pool.getVideoForPath(clip.id, asset.filePath, frameIdx, protectedClipIds);
  const sourceTicks = isOutgoingHandle
    ? computeExportHandleSourceTicks(clip, playheadTicks, asset)
    : computeClipSourceTicks(clip, playheadTicks);
  await seekVideoExact(video, ticksToSeconds(sourceTicks));
  let maskElement: HTMLVideoElement | null = null;
  if (clip.params.mask.aiMattePath && clip.params.mask.aiMatteEnabled) {
    const matteVideo = pool.getVideoForPath(
      `matte:${clip.id}`,
      clip.params.mask.aiMattePath,
      frameIdx,
      protectedClipIds
    );
    const baseIn = clip.params.mask.aiMatteSourceInTicks ?? clip.sourceInTicks;
    await seekVideoExact(matteVideo, ticksToSeconds(Math.max(0, sourceTicks - baseIn)));
    if (matteVideo.readyState >= 2) maskElement = matteVideo;
  }
  return {
    trackId: track.id,
    clip: evalClip,
    asset,
    element: video,
    ready: video.readyState >= 2,
    transitionAlpha: trState.alpha,
    fadeAlpha: trState.fadeAlpha,
    transAlpha: trState.transAlpha,
    transKindId: trState.transKindId,
    transProg: trState.transProg,
    transIn: trState.isIncoming,
    maskElement,
  };
}

export async function tryResolveExportMorphLayer(opts: {
  readonly req: ExportRequest;
  readonly pool: ExportMediaPool;
  readonly track: TimelineTrack;
  readonly transition: ClipTransition;
  readonly fromClip: TimelineClip;
  readonly toClip: TimelineClip;
  readonly playheadTicks: Ticks;
  readonly frameIdx: number;
  readonly protectedClipIds: ReadonlySet<string>;
}): Promise<CompositorLayerInput | null> {
  const { req, pool, track, transition, fromClip, toClip, playheadTicks, frameIdx, protectedClipIds } = opts;
  if (transition.kind !== 'morph-cut') return null;

  const assetA = findAssetById(req.project, fromClip.assetId);
  const assetB = findAssetById(req.project, toClip.assetId);
  if (!assetA || !assetB) return null;

  const cacheKey = computeMorphCutCacheKey({
    clipA: fromClip,
    assetA,
    clipB: toClip,
    assetB,
    transitionDurationTicks: transition.durationTicks,
    fps: req.project.sequence.fps,
  });
  const morphPath = getCachedMorphCutPath(cacheKey);
  if (!morphPath) return null;

  const localTicks = Math.max(0, playheadTicks - toClip.timelineStartTicks);
  const morphKey = `morph:${transition.id}`;
  const video = pool.getVideoForPath(morphKey, morphPath, frameIdx, protectedClipIds);
  await seekVideoExact(video, ticksToSeconds(localTicks));

  const evalClip: TimelineClip = {
    ...toClip,
    params: {
      ...evaluateClipParamsAtTicks(toClip, playheadTicks),
      transform: { ...toClip.params.transform, spatialConform: 'fit' },
    },
  };
  const bridgeAsset: MediaAsset = {
    ...assetB,
    id: `__morph_${transition.id}`,
    width: req.project.sequence.width,
    height: req.project.sequence.height,
  };
  return {
    trackId: track.id,
    clip: evalClip,
    asset: bridgeAsset,
    element: video,
    ready: video.readyState >= 2,
    transitionAlpha: 1,
    fadeAlpha: 1,
    transAlpha: 1,
    transKindId: -1,
    transProg: 0,
    transIn: false,
  };
}
