import {
  MediaAsset,
  ProjectState,
  Ticks,
  TimelineClip,
  TimelineTrack,
  computeClipInstantaneousSpeed,
  computeClipSourceTicks,
  ticksPerFrame,
  ticksToSeconds,
} from '../../contracts';
import { evaluateClipParamsAtTicks, findAssetById } from '../core';
import {
  MAX_DECODER_POOL_SIZE,
  acquireDecoderSlot,
  computeOutgoingHandleSourceTicks,
  findIncomingOverlapFromClip,
  makeSyntheticTitleMediaAsset,
  prewarmNextClipSlots,
} from './decoderHandleHelpers';
import {
  ActiveVideoLayer,
  DecoderSlot,
  PREWARM_LOOKAHEAD_TICKS,
  areClipsContiguousSplit,
  dbToLinearGain,
  findActiveAndNextClip,
  isTrackAudible,
  pathToMediaUrl,
  resolveAssetMediaUrl,
  syncVideoSlotPlayback,
} from './decoderSlotHelpers';
import { resolveMorphBridgeLayer } from './morphBridgeResolver';

export { MAX_DECODER_POOL_SIZE };
export const MAX_SCALED_DECODER_POOL_SIZE = 10;

export class DecoderPool {
  private readonly slots: DecoderSlot[] = [];
  private readonly imageCache = new Map<string, HTMLImageElement>();

  private getImageElement(url: string): HTMLImageElement {
    let img = this.imageCache.get(url);
    if (!img) {
      img = new Image();
      img.src = url;
      this.imageCache.set(url, img);
    }
    return img;
  }

  private resolveClipLayer(opts: {
    readonly project: ProjectState;
    readonly track: TimelineTrack;
    readonly clip: TimelineClip;
    readonly playheadTicks: Ticks;
    readonly isPlaying: boolean;
    readonly proxyEnabled: boolean;
    readonly playbackRate: number;
    readonly anySolo: boolean;
    readonly ramAudioAssetIds?: ReadonlySet<string>;
    readonly nowMs: number;
    readonly protectedKeys: Set<string>;
    readonly maxPoolSize: number;
    readonly isOutgoingHandle: boolean;
  }): ActiveVideoLayer | null {
    const {
      project, track, clip, playheadTicks, isPlaying, proxyEnabled,
      playbackRate, anySolo, ramAudioAssetIds, nowMs, protectedKeys, maxPoolSize, isOutgoingHandle,
    } = opts;
    if (clip.title || clip.isAdjustment) {
      return {
        trackId: track.id,
        clip,
        asset: makeSyntheticTitleMediaAsset(clip, project.sequence.width, project.sequence.height),
        element: null,
        ready: true,
        isOutgoingHandle,
      };
    }
    const asset = findAssetById(project, clip.assetId);
    if (!asset) return null;
    const url = resolveAssetMediaUrl(asset, proxyEnabled);
    if (!url) {
      return { trackId: track.id, clip, asset, element: null, ready: false, isOutgoingHandle };
    }
    if (asset.kind === 'image') {
      const img = this.getImageElement(url);
      return {
        trackId: track.id,
        clip,
        asset,
        element: img,
        ready: img.complete && img.naturalWidth > 0,
        isOutgoingHandle,
      };
    }

    const slot = acquireDecoderSlot(
      this.slots,
      `prog:${clip.id}`,
      track.id,
      url,
      nowMs,
      protectedKeys,
      maxPoolSize
    );
    const sourceTicks = isOutgoingHandle
      ? computeOutgoingHandleSourceTicks(clip, playheadTicks, asset)
      : computeClipSourceTicks(clip, playheadTicks);
    const clipSpeed = computeClipInstantaneousSpeed(clip, playheadTicks);
    const isHoldOrReverse = Boolean(clip.params.freezeFrame) || Boolean(clip.params.reversed);
    const evalAudio = evaluateClipParamsAtTicks(clip, playheadTicks).audio;
    const audible =
      !isOutgoingHandle &&
      !isHoldOrReverse &&
      asset.hasAudio &&
      !ramAudioAssetIds?.has(asset.id) &&
      !evalAudio.muted &&
      isTrackAudible(track, anySolo);
    const gain = audible ? dbToLinearGain(evalAudio.volumeDb) : null;
    const effectiveRate = isHoldOrReverse
      ? 1
      : Math.min(4, Math.max(0.25, playbackRate * clipSpeed));
    syncVideoSlotPlayback(
      slot,
      ticksToSeconds(sourceTicks),
      isPlaying && !isHoldOrReverse,
      effectiveRate,
      gain,
      nowMs
    );
    const liveReady = slot.video.readyState >= 2 && !slot.isSeeking;
    const heldCanvas = slot.hasCachedFrame ? slot.frameCache : null;
    let maskElement: HTMLVideoElement | HTMLCanvasElement | null = null;
    if (clip.params.mask.aiMattePath && clip.params.mask.aiMatteEnabled) {
      const matteSlot = acquireDecoderSlot(
        this.slots,
        `matte:${clip.id}`,
        `${track.id}:matte`,
        pathToMediaUrl(clip.params.mask.aiMattePath),
        nowMs,
        protectedKeys,
        maxPoolSize
      );
      const baseIn = clip.params.mask.aiMatteSourceInTicks ?? clip.sourceInTicks;
      const matteSec = ticksToSeconds(Math.max(0, sourceTicks - baseIn));
      syncVideoSlotPlayback(
        matteSlot,
        matteSec,
        isPlaying && !isHoldOrReverse,
        effectiveRate,
        null,
        nowMs
      );
      const matteReady = matteSlot.video.readyState >= 2 && !matteSlot.isSeeking;
      const heldMatte = matteSlot.hasCachedFrame ? matteSlot.frameCache : null;
      maskElement = matteReady ? matteSlot.video : (heldMatte ?? null);
    }
    return {
      trackId: track.id,
      clip,
      asset,
      element: liveReady ? slot.video : (heldCanvas ?? slot.video),
      ready: liveReady || heldCanvas !== null,
      maskElement,
      isOutgoingHandle,
    };
  }

