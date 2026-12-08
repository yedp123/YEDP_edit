import {
  AnimatablePropertyKey,
  ClipKeyframeMap,
  ClipParams,
  ClipTitleParams,
  KeyframeEasing,
  KeyframePoint,
  Ticks,
  TimelineClip,
  computeClipSourceSpanTicks,
  evaluateSpeedAtLocalTicks,
} from '../../contracts';

export function cloneClipTitle(title: ClipTitleParams | undefined): ClipTitleParams | undefined {
  if (!title) return undefined;
  return {
    ...title,
    outline: { ...title.outline },
    shadow: { ...title.shadow },
    glow: { ...title.glow },
    backgroundBox: { ...title.backgroundBox },
  };
}

export function cloneClipKeyframes(
  keyframes: ClipKeyframeMap | undefined,
  offsetDeltaTicks = 0
): ClipKeyframeMap | undefined {
  if (!keyframes) return undefined;
  const next: ClipKeyframeMap = {};
  let hasAny = false;
  for (const [k, arr] of Object.entries(keyframes)) {
    if (!arr || arr.length === 0) continue;
    hasAny = true;
    next[k as AnimatablePropertyKey] = arr.map((pt) => ({
      ...pt,
      sourceOffsetTicks: Math.max(0, pt.sourceOffsetTicks + offsetDeltaTicks),
    }));
  }
  return hasAny ? next : undefined;
}

export function shiftMasksPathKeyframes(
  params: ClipParams,
  offsetDeltaTicks: Ticks
): ClipParams {
  if (!offsetDeltaTicks || !params.masks || params.masks.length === 0) return params;
  return {
    ...params,
    masks: params.masks.map((m) =>
      m.pathKeyframes && m.pathKeyframes.length > 0
        ? {
            ...m,
            pathKeyframes: m.pathKeyframes.map((kf) => ({
              ...kf,
              sourceOffsetTicks: Math.max(0, kf.sourceOffsetTicks + offsetDeltaTicks),
            })),
          }
        : m
    ),
  };
}

export function splitClipKeyframesForHalf(
  keyframes: ClipKeyframeMap | undefined,
  staticSpeed: number,
  leftDuration: Ticks,
  side: 'left' | 'right',
  rightKfShiftTicks: Ticks
): ClipKeyframeMap | undefined {
  if (!keyframes) return undefined;
  const base = cloneClipKeyframes(keyframes, side === 'left' ? 0 : rightKfShiftTicks);
  const speedPts = keyframes.speed;
  if (!base || !speedPts || speedPts.length === 0) return base;

  const splitVal = evaluateSpeedAtLocalTicks(speedPts, staticSpeed, leftDuration);
  let activeEasing: KeyframeEasing = 'linear';
  for (let i = 0; i < speedPts.length - 1; i++) {
    if (leftDuration >= speedPts[i]!.sourceOffsetTicks && leftDuration <= speedPts[i + 1]!.sourceOffsetTicks) {
      activeEasing = speedPts[i]!.easing;
      break;
    }
  }

  const nextSpeed: KeyframePoint[] =
    side === 'left'
      ? [
          ...speedPts.filter((p) => p.sourceOffsetTicks < leftDuration),
          { sourceOffsetTicks: leftDuration, value: splitVal, easing: 'linear' },
        ]
      : [
          { sourceOffsetTicks: 0, value: splitVal, easing: activeEasing },
          ...speedPts
            .filter((p) => p.sourceOffsetTicks > leftDuration)
            .map((p) => ({ ...p, sourceOffsetTicks: p.sourceOffsetTicks - leftDuration })),
        ];

  return { ...base, speed: nextSpeed };
}

export function sliceSpeedRampKeyframesForSegment(
  keyframes: ClipKeyframeMap | undefined,
  staticSpeed: number,
  segOffsetStart: Ticks,
  segOffsetEnd: Ticks
): ClipKeyframeMap | undefined {
  if (!keyframes?.speed || keyframes.speed.length === 0) return keyframes;
  const speedPts = keyframes.speed;
  const startVal = evaluateSpeedAtLocalTicks(speedPts, staticSpeed, segOffsetStart);
  const endVal = evaluateSpeedAtLocalTicks(speedPts, staticSpeed, segOffsetEnd);
  let startEasing: KeyframeEasing = 'linear';
  for (let i = 0; i < speedPts.length - 1; i++) {
    if (
      segOffsetStart >= speedPts[i]!.sourceOffsetTicks &&
      segOffsetStart <= speedPts[i + 1]!.sourceOffsetTicks
    ) {
      startEasing = speedPts[i]!.easing;
      break;
    }
  }
  const inner = speedPts
    .filter((p) => p.sourceOffsetTicks > segOffsetStart && p.sourceOffsetTicks < segOffsetEnd)
    .map((p) => ({ ...p, sourceOffsetTicks: p.sourceOffsetTicks - segOffsetStart }));
  const nextSpeed: KeyframePoint[] = [
    { sourceOffsetTicks: 0, value: startVal, easing: startEasing },
    ...inner,
    { sourceOffsetTicks: Math.max(0, segOffsetEnd - segOffsetStart), value: endVal, easing: 'linear' },
  ];
  return { ...keyframes, speed: nextSpeed };
}

