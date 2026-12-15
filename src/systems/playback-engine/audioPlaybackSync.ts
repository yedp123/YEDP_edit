import {
  ProjectState,
  Ticks,
  computeClipSourceTicks,
  ticksPerFrame,
  ticksToSeconds,
} from '../../contracts';
import { evaluateClipParamsAtTicks, findAssetById } from '../core';
import { AudioSlot, createAudioSlot, seekAudio } from './audioSlotHelpers';
import {
  PLAYBACK_DRIFT_THRESHOLD_SEC,
  POST_SEEK_GRACE_MS,
  PREWARM_LOOKAHEAD_TICKS,
  areClipsContiguousSplit,
  dbToLinearGain,
  findActiveAndNextClip,
  isTrackAudible,
  resolveAssetMediaUrl,
} from './decoderSlotHelpers';

export { dbToLinearGain, isTrackAudible };

const MAX_AUDIO_SLOTS = 6;

export class AudioPlaybackSync {
  private readonly slots: AudioSlot[] = [];

  private acquireSlot(
    clipKey: string,
    trackId: string,
    url: string,
    nowMs: number,
    protectedKeys: Set<string>
  ): AudioSlot {
    const existing = this.slots.find((s) => s.clipKey === clipKey && s.srcUrl === url);
    if (existing) {
      existing.lastUsedMs = nowMs;
      return existing;
    }

    const sameTrackSrc = this.slots.find(
      (s) => s.srcUrl === url && s.trackId === trackId && !protectedKeys.has(s.clipKey)
    );
    if (sameTrackSrc) {
      sameTrackSrc.clipKey = clipKey;
      sameTrackSrc.lastUsedMs = nowMs;
      return sameTrackSrc;
    }

    let slot: AudioSlot;
    if (this.slots.length < MAX_AUDIO_SLOTS) {
      slot = createAudioSlot(this.slots.length);
      this.slots.push(slot);
    } else {
      const candidates = this.slots.filter((s) => !protectedKeys.has(s.clipKey));
      const pool = candidates.length > 0 ? candidates : this.slots;
      slot = pool.reduce((oldest, cur) => (cur.lastUsedMs < oldest.lastUsedMs ? cur : oldest));
    }

    if (slot.srcUrl !== url) {
      slot.isSeeking = false;
      slot.pendingSeekSec = null;
      slot.lastTargetSec = null;
      slot.lastSeekDoneMs = 0;
      slot.srcUrl = url;
      slot.audio.src = `${url}${url.includes('?') ? '&' : '?'}aslot=${slot.id}`;
      slot.audio.load();
    }
    slot.clipKey = clipKey;
    slot.trackId = trackId;
    slot.lastUsedMs = nowMs;
    return slot;
  }

