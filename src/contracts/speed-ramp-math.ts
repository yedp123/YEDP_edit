import { KeyframeEasing, KeyframePoint } from './keyframe-types';
import { RationalFps, Ticks, snapTicksToFrame } from './time';

export type SpeedRampPresetId = 'montage-speed-in' | 'hero-slow-down' | 'jump-ramp';

export const MIN_RAMP_SPEED = 0.25;
export const MAX_RAMP_SPEED = 4.0;

export function clampRampSpeed(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 1;
  return Math.max(MIN_RAMP_SPEED, Math.min(MAX_RAMP_SPEED, value));
}

function easeNormalized(u: number, easing: KeyframeEasing): number {
  const c = Math.max(0, Math.min(1, u));
  switch (easing) {
    case 'hold':
      return 0;
    case 'ease-in':
      return c * c;
    case 'ease-out':
      return 1 - (1 - c) * (1 - c);
    case 'ease-in-out':
      return c < 0.5 ? 2 * c * c : 1 - Math.pow(-2 * c + 2, 2) / 2;
    case 'linear':
    default:
      return c;
  }
}

/**
 * Exact analytical integral of easeNormalized(u) from 0 to u.
 * Ensures piecewise speed-ramp integration is closed-form and strictly monotonic.
 */
function integrateEaseNormalized(u: number, easing: KeyframeEasing): number {
  const c = Math.max(0, Math.min(1, u));
  switch (easing) {
    case 'hold':
      return 0;
    case 'ease-in':
      return (c * c * c) / 3;
    case 'ease-out':
      return c * c - (c * c * c) / 3;
    case 'ease-in-out':
      if (c <= 0.5) {
        return (2 * c * c * c) / 3;
      }
      return c - 0.5 + (2 * Math.pow(1 - c, 3)) / 3;
    case 'linear':
    default:
      return 0.5 * c * c;
  }
}

function integrateSegment(
  tStart: number,
  tEnd: number,
  a: KeyframePoint,
  b: KeyframePoint
): number {
  const span = b.sourceOffsetTicks - a.sourceOffsetTicks;
  if (span <= 0 || tEnd <= tStart) return 0;
  const v0 = clampRampSpeed(a.value);
  const v1 = clampRampSpeed(b.value);
  const u0 = Math.max(0, Math.min(1, (tStart - a.sourceOffsetTicks) / span));
  const u1 = Math.max(0, Math.min(1, (tEnd - a.sourceOffsetTicks) / span));
  const baseArea = v0 * (u1 - u0);
  const easeArea = (v1 - v0) * (integrateEaseNormalized(u1, a.easing) - integrateEaseNormalized(u0, a.easing));
  return span * (baseArea + easeArea);
}

/**
 * Evaluates instantaneous playback speed at `localTicks` (relative to clip timeline start).
 */
export function evaluateSpeedAtLocalTicks(
  points: readonly KeyframePoint[] | undefined,
  staticSpeed: number,
  localTicks: Ticks
): number {
  const fallback = clampRampSpeed(staticSpeed);
  if (!points || points.length === 0) return fallback;
  const first = points[0]!;
  if (localTicks <= first.sourceOffsetTicks) return clampRampSpeed(first.value);
  const last = points[points.length - 1]!;
  if (localTicks >= last.sourceOffsetTicks) return clampRampSpeed(last.value);

  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i]!;
    const b = points[i + 1]!;
    if (localTicks >= a.sourceOffsetTicks && localTicks <= b.sourceOffsetTicks) {
      const span = b.sourceOffsetTicks - a.sourceOffsetTicks;
      if (span <= 0) return clampRampSpeed(b.value);
      const u = (localTicks - a.sourceOffsetTicks) / span;
      const eased = easeNormalized(u, a.easing);
      return clampRampSpeed(a.value + (b.value - a.value) * eased);
    }
  }
  return clampRampSpeed(last.value);
}

/**
 * Integrates speed(t) over [0, localTicks] using exact piecewise-analytical integrals.
 * Returns integer source ticks consumed since timeline offset 0.
 */
export function integrateSpeedCurveFromZero(
  points: readonly KeyframePoint[] | undefined,
  staticSpeed: number,
  localTicks: Ticks
): Ticks {
  if (localTicks <= 0) return 0;
  const fallback = clampRampSpeed(staticSpeed);
  if (!points || points.length === 0) {
    return Math.round(localTicks * fallback);
  }

  let acc = 0;
  const first = points[0]!;
  if (localTicks <= first.sourceOffsetTicks) {
    return Math.round(localTicks * clampRampSpeed(first.value));
  }
  if (first.sourceOffsetTicks > 0) {
    acc += first.sourceOffsetTicks * clampRampSpeed(first.value);
  }

  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i]!;
    const b = points[i + 1]!;
    if (localTicks <= a.sourceOffsetTicks) break;
    const segStart = Math.max(0, a.sourceOffsetTicks);
    const segEnd = Math.min(localTicks, b.sourceOffsetTicks);
    if (segEnd > segStart) {
      acc += integrateSegment(segStart, segEnd, a, b);
    }
  }

  const last = points[points.length - 1]!;
  if (localTicks > last.sourceOffsetTicks) {
    acc += (localTicks - Math.max(0, last.sourceOffsetTicks)) * clampRampSpeed(last.value);
  }

  return Math.max(0, Math.round(acc));
}

export function buildSpeedRampPresetPoints(
  preset: SpeedRampPresetId,
  durationTicks: Ticks,
  fps: RationalFps
): readonly KeyframePoint[] {
  const dur = Math.max(1, durationTicks);
  const snap = (frac: number): Ticks =>
    Math.max(0, Math.min(dur, snapTicksToFrame(Math.round(dur * frac), fps)));

  switch (preset) {
    case 'montage-speed-in':
      return [
        { sourceOffsetTicks: 0, value: 3.0, easing: 'ease-out' },
        { sourceOffsetTicks: snap(0.35), value: 1.0, easing: 'linear' },
        { sourceOffsetTicks: dur, value: 1.0, easing: 'linear' },
      ];
    case 'hero-slow-down':
      return [
        { sourceOffsetTicks: 0, value: 1.75, easing: 'ease-in-out' },
        { sourceOffsetTicks: snap(0.25), value: 0.35, easing: 'linear' },
        { sourceOffsetTicks: snap(0.75), value: 0.35, easing: 'ease-in-out' },
        { sourceOffsetTicks: dur, value: 1.5, easing: 'linear' },
      ];
    case 'jump-ramp':
      return [
        { sourceOffsetTicks: 0, value: 1.0, easing: 'ease-in-out' },
        { sourceOffsetTicks: snap(0.25), value: 3.5, easing: 'linear' },
        { sourceOffsetTicks: snap(0.75), value: 3.5, easing: 'ease-in-out' },
        { sourceOffsetTicks: dur, value: 1.0, easing: 'linear' },
      ];
  }
}
