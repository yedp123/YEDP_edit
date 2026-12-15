import { MediaAsset, TICKS_PER_SECOND, Ticks, TimelineClip, TimelineTrack } from '../../contracts';

export const PREWARM_LOOKAHEAD_TICKS = Math.round(1.5 * TICKS_PER_SECOND);
export const POST_SEEK_GRACE_MS = 450;
export const PLAYBACK_DRIFT_THRESHOLD_SEC = 0.28;

export interface ActiveVideoLayer {
  readonly trackId: string;
  readonly clip: TimelineClip;
  readonly asset: MediaAsset;
  readonly element: HTMLVideoElement | HTMLImageElement | HTMLCanvasElement | null;
  readonly ready: boolean;
  readonly maskElement?: HTMLVideoElement | HTMLCanvasElement | null;
  readonly isOutgoingHandle?: boolean;
  readonly isMorphBridge?: boolean;
}

export interface DecoderSlot {
  readonly id: number;
  readonly video: HTMLVideoElement;
  frameCache: HTMLCanvasElement | null;
  hasCachedFrame: boolean;
  srcUrl: string;
  clipKey: string;
  trackId: string;
  isSeeking: boolean;
  waitingMetadata?: boolean;
  pendingSeekSec: number | null;
  lastTargetSec: number | null;
  lastSeekDoneMs: number;
  lastUsedMs: number;
}

export function isTrackAudible(track: TimelineTrack, anySolo: boolean): boolean {
  if (track.muted) return false;
  if (anySolo && !track.solo) return false;
  return true;
}

export function dbToLinearGain(db: number): number {
  if (db <= -60) return 0;
  return Math.max(0, Math.min(1, Math.pow(10, db / 20)));
}

export function pathToMediaUrl(filePath: string): string {
  const normalized = filePath.replace(/\\/g, '/');
  return `media://local/${encodeURIComponent(normalized)}`;
}

export function resolveAssetMediaUrl(asset: MediaAsset, proxyEnabled: boolean): string | null {
  if (asset.isOffline) return null;
  const chosen = proxyEnabled && asset.proxyPath ? asset.proxyPath : asset.filePath;
  if (!chosen || chosen.startsWith('mock://')) return null;
  const base = pathToMediaUrl(chosen);
  return `${base}?rev=${asset.fileSizeBytes}_${asset.mediaRev ?? 0}`;
}

export function areClipsContiguousSplit(
  first: TimelineClip,
  second: TimelineClip,
  toleranceTicks: Ticks
): boolean {
  if (first.assetId !== second.assetId) return false;
  if (
    first.params.speed !== second.params.speed ||
    first.params.reversed !== second.params.reversed ||
    Boolean(first.params.freezeFrame) !== Boolean(second.params.freezeFrame)
  ) {
    return false;
  }
  const timelineGap = Math.abs(
    second.timelineStartTicks - (first.timelineStartTicks + first.durationTicks)
  );
  const speed = first.params.speed > 0 ? first.params.speed : 1;
  const sourceGap = Math.abs(
    second.sourceInTicks - (first.sourceInTicks + Math.round(first.durationTicks * speed))
  );
  return timelineGap <= toleranceTicks && sourceGap <= toleranceTicks;
}

export function findActiveAndNextClip(
  track: TimelineTrack,
  playheadTicks: Ticks
): { active: TimelineClip | null; next: TimelineClip | null } {
  let active: TimelineClip | null = null;
  let next: TimelineClip | null = null;

  for (const clip of track.clips) {
    const end = clip.timelineStartTicks + clip.durationTicks;
    if (playheadTicks >= clip.timelineStartTicks && playheadTicks < end) {
      active = clip;
    } else if (clip.timelineStartTicks > playheadTicks) {
      if (!next || clip.timelineStartTicks < next.timelineStartTicks) {
        next = clip;
      }
    }
  }
  return { active, next };
}

export function snapshotSlotFrame(slot: DecoderSlot): void {
  const v = slot.video;
  if (v.readyState < 2 || v.videoWidth <= 0 || v.videoHeight <= 0) return;
  if (!slot.frameCache) {
    if (typeof document === 'undefined') return;
    slot.frameCache = document.createElement('canvas');
  }
  if (slot.frameCache.width !== v.videoWidth || slot.frameCache.height !== v.videoHeight) {
    slot.frameCache.width = v.videoWidth;
    slot.frameCache.height = v.videoHeight;
  }
  const ctx = slot.frameCache.getContext('2d');
  if (ctx) {
    ctx.drawImage(v, 0, 0, v.videoWidth, v.videoHeight);
    slot.hasCachedFrame = true;
  }
}

