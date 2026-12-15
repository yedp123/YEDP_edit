import { MediaAsset, Ticks, ticksToSeconds } from '../../contracts';
import { acquireDecoderSlot } from './decoderHandleHelpers';
import { DecoderSlot, resolveAssetMediaUrl, syncVideoSlotPlayback } from './decoderSlotHelpers';

export function getOrLoadImageElement(
  imageCache: Map<string, HTMLImageElement>,
  url: string
): HTMLImageElement {
  let img = imageCache.get(url);
  if (!img) {
    img = new Image();
    img.src = url;
    imageCache.set(url, img);
  }
  return img;
}

export function syncSourcePreviewSlot(opts: {
  readonly slots: DecoderSlot[];
  readonly imageCache: Map<string, HTMLImageElement>;
  readonly asset: MediaAsset | null;
  readonly sourceTicks: Ticks;
  readonly isPlaying: boolean;
  readonly proxyEnabled: boolean;
  readonly playbackRate: number;
}): { element: HTMLVideoElement | HTMLImageElement | HTMLCanvasElement | null; ready: boolean } {
  const { slots, imageCache, asset, sourceTicks, isPlaying, proxyEnabled, playbackRate } = opts;
  if (!asset) return { element: null, ready: false };
  const url = resolveAssetMediaUrl(asset, proxyEnabled);
  if (!url) return { element: null, ready: false };
  if (asset.kind === 'image') {
    const img = getOrLoadImageElement(imageCache, url);
    return { element: img, ready: img.complete && img.naturalWidth > 0 };
  }

  const nowMs = performance.now();
  const key = `src:${asset.id}`;
  const slot = acquireDecoderSlot(slots, key, 'source', url, nowMs, new Set([key]));
  for (const other of slots) {
    if (other !== slot) {
      other.video.muted = true;
      if (!other.video.paused) other.video.pause();
    }
  }
  const gain = asset.hasAudio ? 1 : null;
  syncVideoSlotPlayback(slot, ticksToSeconds(sourceTicks), isPlaying, playbackRate, gain, nowMs);
  const liveReady = slot.video.readyState >= 2 && !slot.isSeeking;
  const heldCanvas = slot.hasCachedFrame ? slot.frameCache : null;
  return {
    element: liveReady ? slot.video : (heldCanvas ?? slot.video),
    ready: liveReady || heldCanvas !== null,
  };
}
