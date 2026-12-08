import {
  MediaAsset,
  ProjectState,
  Ticks,
  TimelineClip,
  TimelineTrack,
  computeClipSourceTicks,
  pathToMediaUrl,
  ticksToSeconds,
} from '../../contracts';
import { evaluateClipParamsAtTicks, findAssetById } from '../core';
import { CompositorLayerInput } from './glLayerUniforms';
import { resolveLayerTransitionState } from './glProgramHelpers';
import { createSyntheticTitleAsset, getCachedTitleCanvas } from './titleTextureRenderer';

export function seekTempVideo(video: HTMLVideoElement, url: string, targetSec: number): Promise<boolean> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (ok: boolean): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(ok);
    };
    const timer = setTimeout(() => finish(false), 2500);
    video.addEventListener(
      'loadeddata',
      () => {
        const maxDur =
          Number.isFinite(video.duration) && video.duration > 0.05
            ? video.duration - 0.025
            : targetSec;
        const safeSec = Math.max(0, Math.min(maxDur, targetSec));
        if (Math.abs(video.currentTime - safeSec) <= 0.005) {
          finish(true);
          return;
        }
        video.addEventListener('seeked', () => finish(true), { once: true });
        video.currentTime = safeSec;
      },
      { once: true }
    );
    video.addEventListener('error', () => finish(false), { once: true });
    video.src = `${url}?snap=${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    video.load();
  });
}

export function loadTempImage(url: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

export function canvasToPngBytes(canvas: HTMLCanvasElement): Promise<Uint8Array | null> {
  return new Promise((resolve) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          resolve(null);
          return;
        }
        void blob.arrayBuffer().then((ab) => resolve(new Uint8Array(ab)));
      },
      'image/png'
    );
  });
}

function computeHandleSourceTicks(clip: TimelineClip, playheadTicks: Ticks, asset: MediaAsset): Ticks {
  if (clip.params.freezeFrame) {
    return computeClipSourceTicks(clip, clip.timelineStartTicks);
  }
  const speed = Number.isFinite(clip.params.speed) && clip.params.speed > 0 ? clip.params.speed : 1;
  const elapsedTicks = Math.max(0, playheadTicks - clip.timelineStartTicks);
  const offset = Math.round(elapsedTicks * speed);
  if (clip.params.reversed) {
    const totalSrc = Math.round(clip.durationTicks * speed);
    return Math.max(0, clip.sourceInTicks + totalSrc - offset);
  }
  const maxSrc = asset.durationTicks > 0 ? Math.max(0, asset.durationTicks - 1) : Number.MAX_SAFE_INTEGER;
  return Math.max(0, Math.min(maxSrc, clip.sourceInTicks + offset));
}

export async function buildTrackClipLayer(opts: {
  readonly project: ProjectState;
  readonly track: TimelineTrack;
  readonly clip: TimelineClip;
  readonly playheadTicks: Ticks;
  readonly isOutgoingHandle: boolean;
  readonly tempVideos: HTMLVideoElement[];
}): Promise<CompositorLayerInput | null> {
  const { project, track, clip, playheadTicks, isOutgoingHandle, tempVideos } = opts;
  const evalTicks = isOutgoingHandle
    ? Math.max(clip.timelineStartTicks, clip.timelineStartTicks + clip.durationTicks - 1)
    : playheadTicks;
  const evalClip: TimelineClip = {
    ...clip,
    params: evaluateClipParamsAtTicks(clip, evalTicks),
  };
  const trState = isOutgoingHandle
    ? { alpha: 1, fadeAlpha: 1, transAlpha: 1, transKindId: -1, transProg: 0, isIncoming: false }
    : resolveLayerTransitionState(clip, track.transitions, playheadTicks);

  if (clip.title || clip.isAdjustment) {
    const titleCanvas = clip.title
      ? getCachedTitleCanvas(clip.id, clip.title, project.sequence.width, project.sequence.height)
      : null;
    return {
      trackId: track.id,
      clip: evalClip,
      asset: createSyntheticTitleAsset(project.sequence.width, project.sequence.height),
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

  const asset = findAssetById(project, clip.assetId);
  if (!asset || asset.isOffline || asset.filePath.startsWith('mock://')) return null;
  const url = pathToMediaUrl(asset.filePath);

  if (asset.kind === 'image') {
    const img = await loadTempImage(url);
    if (!img) return null;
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
  const v = document.createElement('video');
  v.muted = true;
  v.preload = 'auto';
  tempVideos.push(v);
  const srcTicks = isOutgoingHandle
    ? computeHandleSourceTicks(clip, playheadTicks, asset)
    : computeClipSourceTicks(clip, playheadTicks);
  if (!(await seekTempVideo(v, url, ticksToSeconds(srcTicks)))) return null;

  let maskElement: HTMLVideoElement | null = null;
  if (clip.params.mask.aiMattePath && clip.params.mask.aiMatteEnabled) {
    const mv = document.createElement('video');
    mv.muted = true;
    mv.preload = 'auto';
    tempVideos.push(mv);
    const baseIn = clip.params.mask.aiMatteSourceInTicks ?? clip.sourceInTicks;
    const matteOk = await seekTempVideo(
      mv,
      pathToMediaUrl(clip.params.mask.aiMattePath),
      ticksToSeconds(Math.max(0, srcTicks - baseIn))
    );
    if (matteOk && mv.readyState >= 2) maskElement = mv;
  }

  return {
    trackId: track.id,
    clip: evalClip,
    asset,
    element: v,
    ready: true,
    maskElement,
    transitionAlpha: trState.alpha,
    fadeAlpha: trState.fadeAlpha,
    transAlpha: trState.transAlpha,
    transKindId: trState.transKindId,
    transProg: trState.transProg,
    transIn: trState.isIncoming,
  };
}
