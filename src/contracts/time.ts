/**
 * Exact Integer Time Contract ("Flicks")
 *
 * 1 second = 705,600,000 ticks.
 * Divides cleanly with ZERO remainder into 24, 25, 30, 48, 50, 60 fps,
 * NTSC rates (24000/1001, 30000/1001, 60000/1001), and 44.1kHz / 48kHz / 96kHz audio.
 *
 * Floating-point seconds are BANNED inside ProjectState and core reducers.
 */

export type Ticks = number;

export const TICKS_PER_SECOND = 705_600_000;

export interface RationalFps {
  readonly num: number;
  readonly den: number;
}

export const FPS_24: RationalFps = Object.freeze({ num: 24, den: 1 });
export const FPS_25: RationalFps = Object.freeze({ num: 25, den: 1 });
export const FPS_30: RationalFps = Object.freeze({ num: 30, den: 1 });
export const FPS_48: RationalFps = Object.freeze({ num: 48, den: 1 });
export const FPS_50: RationalFps = Object.freeze({ num: 50, den: 1 });
export const FPS_60: RationalFps = Object.freeze({ num: 60, den: 1 });
export const FPS_23_976: RationalFps = Object.freeze({ num: 24000, den: 1001 });
export const FPS_29_97: RationalFps = Object.freeze({ num: 30000, den: 1001 });
export const FPS_59_94: RationalFps = Object.freeze({ num: 60000, den: 1001 });

function normalizeZero(n: number): number {
  return n === 0 ? 0 : n;
}

export function isValidTicks(value: unknown): value is Ticks {
  return typeof value === 'number' && Number.isSafeInteger(value);
}

export function assertValidTicks(value: number, label = 'ticks'): Ticks {
  if (!Number.isSafeInteger(value)) {
    throw new RangeError(`Expected safe integer Ticks for "${label}", got ${String(value)}`);
  }
  return normalizeZero(value);
}

export function assertNonNegativeTicks(value: number, label = 'ticks'): Ticks {
  const clean = assertValidTicks(value, label);
  if (clean < 0) {
    throw new RangeError(`Expected non-negative Ticks for "${label}", got ${clean}`);
  }
  return clean;
}

export function assertPositiveTicks(value: number, label = 'ticks'): Ticks {
  const clean = assertValidTicks(value, label);
  if (clean <= 0) {
    throw new RangeError(`Expected positive Ticks (> 0) for "${label}", got ${clean}`);
  }
  return clean;
}

export function isValidRationalFps(fps: unknown): fps is RationalFps {
  if (typeof fps !== 'object' || fps === null) return false;
  const candidate = fps as Record<string, unknown>;
  return (
    typeof candidate.num === 'number' &&
    typeof candidate.den === 'number' &&
    Number.isSafeInteger(candidate.num) &&
    Number.isSafeInteger(candidate.den) &&
    candidate.num > 0 &&
    candidate.den > 0
  );
}

export function assertValidRationalFps(fps: RationalFps): RationalFps {
  if (!isValidRationalFps(fps)) {
    throw new RangeError(
      `Invalid RationalFps: expected positive safe integers { num, den }, got ${JSON.stringify(fps)}`
    );
  }
  return fps;
}

function gcd(a: number, b: number): number {
  let x = Math.abs(a);
  let y = Math.abs(b);
  while (y !== 0) {
    const t = y;
    y = x % y;
    x = t;
  }
  return x || 1;
}

/**
 * Exact ticks per single video frame for a given rational frame rate.
 */
export function ticksPerFrame(fps: RationalFps): Ticks {
  assertValidRationalFps(fps);
  const d = gcd(fps.num, fps.den);
  const num = fps.num / d;
  const den = fps.den / d;
  const tpf = Math.round((TICKS_PER_SECOND / num) * den);
  return assertPositiveTicks(tpf, 'ticksPerFrame');
}

/**
 * Converts an integer frame count into exact Ticks.
 */
export function framesToTicks(frames: number, fps: RationalFps): Ticks {
  if (!Number.isSafeInteger(frames)) {
    throw new RangeError(`Expected safe integer frame count, got ${String(frames)}`);
  }
  const tpf = ticksPerFrame(fps);
  return assertValidTicks(frames * tpf, 'framesToTicks');
}

/**
 * Converts Ticks to nearest integer frame index.
 */
export function ticksToFrames(ticks: Ticks, fps: RationalFps): number {
  assertValidTicks(ticks, 'ticks');
  const tpf = ticksPerFrame(fps);
  return normalizeZero(Math.round(ticks / tpf));
}

/**
 * Snaps an arbitrary tick timestamp onto the exact sequence frame grid.
 */
export function snapTicksToFrame(
  ticks: Ticks,
  fps: RationalFps,
  mode: 'round' | 'floor' | 'ceil' = 'round'
): Ticks {
  assertValidTicks(ticks, 'ticks');
  const tpf = ticksPerFrame(fps);
  const ratio = ticks / tpf;
  const frameIndex =
    mode === 'floor' ? Math.floor(ratio) : mode === 'ceil' ? Math.ceil(ratio) : Math.round(ratio);
  return assertValidTicks(frameIndex * tpf, 'snapTicksToFrame');
}

/**
 * Boundary conversion ONLY (HTMLVideoElement.currentTime, WebAudio scheduling, FFmpeg CLI).
 * Never store the returned floating-point value inside ProjectState.
 */
export function ticksToSeconds(ticks: Ticks): number {
  assertValidTicks(ticks, 'ticks');
  return normalizeZero(ticks / TICKS_PER_SECOND);
}

/**
 * Boundary conversion ONLY for external media probes (e.g. ffprobe duration ingestion).
 */
export function secondsToTicks(externalDurationFloat: number): Ticks {
  if (!Number.isFinite(externalDurationFloat)) {
    throw new RangeError(`Expected finite number for secondsToTicks, got ${String(externalDurationFloat)}`);
  }
  return assertValidTicks(Math.round(externalDurationFloat * TICKS_PER_SECOND), 'secondsToTicks');
}

/**
 * Formats exact Ticks as non-drop SMPTE timecode `HH:MM:SS:FF`.
 */
export function formatTimecode(ticks: Ticks, fps: RationalFps): string {
  assertValidTicks(ticks, 'ticks');
  const tpf = ticksPerFrame(fps);
  const nominalTimebase = Math.max(1, Math.round(fps.num / fps.den));

  const isNegative = ticks < 0;
  const absTicks = Math.abs(ticks);
  const totalFrames = Math.floor(absTicks / tpf);

  const ff = totalFrames % nominalTimebase;
  const totalTimecodeSecs = Math.floor(totalFrames / nominalTimebase);
  const ss = totalTimecodeSecs % 60;
  const totalMinutes = Math.floor(totalTimecodeSecs / 60);
  const mm = totalMinutes % 60;
  const hh = Math.floor(totalMinutes / 60);

  const frameDigits = nominalTimebase >= 100 ? 3 : 2;
  const formatted = [
    String(hh).padStart(2, '0'),
    String(mm).padStart(2, '0'),
    String(ss).padStart(2, '0'),
    String(ff).padStart(frameDigits, '0'),
  ].join(':');

  return isNegative && totalFrames > 0 ? `-${formatted}` : formatted;
}
