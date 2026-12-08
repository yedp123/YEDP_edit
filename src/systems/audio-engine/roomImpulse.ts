/**
 * Deterministic Procedural Studio Room Early-Reflection Impulse Generator
 *
 * Synthesizes a tight 240ms treated vocal booth impulse response using a seeded
 * Mulberry32 PRNG (zero `Math.random()`) so synthetic AI TTS voices sit naturally
 * in a studio room instead of dead digital silence — with 100% sample-exact parity
 * between live `AudioContext` and export `OfflineAudioContext`.
 */

export const STUDIO_ROOM_DURATION_SEC = 0.24;
const STUDIO_IR_SEED = 0x59454450; // 'YEDP'

interface EarlyTap {
  readonly delayMs: number;
  readonly gainL: number;
  readonly gainR: number;
}

const STUDIO_EARLY_TAPS: readonly EarlyTap[] = [
  { delayMs: 7.4, gainL: 0.34, gainR: 0.28 },
  { delayMs: 12.8, gainL: -0.26, gainR: 0.31 },
  { delayMs: 16.3, gainL: 0.24, gainR: -0.22 },
  { delayMs: 22.1, gainL: 0.19, gainR: 0.23 },
  { delayMs: 30.6, gainL: -0.15, gainR: 0.14 },
  { delayMs: 39.2, gainL: 0.11, gainR: -0.12 },
];

function createMulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function bandLimitStudioChannel(samples: Float32Array, sampleRateHz: number): void {
  // 1-pole low-pass (~6.5 kHz) to prevent sibilant splash in room reflections
  const lpRc = 1 / (2 * Math.PI * 6500);
  const dt = 1 / sampleRateHz;
  const lpAlpha = dt / (lpRc + dt);

  // 1-pole high-pass (~220 Hz) to keep low-end chest frequencies tight and mud-free
  const hpRc = 1 / (2 * Math.PI * 220);
  const hpAlpha = hpRc / (hpRc + dt);

  let lpPrev = 0;
  let hpPrevIn = 0;
  let hpPrevOut = 0;

  for (let i = 0; i < samples.length; i++) {
    const raw = samples[i] ?? 0;
    lpPrev = lpPrev + lpAlpha * (raw - lpPrev);
    const hpOut = hpAlpha * (hpPrevOut + lpPrev - hpPrevIn);
    hpPrevIn = lpPrev;
    hpPrevOut = hpOut;
    samples[i] = hpOut;
  }
}

export interface StudioRoomImpulseData {
  readonly sampleRateHz: number;
  readonly length: number;
  readonly left: Float32Array;
  readonly right: Float32Array;
}

export function generateStudioRoomImpulseData(sampleRateHz: number): StudioRoomImpulseData {
  const safeRate = Math.max(8000, Math.round(sampleRateHz));
  const length = Math.max(64, Math.round(STUDIO_ROOM_DURATION_SEC * safeRate));
  const left = new Float32Array(length);
  const right = new Float32Array(length);
  const rng = createMulberry32(STUDIO_IR_SEED);

  // 1. Discrete studio wall/desk early reflections
  for (const tap of STUDIO_EARLY_TAPS) {
    const idxL = Math.min(length - 1, Math.max(1, Math.round((tap.delayMs / 1000) * safeRate)));
    const idxR = Math.min(
      length - 1,
      Math.max(1, Math.round(((tap.delayMs + 0.45) / 1000) * safeRate))
    );
    left[idxL] = (left[idxL] ?? 0) + tap.gainL;
    right[idxR] = (right[idxR] ?? 0) + tap.gainR;
  }

  // 2. Smooth diffuse vocal-booth air tail (onset ~14ms, fast 55ms decay constant)
  const tailStartIdx = Math.min(length - 1, Math.round(0.014 * safeRate));
  for (let i = tailStartIdx; i < length; i++) {
    const tSec = i / safeRate;
    const attackEnv = Math.min(1, (tSec - 0.014) / 0.012);
    const decayEnv = Math.exp(-tSec / 0.055) * attackEnv;
    const nL = (rng() * 2 - 1) + (rng() * 2 - 1);
    const nR = (rng() * 2 - 1) + (rng() * 2 - 1);
    left[i] = (left[i] ?? 0) + nL * 0.09 * decayEnv;
    right[i] = (right[i] ?? 0) + nR * 0.09 * decayEnv;
  }

  bandLimitStudioChannel(left, safeRate);
  bandLimitStudioChannel(right, safeRate);

  // 3. Deterministic RMS normalization so ConvolverNode (normalize=false) has exact gain parity
  let sumSq = 0;
  for (let i = 0; i < length; i++) {
    const l = left[i] ?? 0;
    const r = right[i] ?? 0;
    sumSq += l * l + r * r;
  }
  const rms = Math.sqrt(sumSq / Math.max(1, length * 2));
  const targetRms = 0.085;
  const scale = rms > 1e-7 ? targetRms / rms : 1;
  for (let i = 0; i < length; i++) {
    left[i] = Math.max(-0.95, Math.min(0.95, (left[i] ?? 0) * scale));
    right[i] = Math.max(-0.95, Math.min(0.95, (right[i] ?? 0) * scale));
  }

  return { sampleRateHz: safeRate, length, left, right };
}

const impulseBufferCache = new WeakMap<BaseAudioContext, AudioBuffer>();
const impulseDataByRate = new Map<number, StudioRoomImpulseData>();

export function getStudioRoomImpulseBuffer(ctx: BaseAudioContext): AudioBuffer {
  const cached = impulseBufferCache.get(ctx);
  if (cached) return cached;

  const rate = Math.round(ctx.sampleRate);
  let data = impulseDataByRate.get(rate);
  if (!data) {
    data = generateStudioRoomImpulseData(rate);
    impulseDataByRate.set(rate, data);
  }

  const audioBuf = ctx.createBuffer(2, data.length, ctx.sampleRate);
  audioBuf.getChannelData(0).set(data.left);
  audioBuf.getChannelData(1).set(data.right);
  impulseBufferCache.set(ctx, audioBuf);
  return audioBuf;
}