export function trimSpeedRampKeyframesIn(
  keyframes: ClipKeyframeMap | undefined,
  staticSpeed: number,
  deltaTicks: Ticks
): ClipKeyframeMap | undefined {
  if (!keyframes?.speed || keyframes.speed.length === 0 || deltaTicks === 0) {
    return keyframes;
  }
  const speedPts = keyframes.speed;
  if (deltaTicks > 0) {
    const startVal = evaluateSpeedAtLocalTicks(speedPts, staticSpeed, deltaTicks);
    let activeEasing: KeyframeEasing = 'linear';
    for (let i = 0; i < speedPts.length - 1; i++) {
      if (deltaTicks >= speedPts[i]!.sourceOffsetTicks && deltaTicks <= speedPts[i + 1]!.sourceOffsetTicks) {
        activeEasing = speedPts[i]!.easing;
        break;
      }
    }
    const nextSpeed: KeyframePoint[] = [
      { sourceOffsetTicks: 0, value: startVal, easing: activeEasing },
      ...speedPts
        .filter((p) => p.sourceOffsetTicks > deltaTicks)
        .map((p) => ({ ...p, sourceOffsetTicks: p.sourceOffsetTicks - deltaTicks })),
    ];
    return { ...keyframes, speed: nextSpeed };
  }
  const shift = -deltaTicks;
  return {
    ...keyframes,
    speed: speedPts.map((p) => ({ ...p, sourceOffsetTicks: p.sourceOffsetTicks + shift })),
  };
}

/**
 * Computes exact `sourceInTicks` for both halves when splitting a clip at `leftDuration`
 * timeline ticks into the clip, accounting for `speed`, `keyframes.speed`, `reversed`, and `freezeFrame`/`title`.
 */
export function computeSplitSourceInTicks(
  clip: Pick<TimelineClip, 'sourceInTicks' | 'durationTicks' | 'params' | 'title' | 'keyframes'>,
  leftDuration: Ticks,
  rightDuration: Ticks
): {
  readonly leftSourceIn: Ticks;
  readonly rightSourceIn: Ticks;
  readonly rightKfShiftTicks: Ticks;
} {
  const isFreeze = Boolean(clip.params.freezeFrame) || Boolean(clip.title);
  if (isFreeze) {
    // Freeze/title clips keep sourceInTicks fixed; shift right-half keyframes back by -leftDuration!
    return {
      leftSourceIn: clip.sourceInTicks,
      rightSourceIn: clip.sourceInTicks,
      rightKfShiftTicks: -leftDuration,
    };
  }
  if (clip.keyframes?.speed && clip.keyframes.speed.length > 0) {
    const leftConsumed = computeClipSourceSpanTicks(clip, leftDuration);
    const totalConsumed = computeClipSourceSpanTicks(clip, clip.durationTicks);
    if (clip.params.reversed) {
      return {
        leftSourceIn: clip.sourceInTicks + Math.max(0, totalConsumed - leftConsumed),
        rightSourceIn: clip.sourceInTicks,
        rightKfShiftTicks: 0,
      };
    }
    return {
      leftSourceIn: clip.sourceInTicks,
      rightSourceIn: clip.sourceInTicks + leftConsumed,
      rightKfShiftTicks: 0,
    };
  }
  const speed = clip.params.speed > 0 ? clip.params.speed : 1;
  if (clip.params.reversed) {
    // Reversed clip plays [sourceOut -> sourceIn]. Left half plays [sourceOut -> mid], right plays [mid -> sourceIn].
    return {
      leftSourceIn: clip.sourceInTicks + Math.round(rightDuration * speed),
      rightSourceIn: clip.sourceInTicks,
      rightKfShiftTicks: 0,
    };
  }
  return {
    leftSourceIn: clip.sourceInTicks,
    rightSourceIn: clip.sourceInTicks + Math.round(leftDuration * speed),
    rightKfShiftTicks: 0,
  };
}
