import {
  ClipTransition,
  MediaAsset,
  Ticks,
  TimelineClip,
  TimelineTrack,
  TransitionKind,
  computeClipSourceTicks,
  ticksToSeconds,
} from '../../contracts';
import {
  DecoderSlot,
  createDecoderSlot,
  pathToMediaUrl,
  resolveAssetMediaUrl,
  seekSlotCoalesced,
} from './decoderSlotHelpers';

export const MAX_DECODER_POOL_SIZE = 6;

const OVERLAP_TRANSITION_KINDS = new Set<TransitionKind>([
  'cross-dissolve',
  'wipe-left',
  'wipe-right',
  'slide-left',
  'zoom-dissolve',
  'morph-cut',
]);

export function acquireDecoderSlot(
  slots: DecoderSlot[],
  clipKey: string,
  trackId: string,
  url: string,
  nowMs: number,
  protectedKeys: ReadonlySet<string>,
  maxPoolSize = MAX_DECODER_POOL_SIZE
): DecoderSlot {
  const existing = slots.find((s) => s.clipKey === clipKey && s.srcUrl === url);
  if (existing) {
    existing.lastUsedMs = nowMs;
    return existing;
  }

  const sameTrackSrc = slots.find(
    (s) => s.srcUrl === url && s.trackId === trackId && !protectedKeys.has(s.clipKey)
  );
  if (sameTrackSrc) {
    sameTrackSrc.clipKey = clipKey;
    sameTrackSrc.lastUsedMs = nowMs;
    return sameTrackSrc;
  }

  const sameSrc = slots.find((s) => s.srcUrl === url && !protectedKeys.has(s.clipKey));
  if (sameSrc) {
    sameSrc.clipKey = clipKey;
    sameSrc.trackId = trackId;
    sameSrc.lastUsedMs = nowMs;
    return sameSrc;
  }

  let slot: DecoderSlot;
  if (slots.length < maxPoolSize) {
    slot = createDecoderSlot(slots.length);
    slots.push(slot);
  } else {
    const candidates = slots.filter((s) => !protectedKeys.has(s.clipKey));
    const pool = candidates.length > 0 ? candidates : slots;
    slot = pool.reduce((oldest, cur) => (cur.lastUsedMs < oldest.lastUsedMs ? cur : oldest));
  }

  if (slot.srcUrl !== url) {
    slot.isSeeking = false;
    slot.waitingMetadata = false;
    slot.pendingSeekSec = null;
    slot.lastTargetSec = null;
    slot.lastSeekDoneMs = 0;
    slot.hasCachedFrame = false;
    slot.srcUrl = url;
    slot.video.muted = true;
    slot.video.src = `${url}?vslot=${slot.id}`;
    slot.video.load();
  } else if (slot.clipKey !== clipKey) {
    slot.hasCachedFrame = false;
  }
  slot.clipKey = clipKey;
  slot.trackId = trackId;
  slot.lastUsedMs = nowMs;
  return slot;
}

export function prewarmNextClipSlots(opts: {
  readonly slots: DecoderSlot[];
  readonly trackId: string;
  readonly nextClip: TimelineClip;
  readonly nextAsset: MediaAsset | undefined;
  readonly proxyEnabled: boolean;
  readonly nowMs: number;
  readonly protectedKeys: ReadonlySet<string>;
  readonly maxPoolSize: number;
}): void {
  const { slots, trackId, nextClip, nextAsset, proxyEnabled, nowMs, protectedKeys, maxPoolSize } = opts;
  const nextUrl = nextAsset ? resolveAssetMediaUrl(nextAsset, proxyEnabled) : null;
  if (!nextAsset || nextAsset.kind !== 'video' || !nextUrl) return;

  const standby = acquireDecoderSlot(
    slots,
    `prog:${nextClip.id}`,
    trackId,
    nextUrl,
    nowMs,
    protectedKeys,
    maxPoolSize
  );
  standby.video.muted = true;
  if (!standby.video.paused) standby.video.pause();
  const startSrcTicks = computeClipSourceTicks(nextClip, nextClip.timelineStartTicks);
  const targetSec = ticksToSeconds(startSrcTicks);
  if (!standby.isSeeking && standby.pendingSeekSec === null && Math.abs(standby.video.currentTime - targetSec) > 0.04) {
    seekSlotCoalesced(standby, targetSec);
  }
  if (nextClip.params.mask.aiMattePath && nextClip.params.mask.aiMatteEnabled) {
    const matteStandby = acquireDecoderSlot(
      slots,
      `matte:${nextClip.id}`,
      `${trackId}:matte`,
      pathToMediaUrl(nextClip.params.mask.aiMattePath),
      nowMs,
      protectedKeys,
      maxPoolSize
    );
    matteStandby.video.muted = true;
    if (!matteStandby.video.paused) matteStandby.video.pause();
    const baseIn = nextClip.params.mask.aiMatteSourceInTicks ?? nextClip.sourceInTicks;
    const matteTargetSec = ticksToSeconds(Math.max(0, startSrcTicks - baseIn));
    if (
      !matteStandby.isSeeking &&
      matteStandby.pendingSeekSec === null &&
      Math.abs(matteStandby.video.currentTime - matteTargetSec) > 0.04
    ) {
      seekSlotCoalesced(matteStandby, matteTargetSec);
    }
  }
}

export function findIncomingOverlapFromClip(
  track: TimelineTrack,
  activeClip: TimelineClip,
  playheadTicks: Ticks
): TimelineClip | null {
  const localTicks = playheadTicks - activeClip.timelineStartTicks;
  if (localTicks < 0) return null;
  const tr: ClipTransition | undefined = track.transitions.find(
    (t) =>
      t.toClipId === activeClip.id &&
      t.fromClipId !== null &&
      OVERLAP_TRANSITION_KINDS.has(t.kind) &&
      localTicks < Math.max(1, t.durationTicks)
  );
  if (!tr?.fromClipId) return null;
  return track.clips.find((c) => c.id === tr.fromClipId) ?? null;
}

export function computeOutgoingHandleSourceTicks(
  clip: TimelineClip,
  playheadTicks: Ticks,
  asset: MediaAsset
): Ticks {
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

export function makeSyntheticTitleMediaAsset(
  clip: TimelineClip,
  seqWidth: number,
  seqHeight: number
): MediaAsset {
  return {
    id: clip.assetId,
    name: clip.name,
    filePath: '',
    folderId: null,
    kind: 'image',
    durationTicks: clip.durationTicks,
    width: seqWidth,
    height: seqHeight,
    fps: null,
    hasVideo: true,
    hasAudio: false,
    audioChannels: 0,
    sampleRateHz: 0,
    codec: 'rgba',
    isVfr: false,
    isOffline: false,
    proxyPath: null,
    waveformPath: null,
    cleanedAudioPath: null,
    fileSizeBytes: 0,
  };
}
