/**
 * Keyframe Animation & Multi-Mask Stack Contracts
 *
 * Pure data types for property keyframe animation and animated multi-mask layers.
 */

import { Ticks } from './time';

export type KeyframeEasing = 'linear' | 'ease-in-out' | 'ease-in' | 'ease-out' | 'hold';

export type AnimatablePropertyKey =
  | 'opacity'
  | 'transform.positionX'
  | 'transform.positionY'
  | 'transform.scaleX'
  | 'transform.scaleY'
  | 'transform.rotationDeg'
  | 'crop.left'
  | 'crop.top'
  | 'crop.right'
  | 'crop.bottom'
  | 'audio.volumeDb'
  | 'grade.exposure'
  | 'grade.contrast'
  | 'grade.saturation'
  | 'grade.temperature'
  | 'speed';

export interface KeyframePoint {
  readonly sourceOffsetTicks: Ticks;
  readonly value: number;
  readonly easing: KeyframeEasing;
}

export type ClipKeyframeMap = Partial<Record<AnimatablePropertyKey, readonly KeyframePoint[]>>;

export type MaskBlendOp = 'add' | 'subtract' | 'intersect';

export interface MaskPathPoint {
  readonly x: number;
  readonly y: number;
}

export interface MaskPathKeyframe {
  readonly sourceOffsetTicks: Ticks;
  readonly centerX: number;
  readonly centerY: number;
  readonly width: number;
  readonly height: number;
  readonly points: readonly MaskPathPoint[];
  readonly easing: KeyframeEasing;
}

export interface ClipMaskLayer {
  readonly id: string;
  readonly name: string;
  readonly enabled: boolean;
  readonly mode: MaskBlendOp;
  readonly shape: 'none' | 'rectangle' | 'ellipse' | 'polygon' | 'lasso';
  readonly centerX: number;
  readonly centerY: number;
  readonly width: number;
  readonly height: number;
  readonly feather: number;
  readonly opacity: number; // 0..100
  readonly invert: boolean;
  readonly points: readonly MaskPathPoint[];
  readonly closed?: boolean;
  readonly pathKeyframes?: readonly MaskPathKeyframe[];
}
