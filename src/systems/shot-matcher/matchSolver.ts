import { DEFAULT_GRADE, GradeParams } from '../../contracts';
import { gradeRgbPixel, linearRgbToOklab, srgbToLinear } from '../color-grade';
import { computeStatsFromBuffers } from './frameStats';
import { LabStats, NormalizedRect, RawFrameBuffer } from './types';

interface MutableGrade {
  exposure: number;
  contrast: number;
  highlights: number;
  shadows: number;
  blacks: number;
  saturation: number;
  temperature: number;
  tint: number;
  shadowTemp: number;
  shadowTint: number;
  highlightTemp: number;
  highlightTint: number;
  strength: number;
}

const PARAM_DEFS: readonly {
  readonly key: keyof Omit<MutableGrade, 'strength'>;
  readonly min: number;
  readonly max: number;
  readonly step: number;
}[] = [
  { key: 'exposure', min: -1.8, max: 1.8, step: 0.2 },
  { key: 'contrast', min: -75, max: 75, step: 12 },
  { key: 'shadows', min: -80, max: 80, step: 14 },
  { key: 'highlights', min: -80, max: 80, step: 14 },
  { key: 'blacks', min: -65, max: 65, step: 10 },
  { key: 'temperature', min: -90, max: 90, step: 12 },
  { key: 'tint', min: -90, max: 90, step: 12 },
  { key: 'saturation', min: -80, max: 80, step: 12 },
  { key: 'shadowTemp', min: -65, max: 65, step: 10 },
  { key: 'shadowTint', min: -65, max: 65, step: 10 },
  { key: 'highlightTemp', min: -65, max: 65, step: 10 },
  { key: 'highlightTint', min: -65, max: 65, step: 10 },
];

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function extractSampleCloud(
  frames: readonly RawFrameBuffer[],
  roi?: NormalizedRect | null
): [number, number, number][] {
  const samples: [number, number, number][] = [];
  for (const img of frames) {
    const { width, height, data } = img;
    if (width <= 0 || height <= 0 || data.length < width * height * 4) continue;
    const x0 = roi ? Math.max(0, Math.floor(roi.x * width)) : 0;
    const y0 = roi ? Math.max(0, Math.floor(roi.y * height)) : 0;
    const x1 = roi ? Math.min(width, Math.ceil((roi.x + roi.w) * width)) : width;
    const y1 = roi ? Math.min(height, Math.ceil((roi.y + roi.h) * height)) : height;
    const stepX = Math.max(1, Math.floor((x1 - x0) / 42));
    const stepY = Math.max(1, Math.floor((y1 - y0) / 28));
    for (let y = y0; y < y1; y += stepY) {
      for (let x = x0; x < x1; x += stepX) {
        const idx = (y * width + x) * 4;
        samples.push([(data[idx] ?? 0) / 255, (data[idx + 1] ?? 0) / 255, (data[idx + 2] ?? 0) / 255]);
      }
    }
  }
  return samples;
}

function evaluateCandidateLoss(
  samples: readonly [number, number, number][],
  lBuf: Float32Array,
  p: GradeParams,
  refStats: LabStats
): number {
  let sumL = 0;
  let sumA = 0;
  let sumB = 0;
  let sumC = 0;
  let shW = 0.0001;
  let shA = 0;
  let shB = 0;
  let hiW = 0.0001;
  let hiA = 0;
  let hiB = 0;

  const n = samples.length;
  for (let i = 0; i < n; i++) {
    const sample = samples[i]!;
    const [gr, gg, gb] = gradeRgbPixel(sample[0], sample[1], sample[2], p);
    const [L, A, B] = linearRgbToOklab(srgbToLinear(gr), srgbToLinear(gg), srgbToLinear(gb));
    lBuf[i] = L;
    sumL += L;
    sumA += A;
    sumB += B;
    sumC += Math.hypot(A, B);

    if (L > 0.03 && L < 0.45) {
      const w = 1.0 - L / 0.45;
      shA += A * w;
      shB += B * w;
      shW += w;
    }
    if (L > 0.55) {
      const w = (L - 0.55) / 0.45;
      hiA += A * w;
      hiB += B * w;
      hiW += w;
    }
  }

  const sorted = Float32Array.from(lBuf).sort();
  const q = (f: number): number => sorted[Math.min(n - 1, Math.floor(f * (n - 1)))] ?? 0.5;

  const lLoss =
    (q(0.05) - refStats.p05L) ** 2 * 1.3 +
    (q(0.20) - refStats.p20L) ** 2 * 1.8 +
    (q(0.50) - refStats.p50L) ** 2 * 2.5 +
    (q(0.80) - refStats.p80L) ** 2 * 1.8 +
    (q(0.95) - refStats.p95L) ** 2 * 1.3 +
    (sumL / n - refStats.meanL) ** 2 * 2.0;

  const wbLoss =
    ((sumA / n - refStats.meanA) ** 2 + (sumB / n - refStats.meanB) ** 2) * 18.0 +
    ((shA / shW - refStats.shadowA) ** 2 + (shB / shW - refStats.shadowB) ** 2) * 5.0 +
    ((hiA / hiW - refStats.highA) ** 2 + (hiB / hiW - refStats.highB) ** 2) * 5.0;

  const satLoss = (sumC / n - refStats.meanChroma) ** 2 * 14.0;

  const reg =
    (p.exposure / 2.0) ** 2 * 0.0004 +
    (p.contrast / 100) ** 2 * 0.0005 +
    (p.highlights / 100) ** 2 * 0.0008 +
    (p.shadows / 100) ** 2 * 0.0008 +
    (p.blacks / 100) ** 2 * 0.001 +
    (p.shadowTemp / 100) ** 2 * 0.0015 +
    (p.shadowTint / 100) ** 2 * 0.0015 +
    (p.highlightTemp / 100) ** 2 * 0.0015 +
    (p.highlightTint / 100) ** 2 * 0.0015;

  return lLoss + wbLoss + satLoss + reg;
}

