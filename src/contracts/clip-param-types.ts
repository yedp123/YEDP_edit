import {
  ClipShotMatchParams,
  DEFAULT_GRADE,
  DEFAULT_SHOT_MATCH_PARAMS,
  GradeParams,
} from './grade-types';
import { ClipMaskLayer } from './keyframe-types';
import { Ticks } from './time';

export type BlendMode = 'normal' | 'screen' | 'multiply' | 'overlay';
export type SpatialConform = 'none' | 'fit' | 'fill';
export type MaskShape = 'none' | 'rectangle' | 'ellipse' | 'polygon' | 'lasso';

export interface ClipTransform {
  readonly positionX: number;
  readonly positionY: number;
  readonly scaleX: number;
  readonly scaleY: number;
  readonly uniformScale: boolean;
  readonly rotationDeg: number;
  readonly spatialConform?: SpatialConform;
}

export interface ClipCrop {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

export interface MaskPoint {
  readonly x: number;
  readonly y: number;
}

export interface ClipMask {
  readonly shape: MaskShape;
  readonly centerX: number;
  readonly centerY: number;
  readonly width: number;
  readonly height: number;
  readonly feather: number;
  readonly invert: boolean;
  readonly points: readonly MaskPoint[];
  readonly closed?: boolean;
  readonly aiMattePath?: string | null;
  readonly aiMatteEnabled?: boolean;
  readonly aiMatteSourceInTicks?: Ticks;
}

export interface ClipColorKey {
  readonly enabled: boolean;
  readonly targetR: number;
  readonly targetG: number;
  readonly targetB: number;
  readonly tolerance: number;
  readonly softness: number;
  readonly invert: boolean;
}

export interface ClipAudioParams {
  readonly volumeDb: number;
  readonly pan: number;
  readonly muted: boolean;
  readonly highPassEnabled: boolean;
  readonly warmth: number;
  readonly voicePresence: number;
  readonly deEsser: number;
  readonly compression: number;
  readonly limiterEnabled: boolean;
  readonly roomAir: number;
  readonly bypassFx: boolean;
  readonly noiseReductionEnabled: boolean;
  readonly normalizeVoiceEnabled: boolean;
  readonly cleanedCachePath: string | null;
}

export interface ClipParams {
  readonly opacity: number;
  readonly blendMode: BlendMode;
  readonly speed: number;
  readonly reversed: boolean;
  readonly freezeFrame?: boolean;
  readonly transform: ClipTransform;
  readonly crop: ClipCrop;
  readonly mask: ClipMask;
  readonly masks?: readonly ClipMaskLayer[];
  readonly colorKey: ClipColorKey;
  readonly audio: ClipAudioParams;
  readonly grade: GradeParams;
  readonly shotMatch: ClipShotMatchParams;
}

export const DEFAULT_TRANSFORM: ClipTransform = Object.freeze({
  positionX: 0,
  positionY: 0,
  scaleX: 100,
  scaleY: 100,
  uniformScale: false,
  rotationDeg: 0,
  spatialConform: 'none',
});

export const DEFAULT_CROP: ClipCrop = Object.freeze({
  left: 0,
  top: 0,
  right: 0,
  bottom: 0,
});

export const DEFAULT_MASK: ClipMask = Object.freeze({
  shape: 'none',
  centerX: 0.5,
  centerY: 0.5,
  width: 0.5,
  height: 0.5,
  feather: 0,
  invert: false,
  points: Object.freeze([]),
  closed: false,
  aiMattePath: null,
  aiMatteEnabled: false,
});

export const DEFAULT_COLOR_KEY: ClipColorKey = Object.freeze({
  enabled: false,
  targetR: 0,
  targetG: 177,
  targetB: 64,
  tolerance: 25,
  softness: 15,
  invert: false,
});

export const DEFAULT_AUDIO_PARAMS: ClipAudioParams = Object.freeze({
  volumeDb: 0,
  pan: 0,
  muted: false,
  highPassEnabled: false,
  warmth: 0,
  voicePresence: 0,
  deEsser: 0,
  compression: 0,
  limiterEnabled: true,
  roomAir: 0,
  bypassFx: false,
  noiseReductionEnabled: false,
  normalizeVoiceEnabled: false,
  cleanedCachePath: null,
});

export function createDefaultClipParams(): ClipParams {
  return {
    opacity: 100,
    blendMode: 'normal',
    speed: 1,
    reversed: false,
    freezeFrame: false,
    transform: { ...DEFAULT_TRANSFORM },
    crop: { ...DEFAULT_CROP },
    mask: { ...DEFAULT_MASK, points: [] },
    colorKey: { ...DEFAULT_COLOR_KEY },
    audio: { ...DEFAULT_AUDIO_PARAMS },
    grade: { ...DEFAULT_GRADE },
    shotMatch: { ...DEFAULT_SHOT_MATCH_PARAMS },
  };
}
