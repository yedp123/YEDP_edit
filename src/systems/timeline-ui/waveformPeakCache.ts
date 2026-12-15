import { MediaAsset, Ticks } from '../../contracts';
import { createRendererJobLimiter, isCacheGenerationSuspended } from '../../shared';

const FAILURE_COOLDOWN_MS = 15_000;
const peaksCache = new Map<string, Float32Array>();
const inFlightLoads = new Map<string, Promise<Float32Array | null>>();
const failedKeys = new Map<string, number>();
let wfEpoch = 0;
const runWaveformLimited = createRendererJobLimiter(2, 20);

export interface WaveformSliceRange {
  readonly startIdx: number;
  readonly endIdx: number;
}

export function clearWaveformPeakCache(): void {
  wfEpoch += 1;
  peaksCache.clear();
  inFlightLoads.clear();
  failedKeys.clear();
}

export function computeWaveformSliceRange(
  peakCount: number,
  assetDurationTicks: Ticks,
  sourceInTicks: Ticks,
  clipDurationTicks: Ticks
): WaveformSliceRange {
  if (peakCount <= 0 || assetDurationTicks <= 0 || clipDurationTicks <= 0) {
    return { startIdx: 0, endIdx: 0 };
  }
  const startNorm = Math.max(0, Math.min(1, sourceInTicks / assetDurationTicks));
  const endNorm = Math.max(
    startNorm,
    Math.min(1, (sourceInTicks + clipDurationTicks) / assetDurationTicks)
  );
  return {
    startIdx: startNorm * peakCount,
    endIdx: endNorm * peakCount,
  };
}

export function samplePeakColumn(
  peaks: ArrayLike<number>,
  colStartIdx: number,
  colEndIdx: number
): number {
  const len = peaks.length;
  if (len === 0) return 0;
  const from = Math.max(0, Math.min(len - 1, Math.floor(colStartIdx)));
  const to = Math.max(from, Math.min(len - 1, Math.floor(colEndIdx)));
  let maxVal = 0;
  for (let i = from; i <= to; i++) {
    const v = peaks[i] ?? 0;
    if (v > maxVal) maxVal = v;
  }
  return Math.max(0, Math.min(1, maxVal));
}

function getCacheKey(asset: MediaAsset): string {
  return `${wfEpoch}::${asset.id}::${asset.fileSizeBytes}::${asset.mediaRev ?? 0}::${asset.waveformPath ?? asset.filePath}`;
}

export function getCachedWaveformPeaks(asset: MediaAsset): Float32Array | null {
  return peaksCache.get(getCacheKey(asset)) ?? null;
}

export function loadWaveformPeaks(
  asset: MediaAsset,
  projectFilePath: string | null
): Promise<Float32Array | null> {
  if (
    isCacheGenerationSuspended() ||
    !asset.hasAudio ||
    asset.isOffline ||
    asset.filePath.startsWith('mock://')
  ) {
    return Promise.resolve(null);
  }

  const key = getCacheKey(asset);
  const existing = peaksCache.get(key);
  if (existing) return Promise.resolve(existing);

  const failedAt = failedKeys.get(key);
  if (failedAt !== undefined && Date.now() - failedAt < FAILURE_COOLDOWN_MS) {
    return Promise.resolve(null);
  }

  const pending = inFlightLoads.get(key);
  if (pending) return pending;

  const bridge = typeof window !== 'undefined' ? window.yedpBridge : undefined;
  if (!bridge) return Promise.resolve(null);
  const startEpoch = wfEpoch;

  const promise = runWaveformLimited(async (): Promise<Float32Array | null> => {
    if (isCacheGenerationSuspended() || startEpoch !== wfEpoch) return null;
    try {
      if (asset.waveformPath) {
        const resp = await fetch(bridge.media.toMediaUrl(asset.waveformPath));
        if (resp.ok) {
          const data = (await resp.json()) as { peaks?: unknown };
          if (Array.isArray(data.peaks)) {
            const arr = new Float32Array(data.peaks.length);
            for (let i = 0; i < data.peaks.length; i++) {
              arr[i] = Number(data.peaks[i]) || 0;
            }
            if (startEpoch === wfEpoch) peaksCache.set(key, arr);
            return arr;
          }
        }
      }
      if (isCacheGenerationSuspended() || startEpoch !== wfEpoch) return null;

      const cacheRoot = await bridge.media.getDefaultCacheRoot(projectFilePath);
      const res = await bridge.media.extractWaveform({
        jobId: `wf-lazy-${asset.id}-${Date.now()}`,
        assetId: asset.id,
        filePath: asset.filePath,
        cacheRoot,
      });
      const arr = new Float32Array(res.peaks.length);
      for (let i = 0; i < res.peaks.length; i++) {
        arr[i] = res.peaks[i] ?? 0;
      }
      if (startEpoch === wfEpoch && !isCacheGenerationSuspended()) {
        peaksCache.set(key, arr);
      }
      return arr;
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
