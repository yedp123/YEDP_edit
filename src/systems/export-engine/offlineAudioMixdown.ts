import {
  ClipTransition,
  ExportCodec,
  MediaAsset,
  ProjectState,
  Ticks,
  TimelineClip,
  computeClipInstantaneousSpeed,
  computeClipSourceSpanTicks,
  ticksToSeconds,
} from '../../contracts';
import {
  ClipDspChain,
  MasterAudioBus,
  resolveEffectiveAudioPath,
  reverseAudioBuffer,
} from '../audio-engine';
import {
  evaluateClipParamsAtTicks,
  findAssetById,
  getTimelineDurationTicks,
} from '../core';

export const EXPORT_SAMPLE_RATE_HZ = 48000;

export function encodeAudioBufferToWav16(buffer: AudioBuffer): Uint8Array {
  const numChannels = Math.min(2, buffer.numberOfChannels);
  const length = buffer.length;
  const dataBytes = length * numChannels * 2;
  const out = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(out);

  const writeStr = (offset: number, s: string): void => {
    for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i));
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, numChannels, true);
  view.setUint32(24, buffer.sampleRate, true);
  view.setUint32(28, buffer.sampleRate * numChannels * 2, true);
  view.setUint16(32, numChannels * 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataBytes, true);

  const ch0 = buffer.getChannelData(0);
  const ch1 = numChannels > 1 ? buffer.getChannelData(1) : ch0;
  let offset = 44;
  for (let i = 0; i < length; i++) {
    const s0 = Math.max(-1, Math.min(1, ch0[i] ?? 0));
    view.setInt16(offset, s0 < 0 ? s0 * 0x8000 : s0 * 0x7fff, true);
    offset += 2;
    if (numChannels > 1) {
      const s1 = Math.max(-1, Math.min(1, ch1[i] ?? 0));
      view.setInt16(offset, s1 < 0 ? s1 * 0x8000 : s1 * 0x7fff, true);
      offset += 2;
    }
  }
  return new Uint8Array(out);
}

const AUDIO_TRANSITION_KINDS = new Set<string>([
  'audio-crossfade',
  'cross-dissolve',
  'dip-to-black',
  'dip-to-white',
  'flash-white',
]);

function evalClipAudioFadeAtTicks(
  clip: TimelineClip,
  trackKind: 'video' | 'audio',
  transitions: readonly ClipTransition[],
  playheadTicks: Ticks
): number {
  let gain = 1;
  const localTicks = playheadTicks - clip.timelineStartTicks;
  const remTicks = clip.timelineStartTicks + clip.durationTicks - playheadTicks;
  if (clip.fadeInTicks && clip.fadeInTicks > 0 && localTicks < clip.fadeInTicks) {
    const p = Math.max(0, Math.min(1, localTicks / clip.fadeInTicks));
    gain = Math.min(gain, Math.sin(p * Math.PI * 0.5));
  }
  if (clip.fadeOutTicks && clip.fadeOutTicks > 0 && remTicks < clip.fadeOutTicks) {
    const p = Math.max(0, Math.min(1, remTicks / clip.fadeOutTicks));
    gain = Math.min(gain, Math.sin(p * Math.PI * 0.5));
  }
  for (const tr of transitions) {
    if (trackKind !== 'audio' && !AUDIO_TRANSITION_KINDS.has(tr.kind)) continue;
    const dur = Math.max(1, tr.durationTicks);
    if (tr.toClipId === clip.id && localTicks >= 0 && localTicks < dur) {
      const p = Math.max(0, Math.min(1, localTicks / dur));
      gain = Math.min(gain, Math.sin(p * Math.PI * 0.5));
    }
    if (tr.fromClipId === clip.id && remTicks >= 0 && remTicks < dur) {
      const p = Math.max(0, Math.min(1, remTicks / dur));
      gain = Math.min(gain, Math.sin(p * Math.PI * 0.5));
    }
  }
  return gain;
}

/**
 * Renders the entire timeline audio mixdown via `OfflineAudioContext` at 48kHz stereo
 * using the exact same `MasterAudioBus` + `ClipDspChain` as live playback (50x faster than real-time).
 */
