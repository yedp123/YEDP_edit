import { ClipAudioParams, MediaAsset } from '../../contracts';

export const MIN_DBFS = -60;
export const CLIP_WARNING_DBFS = -0.2;
export const MASTER_LIMITER_CEILING_DB = -1;
export const WARMTH_SHELF_FREQ_HZ = 165;
export const PRESENCE_PEAK_FREQ_HZ = 3200;
export const DE_ESSER_FREQ_HZ = 6200;
export const DE_ESSER_Q = 1.8;

export interface StereoMeterLevels {
  readonly leftDb: number;
  readonly rightDb: number;
  readonly leftNorm: number;
  readonly rightNorm: number;
}

export interface CompressorSettings {
  readonly thresholdDb: number;
  readonly ratio: number;
  readonly kneeDb: number;
  readonly attackSec: number;
  readonly releaseSec: number;
  readonly makeupGain: number;
}

export interface DeEsserSettings {
  readonly preEmphasisDb: number;
  readonly thresholdDb: number;
  readonly ratio: number;
  readonly kneeDb: number;
  readonly attackSec: number;
  readonly releaseSec: number;
  readonly postCutDb: number;
}

export interface RoomAirMix {
  readonly dryGain: number;
  readonly wetGain: number;
}

export function dbToLinearGain(db: number): number {
  if (db <= -48) return 0;
  return Math.pow(10, db / 20);
}

export function linearToDbfs(linear: number): number {
  if (linear <= 1e-5) return MIN_DBFS;
  const db = 20 * Math.log10(linear);
  return Math.max(MIN_DBFS, Math.min(0, db));
}

export function dbfsToNormalized(db: number): number {
  return Math.max(0, Math.min(1, (db - MIN_DBFS) / (0 - MIN_DBFS)));
}

export function computeCompressorSettings(
  compressionPct: number,
  bypassFx = false
): CompressorSettings {
  const pct = bypassFx ? 0 : Math.max(0, Math.min(100, compressionPct)) / 100;
  if (pct <= 0.005) {
    return {
      thresholdDb: 0,
      ratio: 1,
      kneeDb: 0,
      attackSec: 0.005,
      releaseSec: 0.12,
      makeupGain: 1,
    };
  }
  const thresholdDb = -6 - pct * 22; // -6 dB to -28 dB
  const ratio = 1.5 + pct * 6.5; // 1.5:1 to 8:1
  const makeupDb = pct * 4.5; // gentle auto-makeup up to +4.5 dB
  return {
    thresholdDb,
    ratio,
    kneeDb: 10,
    attackSec: 0.005,
    releaseSec: 0.12,
    makeupGain: dbToLinearGain(makeupDb),
  };
}

/**
 * Computes symmetric 6.2 kHz pre-emphasis / fast-compression / post-de-emphasis settings
 * to clamp harsh vocal sibilance ("S"/"SH") and attenuate digital AI vocoder fizz.
 */
export function computeDeEsserSettings(deEsserPct: number, bypassFx = false): DeEsserSettings {
  const pct = bypassFx ? 0 : Math.max(0, Math.min(100, deEsserPct)) / 100;
  if (pct <= 0.005) {
    return {
      preEmphasisDb: 0,
      thresholdDb: 0,
      ratio: 1,
      kneeDb: 0,
      attackSec: 0.001,
      releaseSec: 0.035,
      postCutDb: 0,
    };
  }
  const preEmphasisDb = pct * 12; // up to +12 dB into fast sibilance detector
  const surgicalFizzCutDb = pct * 4.5; // up to -4.5 dB steady 6.2 kHz AI fizz trim
  return {
    preEmphasisDb,
    thresholdDb: -14 - pct * 14, // -14 dB down to -28 dB
    ratio: 1.5 + pct * 6.5, // 1.5:1 up to 8:1
    kneeDb: 6,
    attackSec: 0.001,
    releaseSec: 0.035,
    postCutDb: -(preEmphasisDb + surgicalFizzCutDb),
  };
}

export function computeRoomAirMix(roomAirPct: number, bypassFx = false): RoomAirMix {
  const clamped = bypassFx ? 0 : Math.max(0, Math.min(40, roomAirPct));
  if (clamped <= 0.05) {
    return { dryGain: 1, wetGain: 0 };
  }
  const wet = clamped / 100; // 0..0.40
  return {
    dryGain: 1 - wet * 0.22,
    wetGain: wet,
  };
}

export function resolveEffectiveAudioPath(asset: MediaAsset, audio: ClipAudioParams): string {
  if (audio.bypassFx) {
    return asset.filePath;
  }
  if ((audio.noiseReductionEnabled || audio.normalizeVoiceEnabled) && audio.cleanedCachePath) {
    return audio.cleanedCachePath;
  }
  return asset.filePath;
}

export function reverseAudioBuffer(ctx: BaseAudioContext, source: AudioBuffer): AudioBuffer {
  const out = ctx.createBuffer(source.numberOfChannels, source.length, source.sampleRate);
  for (let ch = 0; ch < source.numberOfChannels; ch++) {
    const src = source.getChannelData(ch);
    const dst = out.getChannelData(ch);
    const last = source.length - 1;
    for (let i = 0; i < source.length; i++) {
      dst[i] = src[last - i] ?? 0;
    }
  }
  return out;
}
