/**
 * Perceptual OKLab Color Grading & Shot Matcher Contracts
 *
 * Compatible with YEDP Edit's WebGL2 shader, CPU pixel evaluator, and 33x33x33 .cube LUT generator.
 * `strength` (0..100) enables 0ms real-time interpolation between neutral DEFAULT_GRADE (0%) and full grade (100%).
 */

export interface GradeParams {
  /** Exposure offset in EV (-2.0 to +2.0) */
  readonly exposure: number;
  /** Perceptual contrast (-100 to +100) */
  readonly contrast: number;
  /** Highlight recovery / boost (-100 to +100) */
  readonly highlights: number;
  /** Shadow lift / deepen (-100 to +100) */
  readonly shadows: number;
  /** Black point offset (-100 to +100) */
  readonly blacks: number;
  /** OKLab chroma saturation (-100 to +100) */
  readonly saturation: number;
  /** White balance cool <-> warm (-100 to +100) */
  readonly temperature: number;
  /** White balance green <-> magenta (-100 to +100) */
  readonly tint: number;
  /** Split-tone shadow warm/cool drift fix (-100 to +100) */
  readonly shadowTemp: number;
  /** Split-tone shadow green/magenta drift fix (-100 to +100) */
  readonly shadowTint: number;
  /** Split-tone highlight warm/cool drift fix (-100 to +100) */
  readonly highlightTemp: number;
  /** Split-tone highlight green/magenta drift fix (-100 to +100) */
  readonly highlightTint: number;
  /** Overall grade / Shot Match blend strength (0..100, where 0 = identity, 100 = full grade) */
  readonly strength: number;
  /** Organic film grain amount (0..100) */
  readonly grainAmount?: number;
  /** Organic film grain cell size (25..100, default 50) */
  readonly grainSize?: number;
  /** Warm highlight halation glow (0..100) */
  readonly halation?: number;
  /** Rolling temporal luma deflicker stabilization (0..100) */
  readonly deflicker?: number;
  /** Optional imported .cube 3D LUT file path (stored in AI_Media/LUTs/) */
  readonly lutPath?: string | null;
  /** Display name for the imported .cube LUT */
  readonly lutName?: string | null;
  /** Imported LUT blend intensity (0..100, default 100) */
  readonly lutIntensity?: number;
}

export const DEFAULT_GRADE: GradeParams = Object.freeze({
  exposure: 0,
  contrast: 0,
  highlights: 0,
  shadows: 0,
  blacks: 0,
  saturation: 0,
  temperature: 0,
  tint: 0,
  shadowTemp: 0,
  shadowTint: 0,
  highlightTemp: 0,
  highlightTint: 0,
  strength: 100,
  grainAmount: 0,
  grainSize: 50,
  halation: 0,
  deflicker: 0,
  lutPath: null,
  lutName: null,
  lutIntensity: 100,
});

export interface ClipShotMatchParams {
  readonly referenceAssetId: string | null;
  readonly referenceClipId: string | null;
  readonly matchScore: number | null;
}

export const DEFAULT_SHOT_MATCH_PARAMS: ClipShotMatchParams = Object.freeze({
  referenceAssetId: null,
  referenceClipId: null,
  matchScore: null,
});