export async function renderOfflineAudioMixdown(
  project: ProjectState,
  projectFilePath: string | null,
  codec: ExportCodec,
  rangeStartTicks?: Ticks,
  rangeEndTicks?: Ticks
): Promise<Uint8Array | null> {
  const bridge = window.yedpBridge;
  if (!bridge || typeof OfflineAudioContext === 'undefined') return null;

  const effRangeStart = Math.max(0, rangeStartTicks ?? 0);
  const effRangeEnd =
    rangeEndTicks !== undefined && rangeEndTicks > effRangeStart
      ? rangeEndTicks
      : getTimelineDurationTicks(project);
  const totalTicks = Math.max(0, effRangeEnd - effRangeStart);
  const totalSec = Math.max(0.05, ticksToSeconds(totalTicks));
  const totalSamples = Math.max(1, Math.ceil(totalSec * EXPORT_SAMPLE_RATE_HZ));

  const anySolo = project.tracks.some((t) => t.solo);
  const audibleClips: {
    clip: TimelineClip;
    asset: MediaAsset;
    effectivePath: string;
    trackKind: 'video' | 'audio';
    transitions: readonly ClipTransition[];
  }[] = [];

  for (const track of project.tracks) {
    if (track.muted || (anySolo && !track.solo)) continue;
    if (track.kind === 'video' && !track.visible) continue;
    for (const clip of track.clips) {
      if (clip.params.audio.muted || clip.params.freezeFrame) continue;
      const clipEnd = clip.timelineStartTicks + clip.durationTicks;
      if (clipEnd <= effRangeStart || clip.timelineStartTicks >= effRangeEnd) continue;
      const asset = findAssetById(project, clip.assetId);
      if (!asset || !asset.hasAudio || asset.isOffline || asset.filePath.startsWith('mock://')) {
        continue;
      }
      audibleClips.push({
        clip,
        asset,
        effectivePath: resolveEffectiveAudioPath(asset, clip.params.audio),
        trackKind: track.kind,
        transitions: track.transitions,
      });
    }
  }

  if (audibleClips.length === 0) {
    if (codec !== 'wav') return null;
    const silentCtx = new OfflineAudioContext(2, totalSamples, EXPORT_SAMPLE_RATE_HZ);
    const rendered = await silentCtx.startRendering();
    return encodeAudioBufferToWav16(rendered);
  }

  const offlineCtx = new OfflineAudioContext(2, totalSamples, EXPORT_SAMPLE_RATE_HZ);
  const cacheRoot = await bridge.media.getDefaultCacheRoot(projectFilePath);
  const decodedByPath = new Map<string, AudioBuffer>();

  for (const item of audibleClips) {
    if (decodedByPath.has(item.effectivePath)) continue;
    let mediaUrl: string;
    if (item.effectivePath === item.asset.filePath) {
      const wavRes = await bridge.media.extractAudioWav({
        jobId: `exp-wav-${item.asset.id}-${Date.now()}`,
        assetId: item.asset.id,
        filePath: item.asset.filePath,
        cacheRoot,
      });
      mediaUrl = wavRes.mediaUrl;
    } else {
      mediaUrl = bridge.media.toMediaUrl(item.effectivePath);
    }
    const resp = await fetch(mediaUrl);
    if (!resp.ok) throw new Error(`Failed to load audio for export: ${item.asset.name}`);
    const arr = await resp.arrayBuffer();
    const decoded = await offlineCtx.decodeAudioData(arr);
    decodedByPath.set(item.effectivePath, decoded);
  }

  const bus = new MasterAudioBus(offlineCtx);
  const anyLimiter = audibleClips.some(
    (c) => !c.clip.params.audio.bypassFx && c.clip.params.audio.limiterEnabled
  );
  bus.setLimiterEnabled(anyLimiter);

  const reversedCache = new Map<string, AudioBuffer>();
  for (const { clip, effectivePath, trackKind, transitions } of audibleClips) {
    const rawBuffer = decodedByPath.get(effectivePath);
    if (!rawBuffer) continue;

    const clipSpeed = clip.params.speed > 0 ? clip.params.speed : 1;
    const clipReversed = Boolean(clip.params.reversed);
    let buffer = rawBuffer;
    if (clipReversed) {
      let rev = reversedCache.get(effectivePath);
      if (!rev) {
        rev = reverseAudioBuffer(offlineCtx, rawBuffer);
        reversedCache.set(effectivePath, rev);
      }
      buffer = rev;
    }

    const clipStart = clip.timelineStartTicks;
    const clipEnd = clipStart + clip.durationTicks;
    const sliceStart = Math.max(clipStart, effRangeStart);
    const sliceEnd = Math.min(clipEnd, effRangeEnd);
    const sliceDurTicks = sliceEnd - sliceStart;
    if (sliceDurTicks <= 0) continue;

    const startSec = Math.max(0, ticksToSeconds(sliceStart - effRangeStart));
    const sliceOffsetTicks = sliceStart - clipStart;
    const totalConsumedTicks = computeClipSourceSpanTicks(clip, clip.durationTicks);
    const sliceStartConsumed = computeClipSourceSpanTicks(clip, sliceOffsetTicks);
    const sliceEndConsumed = computeClipSourceSpanTicks(clip, sliceOffsetTicks + sliceDurTicks);
    const inSec = clipReversed
      ? Math.max(
          0,
          rawBuffer.duration -
            ticksToSeconds(clip.sourceInTicks + totalConsumedTicks) +
            ticksToSeconds(sliceStartConsumed)
        )
      : Math.max(0, ticksToSeconds(clip.sourceInTicks + sliceStartConsumed));
    const timelineDurSec = Math.max(0.01, ticksToSeconds(sliceDurTicks));
    const sourceDurNeeded = Math.max(0.01, ticksToSeconds(sliceEndConsumed - sliceStartConsumed));
    const playSourceDur = Math.min(sourceDurNeeded, Math.max(0, buffer.duration - inSec));
    if (playSourceDur <= 0.005 || inSec >= buffer.duration) continue;

    const src = offlineCtx.createBufferSource();
    src.buffer = buffer;
    const speedPts = clip.keyframes?.speed;
    if (speedPts && speedPts.length > 0) {
      const steps = Math.max(2, Math.ceil(timelineDurSec * 30));
      for (let s = 0; s <= steps; s++) {
        const frac = s / steps;
        const tTicks = sliceStart + Math.round(frac * sliceDurTicks);
        const sp = computeClipInstantaneousSpeed(clip, tTicks);
        const atSec = startSec + frac * timelineDurSec;
        if (s === 0) src.playbackRate.setValueAtTime(sp, atSec);
        else src.playbackRate.linearRampToValueAtTime(sp, atSec);
      }
    } else {
      src.playbackRate.value = clipSpeed;
    }

    const fadeGain = offlineCtx.createGain();
    const hasAnyFade =
      (clip.fadeInTicks ?? 0) > 0 || (clip.fadeOutTicks ?? 0) > 0 || transitions.length > 0;
    if (hasAnyFade) {
      const fadeSteps = Math.max(4, Math.ceil(timelineDurSec * 40));
      for (let s = 0; s <= fadeSteps; s++) {
        const frac = s / fadeSteps;
        const tTicks = sliceStart + Math.round(frac * sliceDurTicks);
        const fg = evalClipAudioFadeAtTicks(clip, trackKind, transitions, tTicks);
        const atSec = startSec + frac * timelineDurSec;
        if (s === 0) fadeGain.gain.setValueAtTime(fg, atSec);
        else fadeGain.gain.linearRampToValueAtTime(fg, atSec);
      }
    } else {
      fadeGain.gain.setValueAtTime(1, startSec);
    }

    const dsp = new ClipDspChain(offlineCtx, bus, clip.params.audio, true);
    const volKfs = clip.keyframes?.['audio.volumeDb'];
    if (volKfs && volKfs.length > 0) {
      const kfGain = offlineCtx.createGain();
      const baseDb = clip.params.audio.volumeDb;
      const steps = Math.max(2, Math.ceil(timelineDurSec * 30));
      for (let s = 0; s <= steps; s++) {
        const frac = s / steps;
        const tTicks = sliceStart + Math.round(frac * sliceDurTicks);
        const evalDb = evaluateClipParamsAtTicks(clip, tTicks).audio.volumeDb;
        const relLin = Math.pow(10, (evalDb - baseDb) / 20);
        const atSec = startSec + frac * timelineDurSec;
        if (s === 0) kfGain.gain.setValueAtTime(relLin, atSec);
        else kfGain.gain.linearRampToValueAtTime(relLin, atSec);
      }
      src.connect(fadeGain);
      fadeGain.connect(kfGain);
      kfGain.connect(dsp.input);
    } else {
      src.connect(fadeGain);
      fadeGain.connect(dsp.input);
    }
    src.start(startSec, inSec, playSourceDur);
  }

  const rendered = await offlineCtx.startRendering();
  return encodeAudioBufferToWav16(rendered);
}
