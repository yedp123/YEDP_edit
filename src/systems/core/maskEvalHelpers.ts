import {
  ClipMask,
  ClipMaskLayer,
  ClipParams,
  MaskPathKeyframe,
  MaskPathPoint,
  Ticks,
} from '../../contracts';
import { applyEasing } from './keyframeEval';

export function legacyMaskToLayer(mask: ClipMask): ClipMaskLayer {
  return {
    id: 'mask-1',
    name: 'Mask 1',
    enabled: mask.shape !== 'none',
    mode: 'add',
    shape: mask.shape,
    centerX: mask.centerX,
    centerY: mask.centerY,
    width: mask.width,
    height: mask.height,
    feather: mask.feather,
    opacity: 100,
    invert: mask.invert,
    points: mask.points,
    closed: mask.closed,
  };
}

export function getEffectiveClipMasks(params: ClipParams): readonly ClipMaskLayer[] {
  if (params.masks && params.masks.length > 0) {
    return params.masks;
  }
  if (params.mask.shape !== 'none') {
    return [legacyMaskToLayer(params.mask)];
  }
  return [];
}

export function patchMaskInStack(
  params: ClipParams,
  maskId: string,
  patch: Partial<ClipMaskLayer>
): readonly ClipMaskLayer[] {
  const masks = getEffectiveClipMasks(params);
  return masks.map((m) => (m.id === maskId ? { ...m, ...patch } : m));
}

function interpolateMaskPoints(
  a: readonly MaskPathPoint[],
  b: readonly MaskPathPoint[],
  eased: number
): readonly MaskPathPoint[] {
  if (a.length === 0 || b.length === 0) return a.length > 0 ? a : b;
  if (a.length !== b.length) return eased < 0.5 ? a : b;
  return a.map((pt, idx) => {
    const pb = b[idx]!;
    return {
      x: pt.x + (pb.x - pt.x) * eased,
      y: pt.y + (pb.y - pt.y) * eased,
    };
  });
}

export function evaluateMaskLayerAtTime(
  layer: ClipMaskLayer,
  timeTicks: Ticks
): ClipMaskLayer {
  const kfs = layer.pathKeyframes;
  if (!kfs || kfs.length === 0) return layer;

  const first = kfs[0]!;
  if (timeTicks <= first.sourceOffsetTicks) {
    return {
      ...layer,
      centerX: first.centerX,
      centerY: first.centerY,
      width: first.width,
      height: first.height,
      points: first.points.length > 0 ? first.points : layer.points,
    };
  }
  const last = kfs[kfs.length - 1]!;
  if (timeTicks >= last.sourceOffsetTicks) {
    return {
      ...layer,
      centerX: last.centerX,
      centerY: last.centerY,
      width: last.width,
      height: last.height,
      points: last.points.length > 0 ? last.points : layer.points,
    };
  }

  for (let i = 0; i < kfs.length - 1; i++) {
    const a: MaskPathKeyframe = kfs[i]!;
    const b: MaskPathKeyframe = kfs[i + 1]!;
    if (timeTicks >= a.sourceOffsetTicks && timeTicks <= b.sourceOffsetTicks) {
      const span = b.sourceOffsetTicks - a.sourceOffsetTicks;
      const rawT = span > 0 ? (timeTicks - a.sourceOffsetTicks) / span : 1;
      const eased = applyEasing(rawT, a.easing);
      return {
        ...layer,
        centerX: a.centerX + (b.centerX - a.centerX) * eased,
        centerY: a.centerY + (b.centerY - a.centerY) * eased,
        width: a.width + (b.width - a.width) * eased,
        height: a.height + (b.height - a.height) * eased,
        points: interpolateMaskPoints(a.points, b.points, eased),
      };
    }
  }
  return layer;
}
