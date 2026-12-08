import { ClipParams, MediaAsset, createDefaultClipParams } from '../../contracts';
import { useEditorStore } from '../../shared';
import { EditorCommand } from '../core';
import { ActiveVideoLayer } from '../playback-engine';

export function makeSourcePreviewLayer(
  asset: MediaAsset,
  element: HTMLVideoElement | HTMLImageElement | HTMLCanvasElement
): ActiveVideoLayer {
  const defaultParams = createDefaultClipParams();
  return {
    trackId: 'source',
    asset,
    element,
    ready: true,
    clip: {
      id: 'source-preview',
      assetId: asset.id,
      trackId: 'source',
      name: asset.name,
      timelineStartTicks: 0,
      durationTicks: asset.durationTicks,
      sourceInTicks: 0,
      linkedClipId: null,
      params: {
        ...defaultParams,
        transform: { ...defaultParams.transform, spatialConform: 'fit' },
      },
    },
  };
}

export async function ensureProxiesForAssets(
  assets: readonly MediaAsset[],
  projectFilePath: string | null,
  dispatch: (cmd: EditorCommand) => void
): Promise<void> {
  if (!window.yedpBridge) return;
  const candidates = assets.filter(
    (a) => a.kind === 'video' && !a.isOffline && !a.proxyPath && !a.filePath.startsWith('mock://')
  );
  if (candidates.length === 0) return;

  const cacheRoot = await window.yedpBridge.media.getDefaultCacheRoot(projectFilePath);
  for (const asset of candidates) {
    void window.yedpBridge.media
      .generateProxy({
        jobId: `proxy-${asset.id}`,
        assetId: asset.id,
        filePath: asset.filePath,
        cacheRoot,
      })
      .then((res) => {
        void dispatch;
        useEditorStore.getState().dispatchSilentMetadata({
          type: 'relinkAsset',
          assetId: asset.id,
          filePath: asset.filePath,
          isOffline: false,
          proxyPath: res.proxyPath,
        });
      })
      .catch(() => {});
  }
}

function getElementDimensions(
  el: HTMLVideoElement | HTMLImageElement | HTMLCanvasElement
): { w: number; h: number } {
  if (el instanceof HTMLVideoElement) {
    return { w: el.videoWidth, h: el.videoHeight };
  }
  if (el instanceof HTMLCanvasElement) {
    return { w: el.width, h: el.height };
  }
  return { w: el.naturalWidth, h: el.naturalHeight };
}

export function clearViewerCanvas(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  backgroundColor = '#000000'
): void {
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.fillStyle = backgroundColor;
  ctx.fillRect(0, 0, width, height);
  ctx.restore();
}

export function drawViewerOverlayText(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  message: string
): void {
  ctx.save();
  ctx.fillStyle = '#5c616c';
  ctx.font = '600 13px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(message, width / 2, height / 2);
  ctx.restore();
}

export function drawCanvasMediaLayer(
  ctx: CanvasRenderingContext2D,
  canvasW: number,
  canvasH: number,
  element: HTMLVideoElement | HTMLImageElement | HTMLCanvasElement,
  params?: ClipParams
): void {
  const { w: srcW, h: srcH } = getElementDimensions(element);
  if (srcW <= 0 || srcH <= 0) return;

  const fitScale = Math.min(canvasW / srcW, canvasH / srcH);
  const drawW = srcW * fitScale;
  const drawH = srcH * fitScale;

  ctx.save();
  if (params) {
    const { transform, opacity, grade } = params;
    ctx.globalAlpha = Math.max(0, Math.min(1, opacity / 100));

    const brightness = Math.max(0, 1 + grade.exposure * 0.25);
    const contrast = Math.max(0, 1 + grade.contrast / 120);
    const saturate = Math.max(0, 1 + grade.saturation / 100);
    ctx.filter = `brightness(${brightness}) contrast(${contrast}) saturate(${saturate})`;

    ctx.translate(canvasW / 2 + transform.positionX * 0.5, canvasH / 2 + transform.positionY * 0.5);
    ctx.rotate((transform.rotationDeg * Math.PI) / 180);
    ctx.scale(transform.scaleX / 100, transform.scaleY / 100);
  } else {
    ctx.translate(canvasW / 2, canvasH / 2);
  }

  ctx.drawImage(element, -drawW / 2, -drawH / 2, drawW, drawH);
  ctx.restore();
}
