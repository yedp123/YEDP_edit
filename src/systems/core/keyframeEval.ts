import {
  AnimatablePropertyKey,
  ClipParams,
  KeyframeEasing,
  KeyframePoint,
  RationalFps,
  Ticks,
  TimelineClip,
  computeClipSourceSpanTicks,
  computeClipSourceTicks,
  snapTicksToFrame,
  ticksPerFrame,
} from '../../contracts';
import { evaluateMaskLayerAtTime } from './maskEvalHelpers';
export {
  evaluateMaskLayerAtTime,
  getEffectiveClipMasks,
  legacyMaskToLayer,
  patchMaskInStack,
} from './maskEvalHelpers';

export function computeClipKeyframeTimeTicks(
  clip: Pick<TimelineClip, 'sourceInTicks' | 'timelineStartTicks' | 'durationTicks' | 'params' | 'keyframes'>,
  playheadTicks: Ticks
): Ticks {
  if (!clip.params.freezeFrame && clip.keyframes?.speed && clip.keyframes.speed.length > 0) {
    return computeClipSourceTicks(clip, playheadTicks);
  }
  const elapsed = Math.max(0, playheadTicks - clip.timelineStartTicks);
  const speed = clip.params.freezeFrame ? 1 : clip.params.speed > 0 ? clip.params.speed : 1;
  if (clip.params.reversed && !clip.params.freezeFrame) {
    const sourceOut = clip.sourceInTicks + Math.round(clip.durationTicks * speed);
    return Math.max(0, sourceOut - Math.round(elapsed * speed));
  }
  return clip.sourceInTicks + Math.round(elapsed * speed);
}

export function computeSnappedClipKeyframeOffset(
  clip: Pick<TimelineClip, 'sourceInTicks' | 'timelineStartTicks' | 'durationTicks' | 'params' | 'keyframes'>,
  playheadTicks: Ticks,
  fps: RationalFps,
  property?: AnimatablePropertyKey
): Ticks {
  const clampedPlayhead = Math.max(
    clip.timelineStartTicks,
    Math.min(clip.timelineStartTicks + clip.durationTicks, playheadTicks)
  );
  const localTicks = snapTicksToFrame(clampedPlayhead - clip.timelineStartTicks, fps);
  if (property === 'speed') {
    return localTicks;
  }
  if (!clip.params.freezeFrame && clip.keyframes?.speed && clip.keyframes.speed.length > 0) {
    return computeClipSourceTicks(clip, clip.timelineStartTicks + localTicks);
  }
  const speed = clip.params.freezeFrame ? 1 : clip.params.speed > 0 ? clip.params.speed : 1;
  if (clip.params.reversed && !clip.params.freezeFrame) {
    const sourceOut = clip.sourceInTicks + Math.round(clip.durationTicks * speed);
    return Math.max(0, sourceOut - Math.round(localTicks * speed));
  }
  return clip.sourceInTicks + Math.round(localTicks * speed);
}

export function getKeyframeMatchToleranceTicks(
  clip: Pick<TimelineClip, 'params'>,
  fps: RationalFps
): Ticks {
  const speed = clip.params.freezeFrame ? 1 : clip.params.speed > 0 ? clip.params.speed : 1;
  return Math.max(1, Math.round((ticksPerFrame(fps) * speed) / 2));
}

export function invertClipSourceSpanToLocalTicks(
  clip: Pick<TimelineClip, 'durationTicks' | 'params' | 'keyframes'>,
  targetConsumedTicks: Ticks
): Ticks {
  const clamped = Math.max(0, targetConsumedTicks);
  if (clip.keyframes?.speed && clip.keyframes.speed.length > 0 && !clip.params.freezeFrame) {
    const totalConsumed = computeClipSourceSpanTicks(clip, clip.durationTicks);
    if (clamped >= totalConsumed) return clip.durationTicks;
    let lo = 0;
    let hi = clip.durationTicks;
    for (let i = 0; i < 42 && lo < hi; i++) {
      const mid = Math.floor((lo + hi) / 2);
      if (computeClipSourceSpanTicks(clip, mid) < clamped) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }
  const speed = clip.params.freezeFrame ? 1 : clip.params.speed > 0 ? clip.params.speed : 1;
  return Math.round(clamped / speed);
}

export function keyframeTimeToTimelineTicks(
  clip: Pick<TimelineClip, 'sourceInTicks' | 'timelineStartTicks' | 'durationTicks' | 'params' | 'keyframes'>,
  sourceOffsetTicks: Ticks,
  property?: AnimatablePropertyKey
): Ticks {
  if (property === 'speed') {
    return clip.timelineStartTicks + sourceOffsetTicks;
  }
  if (!clip.params.freezeFrame && clip.keyframes?.speed && clip.keyframes.speed.length > 0) {
    const totalConsumed = computeClipSourceSpanTicks(clip, clip.durationTicks);
    const targetConsumed = clip.params.reversed
      ? clip.sourceInTicks + totalConsumed - sourceOffsetTicks
      : sourceOffsetTicks - clip.sourceInTicks;
    return clip.timelineStartTicks + invertClipSourceSpanToLocalTicks(clip, targetConsumed);
  }
  const speed = clip.params.freezeFrame ? 1 : clip.params.speed > 0 ? clip.params.speed : 1;
  if (clip.params.reversed && !clip.params.freezeFrame) {
    const sourceOut = clip.sourceInTicks + Math.round(clip.durationTicks * speed);
    return clip.timelineStartTicks + Math.round((sourceOut - sourceOffsetTicks) / speed);
  }
  return clip.timelineStartTicks + Math.round((sourceOffsetTicks - clip.sourceInTicks) / speed);
}

export function applyEasing(t: number, easing: KeyframeEasing): number {
  const clamped = Math.max(0, Math.min(1, t));
  switch (easing) {
    case 'hold':
      return 0;
    case 'ease-in':
      return clamped * clamped;
    case 'ease-out':
      return 1 - (1 - clamped) * (1 - clamped);
    case 'ease-in-out':
      return clamped < 0.5
        ? 2 * clamped * clamped
        : 1 - Math.pow(-2 * clamped + 2, 2) / 2;
    case 'linear':
    default:
      return clamped;
  }
}

export function evaluateKeyframeSeries(
  points: readonly KeyframePoint[] | undefined,
  timeTicks: Ticks,
  staticValue: number
): number {
  if (!points || points.length === 0) return staticValue;
  const first = points[0]!;
  if (timeTicks <= first.sourceOffsetTicks) return first.value;
  const last = points[points.length - 1]!;
  if (timeTicks >= last.sourceOffsetTicks) return last.value;

  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i]!;
    const b = points[i + 1]!;
    if (timeTicks >= a.sourceOffsetTicks && timeTicks <= b.sourceOffsetTicks) {
      const span = b.sourceOffsetTicks - a.sourceOffsetTicks;
      if (span <= 0) return b.value;
      const rawT = (timeTicks - a.sourceOffsetTicks) / span;
      const eased = applyEasing(rawT, a.easing);
      return a.value + (b.value - a.value) * eased;
    }
  }
  return last.value;
}