/**
 * Solves for human-editable GradeParams that transform Target to match Reference
 * using analytical OKLab initialization + multi-scale coordinate pattern search.
 */
export function solveAutoMatch(
  refFrames: readonly RawFrameBuffer[],
  tgtFrames: readonly RawFrameBuffer[],
  refRoi?: NormalizedRect | null,
  tgtRoi?: NormalizedRect | null
): GradeParams {
  const refStats = computeStatsFromBuffers(refFrames, refRoi);
  const initTgtStats = computeStatsFromBuffers(tgtFrames, tgtRoi);
  const samples = extractSampleCloud(tgtFrames, tgtRoi);
  if (samples.length === 0) return { ...DEFAULT_GRADE };

  const refSpan = Math.max(0.06, refStats.p80L - refStats.p20L);
  const tgtSpan = Math.max(0.06, initTgtStats.p80L - initTgtStats.p20L);
  const satRatio = Math.max(0.008, refStats.meanChroma) / Math.max(0.008, initTgtStats.meanChroma);

  const current: MutableGrade = {
    exposure: clamp(
      Math.log2(Math.max(0.008, refStats.meanLinY) / Math.max(0.008, initTgtStats.meanLinY)) * 0.85,
      -1.6,
      1.6
    ),
    contrast: clamp(Math.log2(refSpan / tgtSpan) * 60, -65, 65),
    highlights: 0,
    shadows: 0,
    blacks: 0,
    saturation: clamp((satRatio - 1.0) * 95, -75, 75),
    temperature: clamp((refStats.meanB - initTgtStats.meanB) * 950, -85, 85),
    tint: clamp((refStats.meanA - initTgtStats.meanA) * 750, -85, 85),
    shadowTemp: 0,
    shadowTint: 0,
    highlightTemp: 0,
    highlightTint: 0,
    strength: 100,
  };

  const lBuf = new Float32Array(samples.length);
  let bestLoss = evaluateCandidateLoss(samples, lBuf, current, refStats);

  for (const scale of [1.0, 0.45, 0.18, 0.07]) {
    for (let pass = 0; pass < 2; pass++) {
      for (const def of PARAM_DEFS) {
        const delta = def.step * scale;
        const orig = current[def.key];

        current[def.key] = clamp(orig + delta, def.min, def.max);
        const upLoss = evaluateCandidateLoss(samples, lBuf, current, refStats);
        if (upLoss < bestLoss) {
          bestLoss = upLoss;
          continue;
        }

        current[def.key] = clamp(orig - delta, def.min, def.max);
        const downLoss = evaluateCandidateLoss(samples, lBuf, current, refStats);
        if (downLoss < bestLoss) {
          bestLoss = downLoss;
        } else {
          current[def.key] = orig;
        }
      }
    }
  }

  return {
    exposure: Math.round(current.exposure * 100) / 100,
    contrast: Math.round(current.contrast),
    highlights: Math.round(current.highlights),
    shadows: Math.round(current.shadows),
    blacks: Math.round(current.blacks),
    saturation: Math.round(current.saturation),
    temperature: Math.round(current.temperature),
    tint: Math.round(current.tint),
    shadowTemp: Math.round(current.shadowTemp),
    shadowTint: Math.round(current.shadowTint),
    highlightTemp: Math.round(current.highlightTemp),
    highlightTint: Math.round(current.highlightTint),
    strength: 100,
  };
}