  syncProgramFrame(
    project: ProjectState,
    playheadTicks: Ticks,
    isPlaying: boolean,
    proxyEnabled: boolean,
    playbackRate = 1,
    ramAudioAssetIds?: ReadonlySet<string>
  ): readonly ActiveVideoLayer[] {
    const nowMs = performance.now();
    const tpf = ticksPerFrame(project.sequence.fps);
    const anySolo = project.tracks.some((t) => t.solo);
    const visibleTracks = project.tracks.filter((t) => t.kind === 'video' && t.visible).reverse();
    const trackMatches = visibleTracks.map((track) => {
      const { active, next } = findActiveAndNextClip(track, playheadTicks);
      const overlapFrom = active ? findIncomingOverlapFromClip(track, active, playheadTicks) : null;
      return { track, active, next, overlapFrom };
    });
    const activeMatteCount = trackMatches.filter(
      (m) =>
        Boolean(m.active?.params.mask.aiMattePath && m.active?.params.mask.aiMatteEnabled) ||
        Boolean(m.next?.params.mask.aiMattePath && m.next?.params.mask.aiMatteEnabled)
    ).length;
    const basePoolSize =
      visibleTracks.length > 3
        ? Math.min(MAX_SCALED_DECODER_POOL_SIZE, visibleTracks.length * 2)
        : MAX_DECODER_POOL_SIZE;
    const maxPoolSize = Math.min(14, basePoolSize + activeMatteCount * 2 + 2);

    const protectedKeys = new Set<string>();
    for (const m of trackMatches) {
      for (const c of [m.overlapFrom, m.active]) {
        if (!c) continue;
        protectedKeys.add(`prog:${c.id}`);
        if (c.params.mask.aiMattePath && c.params.mask.aiMatteEnabled) {
          protectedKeys.add(`matte:${c.id}`);
        }
      }
      const isSplit = m.active && m.next ? areClipsContiguousSplit(m.active, m.next, tpf) : false;
      if (m.next && !isSplit && m.next.timelineStartTicks - playheadTicks <= PREWARM_LOOKAHEAD_TICKS) {
        protectedKeys.add(`prog:${m.next.id}`);
        if (m.next.params.mask.aiMattePath && m.next.params.mask.aiMatteEnabled) {
          protectedKeys.add(`matte:${m.next.id}`);
        }
      }
    }

    const layers: ActiveVideoLayer[] = [];
    for (const { track, active, next, overlapFrom } of trackMatches) {
      const morphLayer =
        overlapFrom && active
          ? resolveMorphBridgeLayer({
              slots: this.slots,
              project,
              track,
              fromClip: overlapFrom,
              activeClip: active,
              playheadTicks,
              isPlaying,
              playbackRate,
              nowMs,
              protectedKeys,
              maxPoolSize,
            })
          : null;
      if (morphLayer) {
        layers.push(morphLayer);
      } else {
        if (overlapFrom) {
          const outLayer = this.resolveClipLayer({
            project, track, clip: overlapFrom, playheadTicks, isPlaying, proxyEnabled,
            playbackRate, anySolo, ramAudioAssetIds, nowMs, protectedKeys, maxPoolSize, isOutgoingHandle: true,
          });
          if (outLayer) layers.push(outLayer);
        }
        if (active) {
          const mainLayer = this.resolveClipLayer({
            project, track, clip: active, playheadTicks, isPlaying, proxyEnabled,
            playbackRate, anySolo, ramAudioAssetIds, nowMs, protectedKeys, maxPoolSize, isOutgoingHandle: false,
          });
          if (mainLayer) layers.push(mainLayer);
        }
      }

      const isSplit = active && next ? areClipsContiguousSplit(active, next, tpf) : false;
      if (next && !isSplit && next.timelineStartTicks - playheadTicks <= PREWARM_LOOKAHEAD_TICKS) {
        prewarmNextClipSlots({
          slots: this.slots,
          trackId: track.id,
          nextClip: next,
          nextAsset: findAssetById(project, next.assetId) ?? undefined,
          proxyEnabled,
          nowMs,
          protectedKeys,
          maxPoolSize,
        });
      }
    }

    for (const slot of this.slots) {
      if (!protectedKeys.has(slot.clipKey)) {
        slot.video.muted = true;
        if (!slot.video.paused) slot.video.pause();
      }
    }
    return layers;
  }

  syncSourcePreview(
    asset: MediaAsset | null,
    sourceTicks: Ticks,
    isPlaying: boolean,
    proxyEnabled: boolean,
    playbackRate = 1
  ): { element: HTMLVideoElement | HTMLImageElement | HTMLCanvasElement | null; ready: boolean } {
    if (!asset) return { element: null, ready: false };
    const url = resolveAssetMediaUrl(asset, proxyEnabled);
    if (!url) return { element: null, ready: false };
    if (asset.kind === 'image') {
      const img = this.getImageElement(url);
      return { element: img, ready: img.complete && img.naturalWidth > 0 };
    }

    const nowMs = performance.now();
    const key = `src:${asset.id}`;
    const slot = acquireDecoderSlot(this.slots, key, 'source', url, nowMs, new Set([key]));
    for (const other of this.slots) {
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

  pauseAll(): void {
    for (const slot of this.slots) {
      slot.video.muted = true;
      if (!slot.video.paused) slot.video.pause();
    }
  }

  dispose(): void {
    for (const slot of this.slots) {
      slot.video.pause();
      slot.video.removeAttribute('src');
      slot.video.load();
    }
    this.slots.length = 0;
    this.imageCache.clear();
  }
}

export const decoderPool = new DecoderPool();