export function seekSlotCoalesced(
  slot: DecoderSlot,
  targetSec: number,
  skipSnapshot = false
): void {
  const maxDur =
    Number.isFinite(slot.video.duration) && slot.video.duration > 0.05
      ? slot.video.duration - 0.025
      : targetSec;
  const safeSec = Math.max(0, Math.min(maxDur, targetSec));
  if (slot.isSeeking) {
    slot.pendingSeekSec = safeSec;
    return;
  }
  if (slot.video.readyState < 1) {
    slot.pendingSeekSec = safeSec;
    if (slot.waitingMetadata) return;
    slot.waitingMetadata = true;
    const onMeta = (): void => {
      slot.waitingMetadata = false;
      slot.video.removeEventListener('loadedmetadata', onMeta);
      if (slot.pendingSeekSec !== null) {
        const queued = slot.pendingSeekSec;
        slot.pendingSeekSec = null;
        seekSlotCoalesced(slot, queued);
      }
    };
    slot.video.addEventListener('loadedmetadata', onMeta);
    return;
  }
  if (!skipSnapshot) {
    snapshotSlotFrame(slot);
  }
  slot.isSeeking = true;
  slot.video.currentTime = safeSec;
}

export function createDecoderSlot(id: number): DecoderSlot {
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.crossOrigin = 'anonymous';

  const slot: DecoderSlot = {
    id,
    video,
    frameCache: null,
    hasCachedFrame: false,
    srcUrl: '',
    clipKey: '',
    trackId: '',
    isSeeking: false,
    waitingMetadata: false,
    pendingSeekSec: null,
    lastTargetSec: null,
    lastSeekDoneMs: 0,
    lastUsedMs: 0,
  };

  video.addEventListener('seeked', () => {
    slot.isSeeking = false;
    slot.lastSeekDoneMs = performance.now();
    snapshotSlotFrame(slot);
    if (slot.pendingSeekSec !== null) {
      const target = slot.pendingSeekSec;
      slot.pendingSeekSec = null;
      seekSlotCoalesced(slot, target, true);
    }
  });

  video.addEventListener('error', () => {
    slot.isSeeking = false;
    slot.waitingMetadata = false;
    slot.pendingSeekSec = null;
  });

  return slot;
}

export function syncVideoSlotPlayback(
  slot: DecoderSlot,
  targetSec: number,
  isPlaying: boolean,
  playbackRate: number,
  audioGain: number | null,
  nowMs: number
): void {
  const maxDur =
    Number.isFinite(slot.video.duration) && slot.video.duration > 0.05
      ? slot.video.duration - 0.025
      : targetSec;
  const clampedTarget = Math.max(0, Math.min(maxDur, targetSec));

  if (isPlaying && playbackRate > 0) {
    slot.lastTargetSec = null;
    const atMediaEof =
      Number.isFinite(slot.video.duration) &&
      slot.video.duration > 0.05 &&
      targetSec >= slot.video.duration - 0.025;
    if (atMediaEof) {
      slot.video.muted = true;
      if (!slot.video.paused) slot.video.pause();
      return;
    }

    const shouldUnmute = audioGain !== null && audioGain > 0;
    slot.video.muted = !shouldUnmute;
    if (shouldUnmute) slot.video.volume = Math.max(0, Math.min(1, audioGain));

    if (Math.abs(slot.video.playbackRate - playbackRate) > 0.01) {
      slot.video.playbackRate = Math.min(4, Math.max(0.25, playbackRate));
    }

    const inGrace = nowMs - slot.lastSeekDoneMs < POST_SEEK_GRACE_MS;
    if (
      !slot.isSeeking &&
      slot.pendingSeekSec === null &&
      !inGrace &&
      Math.abs(slot.video.currentTime - clampedTarget) > PLAYBACK_DRIFT_THRESHOLD_SEC
    ) {
      seekSlotCoalesced(slot, clampedTarget);
    }

    if (
      slot.video.readyState >= 2 &&
      !slot.isSeeking &&
      slot.pendingSeekSec === null &&
      slot.video.paused
    ) {
      slot.lastSeekDoneMs = nowMs;
      void slot.video.play().catch(() => {});
    }
  } else {
    slot.video.muted = true;
    if (!slot.video.paused) slot.video.pause();
    if (slot.lastTargetSec !== null && Math.abs(slot.lastTargetSec - clampedTarget) < 0.001) {
      return;
    }
    slot.lastTargetSec = clampedTarget;
    if (Math.abs(slot.video.currentTime - clampedTarget) > 0.02) {
      seekSlotCoalesced(slot, clampedTarget);
    }
  }
}
