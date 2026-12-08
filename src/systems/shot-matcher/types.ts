export interface RawFrameBuffer {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8ClampedArray;
}

export interface NormalizedRect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export interface LabStats {
  readonly p05L: number;
  readonly p20L: number;
  readonly p50L: number;
  readonly p80L: number;
  readonly p95L: number;
  readonly meanL: number;
  readonly stdL: number;
  readonly meanA: number;
  readonly meanB: number;
  readonly shadowA: number;
  readonly shadowB: number;
  readonly highA: number;
  readonly highB: number;
  readonly meanChroma: number;
  readonly meanLinY: number;
}

export interface AnalysisMetrics {
  readonly exposureDiffEv: number;
  readonly contrastDiffPct: number;
  readonly saturationDiffPct: number;
  readonly tempDiffK: number;
  readonly tintDiff: number;
  readonly balanceLabel: string;
  readonly matchScore: number;
}

export type SampleWindowMode = 'last-frame' | 'last-3s' | 'full-clip';
export type RoiMode = 'full' | 'subject' | 'background';
