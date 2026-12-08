/**
 * Native Text & Title Clip Contracts
 *
 * Pure data structures for timeline Title clips.
 */

export type TitleAlign = 'left' | 'center' | 'right';
export type TitleFontWeight = 400 | 600 | 700 | 900;

export const TITLE_SYNTHETIC_ASSET_ID = '__title__';

export interface TitleOutlineParams {
  readonly enabled: boolean;
  readonly color: string;
  readonly width: number; // 0..40 px (in sequence pixels)
}

export interface TitleShadowParams {
  readonly enabled: boolean;
  readonly color: string;
  readonly opacity: number; // 0..100
  readonly offsetX: number; // -100..100 px
  readonly offsetY: number; // -100..100 px
  readonly blur: number; // 0..60 px
}

export interface TitleGlowParams {
  readonly enabled: boolean;
  readonly color: string;
  readonly intensity: number; // 0..100
  readonly blur: number; // 0..80 px
}

export interface TitleBackgroundBoxParams {
  readonly enabled: boolean;
  readonly color: string;
  readonly opacity: number; // 0..100
  readonly padding: number; // 0..80 px
  readonly cornerRadius: number; // 0..60 px
}

export interface ClipTitleParams {
  readonly text: string;
  readonly fontFamily: string;
  readonly fontSize: number; // 12..400 px
  readonly fontWeight: TitleFontWeight;
  readonly italic: boolean;
  readonly align: TitleAlign;
  readonly letterSpacing: number; // -10..60 px
  readonly lineHeight: number; // 0.7..3.0 multiplier
  readonly fillColor: string;
  readonly fillOpacity: number; // 0..100
  readonly outline: TitleOutlineParams;
  readonly shadow: TitleShadowParams;
  readonly glow: TitleGlowParams;
  readonly backgroundBox: TitleBackgroundBoxParams;
}

export const DEFAULT_TITLE_PARAMS: ClipTitleParams = Object.freeze({
  text: 'Your Text Here',
  fontFamily: 'Segoe UI',
  fontSize: 84,
  fontWeight: 700,
  italic: false,
  align: 'center',
  letterSpacing: 0,
  lineHeight: 1.15,
  fillColor: '#ffffff',
  fillOpacity: 100,
  outline: Object.freeze({
    enabled: true,
    color: '#000000',
    width: 6,
  }),
  shadow: Object.freeze({
    enabled: true,
    color: '#000000',
    opacity: 65,
    offsetX: 0,
    offsetY: 6,
    blur: 14,
  }),
  glow: Object.freeze({
    enabled: false,
    color: '#4ea8ff',
    intensity: 60,
    blur: 24,
  }),
  backgroundBox: Object.freeze({
    enabled: false,
    color: '#111216',
    opacity: 75,
    padding: 24,
    cornerRadius: 14,
  }),
});

export function createDefaultTitleParams(
  patch?: Partial<ClipTitleParams>
): ClipTitleParams {
  return {
    ...DEFAULT_TITLE_PARAMS,
    ...patch,
    outline: {
      ...DEFAULT_TITLE_PARAMS.outline,
      ...(patch?.outline ?? {}),
    },
    shadow: {
      ...DEFAULT_TITLE_PARAMS.shadow,
      ...(patch?.shadow ?? {}),
    },
    glow: {
      ...DEFAULT_TITLE_PARAMS.glow,
      ...(patch?.glow ?? {}),
    },
    backgroundBox: {
      ...DEFAULT_TITLE_PARAMS.backgroundBox,
      ...(patch?.backgroundBox ?? {}),
    },
  };
}