export function getClipStaticPropertyValue(
  params: ClipParams,
  prop: AnimatablePropertyKey
): number {
  switch (prop) {
    case 'opacity':
      return params.opacity;
    case 'transform.positionX':
      return params.transform.positionX;
    case 'transform.positionY':
      return params.transform.positionY;
    case 'transform.scaleX':
      return params.transform.scaleX;
    case 'transform.scaleY':
      return params.transform.scaleY;
    case 'transform.rotationDeg':
      return params.transform.rotationDeg;
    case 'crop.left':
      return params.crop.left;
    case 'speed':
      return params.speed;
    case 'crop.top':
      return params.crop.top;
    case 'crop.right':
      return params.crop.right;
    case 'crop.bottom':
      return params.crop.bottom;
    case 'audio.volumeDb':
      return params.audio.volumeDb;
    case 'grade.exposure':
      return params.grade.exposure;
    case 'grade.contrast':
      return params.grade.contrast;
    case 'grade.saturation':
      return params.grade.saturation;
    case 'grade.temperature':
      return params.grade.temperature;
  }
}

export function evaluateClipParamsAtTicks(
  clip: TimelineClip,
  playheadTicks: Ticks
): ClipParams {
  const kf = clip.keyframes;
  const hasKf = Boolean(kf && Object.values(kf).some((arr) => arr && arr.length > 0));
  const hasMaskKf = Boolean(
    clip.params.masks?.some((m) => m.pathKeyframes && m.pathKeyframes.length > 0)
  );
  if (!hasKf && !hasMaskKf) return clip.params;

  const timeTicks = computeClipKeyframeTimeTicks(clip, playheadTicks);
  const p = clip.params;
  const ev = (prop: AnimatablePropertyKey): number =>
    evaluateKeyframeSeries(kf?.[prop], timeTicks, getClipStaticPropertyValue(p, prop));

  const nextMasks = hasMaskKf && p.masks
    ? p.masks.map((m) => evaluateMaskLayerAtTime(m, timeTicks))
    : p.masks;
  const hasScaleYKf = Boolean(kf?.['transform.scaleY']?.length);
  const hasScaleXKf = Boolean(kf?.['transform.scaleX']?.length);
  const rawScaleX = ev('transform.scaleX');
  const rawScaleY = ev('transform.scaleY');
  const nextScaleX = hasScaleXKf
    ? rawScaleX
    : hasScaleYKf && p.transform.uniformScale
      ? rawScaleY
      : p.transform.scaleX;
  const nextScaleY = hasScaleYKf
    ? rawScaleY
    : hasScaleXKf && p.transform.uniformScale
      ? rawScaleX
      : p.transform.scaleY;

  return {
    ...p,
    opacity: ev('opacity'),
    transform: {
      ...p.transform,
      positionX: ev('transform.positionX'),
      positionY: ev('transform.positionY'),
      scaleX: nextScaleX,
      scaleY: nextScaleY,
      rotationDeg: ev('transform.rotationDeg'),
    },
    crop: {
      left: ev('crop.left'),
      top: ev('crop.top'),
      right: ev('crop.right'),
      bottom: ev('crop.bottom'),
    },
    audio: {
      ...p.audio,
      volumeDb: ev('audio.volumeDb'),
    },
    grade: {
      ...p.grade,
      exposure: ev('grade.exposure'),
      contrast: ev('grade.contrast'),
      saturation: ev('grade.saturation'),
      temperature: ev('grade.temperature'),
    },
    ...(nextMasks ? { masks: nextMasks } : {}),
  };
}
