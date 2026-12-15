import { MediaAsset } from '../../contracts';
import { isCacheGenerationSuspended } from '../../shared';
import { getLiveAudioContext, reverseAudioBuffer } from '../audio-engine';
import { pathToMediaUrl } from './decoderSlotHelpers';
import {
  MAX_RAM_AUDIO_ASSET_TICKS,
  MAX_RAM_AUDIO_CACHE_BYTES,
  estimateAudioBufferBytes,
} from './webAudioRamHelpers';

const MAX_CONCURRENT_RAM_DECODES = 2;
const DECODE_FAILURE_COOLDOWN_MS = 15_000;

export function buildAudioBufferCacheKey(
  filePath: string,
  asset: Pick<MediaAsset, 'fileSizeBytes' | 'mediaRev'>
): string {
  return `${filePath}::${asset.fileSizeBytes}::${asset.mediaRev ?? 0}`;
}

export class WebAudioBufferCache {
  private readonly buffers = new Map<string, AudioBuffer>();
  private readonly bufferLastUsed = new Map<string, number>();
  private readonly reversedBuffers = new Map<string, AudioBuffer>();
  private readonly loadingPaths = new Set<string>();
  private readonly failedPaths = new Map<string, number>();

  has(cacheKey: string): boolean {
    return this.buffers.has(cacheKey);
  }

  get(cacheKey: string): AudioBuffer | undefined {
    return this.buffers.get(cacheKey);
  }

  touch(cacheKey: string, nowMs: number): void {
    this.bufferLastUsed.set(cacheKey, nowMs);
  }

  clear(): void {
    this.buffers.clear();
    this.bufferLastUsed.clear();
    this.reversedBuffers.clear();
    this.loadingPaths.clear();
    this.failedPaths.clear();
  }

  private evictExcessBuffers(protectedPaths: ReadonlySet<string>): void {
    let totalBytes = 0;
    for (const buf of this.buffers.values()) totalBytes += estimateAudioBufferBytes(buf);
    if (totalBytes <= MAX_RAM_AUDIO_CACHE_BYTES) return;

    const candidates = Array.from(this.buffers.keys())
      .filter((k) => !protectedPaths.has(k))
      .sort((a, b) => (this.bufferLastUsed.get(a) ?? 0) - (this.bufferLastUsed.get(b) ?? 0));

    for (const key of candidates) {
      if (totalBytes <= MAX_RAM_AUDIO_CACHE_BYTES) break;
      const buf = this.buffers.get(key);
      if (buf) totalBytes -= estimateAudioBufferBytes(buf);
      this.buffers.delete(key);
      this.bufferLastUsed.delete(key);
      this.reversedBuffers.delete(key);
    }
  }

  getReversedBuffer(ctx: AudioContext, actualPath: string, orig: AudioBuffer): AudioBuffer {
    const existing = this.reversedBuffers.get(actualPath);
    if (existing && existing.length === orig.length) return existing;
    const rev = reverseAudioBuffer(ctx, orig);
    this.reversedBuffers.set(actualPath, rev);
    return rev;
  }

  ensurePathDecoded(
    asset: MediaAsset,
    effectivePath: string,
    projectFilePath: string | null
  ): void {
    if (isCacheGenerationSuspended()) return;
    if (!asset.hasAudio || asset.isOffline || asset.filePath.startsWith('mock://')) return;
    if (asset.durationTicks > MAX_RAM_AUDIO_ASSET_TICKS) return;
    const cacheKey = buildAudioBufferCacheKey(effectivePath, asset);
    if (this.buffers.has(cacheKey) || this.loadingPaths.has(cacheKey)) return;
    if (this.loadingPaths.size >= MAX_CONCURRENT_RAM_DECODES) return;
    const failedAt = this.failedPaths.get(cacheKey);
    if (failedAt !== undefined && Date.now() - failedAt < DECODE_FAILURE_COOLDOWN_MS) return;

    const bridge = window.yedpBridge;
    const audioCtx = getLiveAudioContext();
    if (!bridge || !audioCtx) return;

    this.loadingPaths.add(cacheKey);
    void (async () => {
      try {
        let mediaUrl: string;
        if (effectivePath === asset.filePath) {
          const cacheRoot = await bridge.media.getDefaultCacheRoot(projectFilePath);
          if (isCacheGenerationSuspended()) return;
          const wavRes = await bridge.media.extractAudioWav({
            jobId: `wav-${asset.id}-${Date.now()}`,
            assetId: asset.id,
            filePath: asset.filePath,
            cacheRoot,
          });
          mediaUrl = wavRes.mediaUrl;
        } else {
          mediaUrl = pathToMediaUrl(effectivePath);
        }
        if (isCacheGenerationSuspended()) return;
        const resp = await fetch(mediaUrl);
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        const arrayBuf = await resp.arrayBuffer();
        const decoded = await audioCtx.decodeAudioData(arrayBuf);
        if (!isCacheGenerationSuspended()) {
          this.failedPaths.delete(cacheKey);
          this.buffers.set(cacheKey, decoded);
          this.bufferLastUsed.set(cacheKey, performance.now());
          this.evictExcessBuffers(new Set([cacheKey]));
        }
      } catch {
        if (!isCacheGenerationSuspended()) {
          this.failedPaths.set(cacheKey, Date.now());
        }
      } finally {
        this.loadingPaths.delete(cacheKey);
      }
    })();
  }
}