  sync(
    project: ProjectState,
    playheadTicks: Ticks,
    isPlaying: boolean,
    proxyEnabled: boolean,
    playbackRate = 1,
    ramAudioAssetIds?: ReadonlySet<string>
  ): void {
    const nowMs = performance.now();
    const tpf = ticksPerFrame(project.sequence.fps);
    const anySolo = project.tracks.some((t) => t.solo);
    const audioTracks = project.tracks.filter(
      (t) => t.kind === 'audio' && isTrackAudible(t, anySolo)
    );
    const matches = audioTracks.map((track) => ({
      track,
      ...findActiveAndNextClip(track, playheadTicks),
    }));

    const protectedKeys = new Set<string>();
    for (const m of matches) {
      if (m.active) protectedKeys.add(`aud:${m.active.id}`);
      const isSplitContinuation =
        m.active && m.next ? areClipsContiguousSplit(m.active, m.next, tpf) : false;
      if (
        isPlaying &&
        m.next &&
        !isSplitContinuation &&
        m.next.timelineStartTicks - playheadTicks <= PREWARM_LOOKAHEAD_TICKS
      ) {
        protectedKeys.add(`aud:${m.next.id}`);
      }
    }

    for (const { track, active, next } of matches) {
      const isHoldOrReverse =
        active !== null &&
        (Boolean(active.params.freezeFrame) || Boolean(active.params.reversed));
      const evalAudio = active ? evaluateClipParamsAtTicks(active, playheadTicks).audio : null;
      if (
        active &&
        evalAudio &&
        !evalAudio.muted &&
        !isHoldOrReverse &&
        !ramAudioAssetIds?.has(active.assetId)
      ) {
        const asset = findAssetById(project, active.assetId);
        const url = asset && asset.hasAudio ? resolveAssetMediaUrl(asset, proxyEnabled) : null;
        if (url) {
          const targetSec = ticksToSeconds(computeClipSourceTicks(active, playheadTicks));
          const slot = this.acquireSlot(`aud:${active.id}`, track.id, url, nowMs, protectedKeys);
          const clipSpeed = active.params.speed > 0 ? active.params.speed : 1;
          const effectiveRate = Math.min(4, Math.max(0.25, playbackRate * clipSpeed));
          let fadeGain = 1;
          const localTicks = playheadTicks - active.timelineStartTicks;
          const remTicks = active.timelineStartTicks + active.durationTicks - playheadTicks;
          if (active.fadeInTicks && active.fadeInTicks > 0 && localTicks < active.fadeInTicks) {
            fadeGain = Math.min(fadeGain, Math.max(0, localTicks / active.fadeInTicks));
          }
          if (active.fadeOutTicks && active.fadeOutTicks > 0 && remTicks < active.fadeOutTicks) {
            fadeGain = Math.min(fadeGain, Math.max(0, remTicks / active.fadeOutTicks));
          }

          if (isPlaying && playbackRate > 0) {
            slot.lastTargetSec = null;
            slot.audio.volume = Math.max(0, Math.min(1, dbToLinearGain(evalAudio.volumeDb) * fadeGain));
            slot.audio.playbackRate = effectiveRate;

            const inGrace = nowMs - slot.lastSeekDoneMs < POST_SEEK_GRACE_MS;
            if (
              !slot.isSeeking &&
              slot.pendingSeekSec === null &&
              !inGrace &&
              Math.abs(slot.audio.currentTime - targetSec) > PLAYBACK_DRIFT_THRESHOLD_SEC
            ) {
              seekAudio(slot, targetSec);
            }
            if (
              slot.audio.readyState >= 2 &&
              !slot.isSeeking &&
              slot.pendingSeekSec === null &&
              slot.audio.paused
            ) {
              slot.lastSeekDoneMs = nowMs;
              void slot.audio.play().catch(() => {});
            }
          } else {
            if (!slot.audio.paused) slot.audio.pause();
            if (slot.lastTargetSec === null || Math.abs(slot.lastTargetSec - targetSec) >= 0.001) {
              slot.lastTargetSec = targetSec;
              if (Math.abs(slot.audio.currentTime - targetSec) > 0.03) {
                seekAudio(slot, targetSec);
              }
            }
          }
        }
      }

      const isSplitContinuation = active && next ? areClipsContiguousSplit(active, next, tpf) : false;
      if (
        isPlaying &&
        next &&
        !isSplitContinuation &&
        !next.params.audio.muted &&
        next.timelineStartTicks - playheadTicks <= PREWARM_LOOKAHEAD_TICKS
      ) {
        const nextAsset = findAssetById(project, next.assetId);
        const nextUrl = nextAsset && nextAsset.hasAudio ? resolveAssetMediaUrl(nextAsset, proxyEnabled) : null;
        if (nextUrl) {
          const targetSec = ticksToSeconds(next.sourceInTicks);
          const standby = this.acquireSlot(`aud:${next.id}`, track.id, nextUrl, nowMs, protectedKeys);
          if (!standby.audio.paused) standby.audio.pause();
          if (!standby.isSeeking && standby.pendingSeekSec === null && Math.abs(standby.audio.currentTime - targetSec) > 0.04) {
            seekAudio(standby, targetSec);
          }
        }
      }
    }

    for (const slot of this.slots) {
      if (!protectedKeys.has(slot.clipKey) && !slot.audio.paused) {
        slot.audio.pause();
      }
    }
  }

  pauseAll(): void {
    for (const slot of this.slots) {
      if (!slot.audio.paused) slot.audio.pause();
    }
  }

  dispose(): void {
    for (const slot of this.slots) {
      slot.audio.pause();
      slot.audio.removeAttribute('src');
    }
    this.slots.length = 0;
  }
}

export const audioPlaybackSync = new AudioPlaybackSync();
