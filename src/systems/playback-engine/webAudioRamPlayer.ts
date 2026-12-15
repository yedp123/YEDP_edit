import {
  ProjectState,
  Ticks,
  computeClipInstantaneousSpeed,
  computeClipSourceSpanTicks,
  computeClipSourceTicks,
  ticksToSeconds,
} from '../../contracts';
import {
  ClipDspChain,
  getLiveAudioContext,
  getLiveMasterBus,
  resolveEffectiveAudioPath,
} from '../audio-engine';
import { evaluateClipParamsAtTicks, findAssetById } from '../core';
import { findActiveAndNextClip, isTrackAudible } from './decoderSlotHelpers';
import { WebAudioBufferCache, buildAudioBufferCacheKey } from './webAudioBufferCache';
import {
  SCRUB_THROTTLE_MS,
  collectTimelineReferencedAudioTargets,
  computeClipAudioFadeGain,
  playWebAudioScrubGrain,
} from './webAudioRamHelpers';

interface PlayingNodeEntry {
  readonly clipId: string;
  readonly sourcePath: string;
  readonly source: AudioBufferSourceNode;
  readonly dsp: ClipDspChain;
  readonly startedCtxTime: number;
  readonly startedOffsetSec: number;
  readonly rate: number;
}

export class WebAudioRamPlayer {
  private readonly cache = new WebAudioBufferCache();
  private readonly activeNodes = new Map<string, PlayingNodeEntry>();
  private lastScrubTicks: Ticks | null = null;
  private lastScrubMs = 0;

  hasDecodedPath(filePath: string): boolean {
    return this.cache.has(filePath);
  }

  clearCache(): void {
    this.stopAll();
    this.cache.clear();
    this.lastScrubTicks = null;
  }

  private stopClipNode(clipId: string): void {
    const entry = this.activeNodes.get(clipId);
    if (!entry) return;
    this.activeNodes.delete(clipId);
    try {
      entry.source.stop();
    } catch {
      // ignore if already stopped
    }
    entry.source.disconnect();
    entry.dsp.dispose();
  }

  stopAll(): void {
    for (const clipId of Array.from(this.activeNodes.keys())) {
      this.stopClipNode(clipId);
    }
  }

