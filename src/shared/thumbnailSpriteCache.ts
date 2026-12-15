import { MediaAsset, ThumbnailSpriteMeta, pathToMediaUrl } from '../contracts';
import {
  createRendererJobLimiter,
  isCacheGenerationSuspended,
  subscribeCacheGenerationResume,
} from './cachePurgeGate';
import { useEditorStore } from './editorStore';

export interface LoadedThumbnailSprite {
  readonly meta: ThumbnailSpriteMeta;
  readonly spriteImg: HTMLImageElement;
  readonly spriteUrl: string;
  readonly posterUrl: string;
}

const MAX_CACHED_SPRITES = 96;
const FAILURE_COOLDOWN_MS = 15_000;
const spriteCache = new Map<string, LoadedThumbnailSprite>();
const inFlightLoads = new Map<string, Promise<LoadedThumbnailSprite | null>>();
const failedKeys = new Map<string, number>();
let cacheEpoch = 0;
const listeners = new Set<() => void>();
const runThumbLimited = createRendererJobLimiter(2, 25);

function notifyThumbnailListeners(): void {
  for (const fn of listeners) fn();
}

subscribeCacheGenerationResume(() => {
  failedKeys.clear();
  notifyThumbnailListeners();
});

export function subscribeThumbnailCache(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function clearThumbnailSpriteCache(): void {
  cacheEpoch += 1;
  spriteCache.clear();
  inFlightLoads.clear();
  failedKeys.clear();
}

function getAssetThumbKey(asset: MediaAsset): string {
  return `${cacheEpoch}::${asset.id}::${asset.thumbnailPath ?? asset.filePath}::${asset.fileSizeBytes}::${asset.mediaRev ?? 0}`;
}

export function getCachedThumbnailSprite(asset: MediaAsset): LoadedThumbnailSprite | null {
  const key = getAssetThumbKey(asset);
  const hit = spriteCache.get(key);
  if (!hit) return null;
  spriteCache.delete(key);
  spriteCache.set(key, hit);
  return hit;
}

function setCachedSprite(key: string, entry: LoadedThumbnailSprite): void {
  spriteCache.delete(key);
  spriteCache.set(key, entry);
  while (spriteCache.size > MAX_CACHED_SPRITES) {
    const oldestKey = spriteCache.keys().next().value;
    if (oldestKey === undefined) break;
    spriteCache.delete(oldestKey);
  }
}

function resolveSiblingPath(metaPath: string, fileName: string): string {
  const lastSep = Math.max(metaPath.lastIndexOf('/'), metaPath.lastIndexOf('\\'));
  if (lastSep < 0) return fileName;
  const sep = metaPath[lastSep]!;
  return `${metaPath.slice(0, lastSep)}${sep}${fileName}`;
}

function loadImageElement(url: string): Promise<HTMLImageElement | null> {
  if (typeof Image === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve(img.naturalWidth > 0 ? img : null);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

async function tryLoadFromMetaPath(metaPath: string): Promise<LoadedThumbnailSprite | null> {
  try {
    const resp = await fetch(pathToMediaUrl(metaPath));
    if (!resp.ok) return null;
    const meta = (await resp.json()) as ThumbnailSpriteMeta;
    if (!meta || meta.version !== 1 || !meta.spriteFileName || !meta.posterFileName) {
      return null;
    }
    const spriteUrl = pathToMediaUrl(resolveSiblingPath(metaPath, meta.spriteFileName));
    const posterUrl = pathToMediaUrl(resolveSiblingPath(metaPath, meta.posterFileName));
    const spriteImg = await loadImageElement(spriteUrl);
    if (!spriteImg) return null;
    return { meta, spriteImg, spriteUrl, posterUrl };
  } catch {
    return null;
  }
}

export function loadThumbnailSprite(
  asset: MediaAsset,
  projectFilePath: string | null
): Promise<LoadedThumbnailSprite | null> {
  if (
    isCacheGenerationSuspended() ||
    asset.kind === 'audio' ||
    asset.isOffline ||
    !asset.filePath ||
    asset.filePath.startsWith('mock://')
  ) {
    return Promise.resolve(null);
  }

  const key = getAssetThumbKey(asset);
  const cached = getCachedThumbnailSprite(asset);
  if (cached) return Promise.resolve(cached);

  const failedAt = failedKeys.get(key);
  if (failedAt !== undefined && Date.now() - failedAt < FAILURE_COOLDOWN_MS) {
    return Promise.resolve(null);
  }

  const pending = inFlightLoads.get(key);
  if (pending) return pending;

  const bridge = typeof window !== 'undefined' ? window.yedpBridge : undefined;
  if (!bridge) return Promise.resolve(null);
  const startEpoch = cacheEpoch;

  const promise = runThumbLimited(async (): Promise<LoadedThumbnailSprite | null> => {
    if (isCacheGenerationSuspended() || startEpoch !== cacheEpoch) return null;
    try {
      if (asset.thumbnailPath) {
        const fromDisk = await tryLoadFromMetaPath(asset.thumbnailPath);
        if (fromDisk) {
          if (startEpoch === cacheEpoch) setCachedSprite(key, fromDisk);
          return fromDisk;
        }
      }
      if (isCacheGenerationSuspended() || startEpoch !== cacheEpoch) return null;

      const cacheRoot = await bridge.media.getDefaultCacheRoot(projectFilePath);
      const res = await bridge.media.extractThumbnails({
        jobId: `thumb-${asset.id}-${Date.now()}`,
        assetId: asset.id,
        filePath: asset.filePath,
        cacheRoot,
        durationTicks: asset.durationTicks,
        kind: asset.kind,
      });

      const spriteUrl = pathToMediaUrl(res.spritePath);
      const posterUrl = pathToMediaUrl(res.posterPath);
      const spriteImg = await loadImageElement(spriteUrl);
      if (!spriteImg) {
        failedKeys.set(key, Date.now());
        return null;
      }

      const loaded: LoadedThumbnailSprite = {
        meta: res.meta,
        spriteImg,
        spriteUrl,
        posterUrl,
      };
      if (startEpoch === cacheEpoch && !isCacheGenerationSuspended()) {
        const updatedAsset: MediaAsset = { ...asset, thumbnailPath: res.thumbnailPath };
        setCachedSprite(getAssetThumbKey(updatedAsset), loaded);
        setCachedSprite(key, loaded);
        const liveAsset = useEditorStore
          .getState()
          .project.assets.find((a) => a.id === asset.id);
        if (liveAsset && !liveAsset.isOffline && liveAsset.thumbnailPath !== res.thumbnailPath) {
          useEditorStore.getState().dispatchSilentMetadata({
            type: 'relinkAsset',
            assetId: asset.id,
            filePath: liveAsset.filePath,
            isOffline: false,
            thumbnailPath: res.thumbnailPath,
          });
        }
      }
      return loaded;
    } catch {
      if (!isCacheGenerationSuspended()) {
        failedKeys.set(key, Date.now());
      }
      return null;
    } finally {
      inFlightLoads.delete(key);
    }
  });

  inFlightLoads.set(key, promise);
  return promise;
}