  sync(
    project: ProjectState,
    projectFilePath: string | null,
    playheadTicks: Ticks,
    isPlaying: boolean,
    playbackRate = 1
  ): ReadonlySet<string> {
    const targets = collectTimelineReferencedAudioTargets(project);
    for (const t of targets) {
      this.cache.ensurePathDecoded(t.asset, t.effectivePath, projectFilePath);
    }

    const decodedAssetIds = new Set<string>();
    for (const t of targets) {
      if (
        this.cache.has(buildAudioBufferCacheKey(t.effectivePath, t.asset)) ||
        this.cache.has(buildAudioBufferCacheKey(t.asset.filePath, t.asset))
      ) {
        decodedAssetIds.add(t.asset.id);
      }
    }

    const audioCtx = getLiveAudioContext();
    const bus = getLiveMasterBus();
    const anySolo = project.tracks.some((t) => t.solo);
    const nowMs = performance.now();

    if (!isPlaying || playbackRate <= 0) {
      this.stopAll();
      if (this.lastScrubTicks === null) {
        this.lastScrubTicks = playheadTicks;
        return decodedAssetIds;
      }
      if (playheadTicks !== this.lastScrubTicks && nowMs - this.lastScrubMs >= SCRUB_THROTTLE_MS) {
        this.lastScrubTicks = playheadTicks;
        this.lastScrubMs = nowMs;
        for (const track of project.tracks) {
          if (!isTrackAudible(track, anySolo)) continue;
          if (track.kind === 'video' && !track.visible) continue;
          const { active } = findActiveAndNextClip(track, playheadTicks);
          if (!active || active.params.freezeFrame) continue;
          const evalAudio = evaluateClipParamsAtTicks(active, playheadTicks).audio;
          if (evalAudio.muted) continue;
          const asset = findAssetById(project, active.assetId);
          if (!asset) continue;
          const effPath = resolveEffectiveAudioPath(asset, active.params.audio);
          this.cache.ensurePathDecoded(asset, effPath, projectFilePath);
          const effKey = buildAudioBufferCacheKey(effPath, asset);
          const fallbackKey = buildAudioBufferCacheKey(asset.filePath, asset);
          const actualKey = this.cache.has(effKey) ? effKey : fallbackKey;
          const buf = this.cache.get(actualKey);
          if (!buf) continue;
          this.cache.touch(actualKey, nowMs);
          const offSec = ticksToSeconds(computeClipSourceTicks(active, playheadTicks));
          playWebAudioScrubGrain(buf, offSec, evalAudio);
        }
      } else if (playheadTicks !== this.lastScrubTicks) {
        this.lastScrubTicks = playheadTicks;
      }
      return decodedAssetIds;
    }

    this.lastScrubTicks = playheadTicks;
    if (!audioCtx || !bus) return decodedAssetIds;
    if (audioCtx.state === 'suspended') {
      void audioCtx.resume();
    }

    const wantedClipIds = new Set<string>();
    const safeRate = Math.min(4, Math.max(0.25, playbackRate));
    let anyLimiterEnabled = false;

    for (const track of project.tracks) {
      if (!isTrackAudible(track, anySolo)) continue;
      if (track.kind === 'video' && !track.visible) continue;

      const { active } = findActiveAndNextClip(track, playheadTicks);
      if (!active || active.params.freezeFrame) continue;
      const evalAudio = evaluateClipParamsAtTicks(active, playheadTicks).audio;
      if (evalAudio.muted) continue;

      const asset = findAssetById(project, active.assetId);
      if (!asset) continue;
      const effPath = resolveEffectiveAudioPath(asset, active.params.audio);
      this.cache.ensurePathDecoded(asset, effPath, projectFilePath);

      const effKey = buildAudioBufferCacheKey(effPath, asset);
      const fallbackKey = buildAudioBufferCacheKey(asset.filePath, asset);
      const actualKey = this.cache.has(effKey) ? effKey : fallbackKey;
      const rawBuffer = this.cache.get(actualKey);
      if (!rawBuffer) continue;
      this.cache.touch(actualKey, nowMs);
      decodedAssetIds.add(asset.id);

      if (!evalAudio.bypassFx && evalAudio.limiterEnabled) {
        anyLimiterEnabled = true;
      }
      wantedClipIds.add(active.id);

      const clipSpeed = computeClipInstantaneousSpeed(active, playheadTicks);
      const clipReversed = Boolean(active.params.reversed);
      const hasSpeedRamp = Boolean(active.keyframes?.speed && active.keyframes.speed.length > 0);
      const effectiveRate = Math.min(4, Math.max(0.25, safeRate * clipSpeed));
      const buffer = clipReversed
        ? this.cache.getReversedBuffer(audioCtx, actualKey, rawBuffer)
        : rawBuffer;
      const sourcePathKey = `${actualKey}${clipReversed ? '::rev' : ''}`;

      const elapsedTicks = Math.max(0, playheadTicks - active.timelineStartTicks);
      const consumedSec = ticksToSeconds(computeClipSourceSpanTicks(active, elapsedTicks));
      const totalConsumedTicks = computeClipSourceSpanTicks(active, active.durationTicks);
      const targetOffsetSec = clipReversed
        ? Math.max(
            0,
            rawBuffer.duration -
              ticksToSeconds(active.sourceInTicks + totalConsumedTicks) +
              consumedSec
          )
        : ticksToSeconds(active.sourceInTicks) + consumedSec;

      const remainingSec = Math.max(
        0.01,
        ticksToSeconds(active.timelineStartTicks + active.durationTicks - playheadTicks)
      );
      const fadeGain = computeClipAudioFadeGain(active, track, playheadTicks);

      const existing = this.activeNodes.get(active.id);
      if (existing) {
        existing.dsp.updateParams(evalAudio, fadeGain, false);
        const elapsedCtx = audioCtx.currentTime - existing.startedCtxTime;
        const expectedOffset = existing.startedOffsetSec + elapsedCtx * existing.rate;
        if (
          existing.sourcePath === sourcePathKey &&
          (hasSpeedRamp || Math.abs(existing.rate - effectiveRate) <= 0.01) &&
          Math.abs(expectedOffset - targetOffsetSec) <= (hasSpeedRamp ? 0.14 : 0.09)
        ) {
          if (hasSpeedRamp && Math.abs(existing.rate - effectiveRate) > 0.01) {
            existing.source.playbackRate.setValueAtTime(effectiveRate, audioCtx.currentTime);
          }
          continue;
        }
        this.stopClipNode(active.id);
      }

      if (targetOffsetSec >= buffer.duration) continue;

      const source = audioCtx.createBufferSource();
      source.buffer = buffer;
      source.playbackRate.value = effectiveRate;
      const dsp = new ClipDspChain(audioCtx, bus, evalAudio, true);
      dsp.updateParams(evalAudio, fadeGain, false);
      source.connect(dsp.input);

      const maxDur = Math.min(remainingSec * effectiveRate + 0.05, buffer.duration - targetOffsetSec);
      source.start(0, Math.max(0, targetOffsetSec), Math.max(0.01, maxDur));
      source.onended = () => {
        const cur = this.activeNodes.get(active.id);
        if (cur?.source === source) {
          this.activeNodes.delete(active.id);
          dsp.dispose();
        }
      };

      this.activeNodes.set(active.id, {
        clipId: active.id,
        sourcePath: sourcePathKey,
        source,
        dsp,
        startedCtxTime: audioCtx.currentTime,
        startedOffsetSec: targetOffsetSec,
        rate: effectiveRate,
      });
    }

    bus.setLimiterEnabled(anyLimiterEnabled);

    for (const clipId of Array.from(this.activeNodes.keys())) {
      if (!wantedClipIds.has(clipId)) {
        this.stopClipNode(clipId);
      }
    }

    return decodedAssetIds;
  }
}

export const webAudioRamPlayer = new WebAudioRamPlayer();
