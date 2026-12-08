import { GradeParams } from '../../contracts';
import { gradeRgbPixel, linearRgbToOklab, srgbToLinear } from '../color-grade';
import { AnalysisMetrics, LabStats, NormalizedRect, RawFrameBuffer } from './types';

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/**
 * Extracts perceptual OKLab statistics from one or more raw RGBA buffers,
 * optionally restricted to a normalized ROI rectangle. Zero DOM dependency.
 */
export function computeStatsFromBuffers(
  frames: readonly RawFrameBuffer[],
  roi?: NormalizedRect | null,
  gradeToApply?: GradeParams | null
): LabStats {
  const lValues: number[] = [];
  let sumL = 0;
  let sumL2 = 0;
  let sumA = 0;
  let sumB = 0;
  let sumChroma = 0;
  let sumLinY = 0;

  let shWeight = 0.0001;
  let shA = 0;
  let shB = 0;

  let hiWeight = 0.0001;
  let hiA = 0;
  let hiB = 0;

  let count = 0;

  for (const img of frames) {
    const { width, height, data } = img;
    if (width <= 0 || height <= 0 || data.length < width * height * 4) continue;
    const x0 = roi ? Math.max(0, Math.floor(roi.x * width)) : 0;
    const y0 = roi ? Math.max(0, Math.floor(roi.y * height)) : 0;
    const x1 = roi ? Math.min(width, Math.ceil((roi.x + roi.w) * width)) : width;
    const y1 = roi ? Math.min(height, Math.ceil((roi.y + roi.h) * height)) : height;

    const stepX = Math.max(1, Math.floor((x1 - x0) / 72));
    const stepY = Math.max(1, Math.floor((y1 - y0) / 48));

    for (let y = y0; y < y1; y += stepY) {
      for (let x = x0; x < x1; x += stepX) {
        const idx = (y * width + x) * 4;
        let sr = (data[idx] ?? 0) / 255.0;
        let sg = (data[idx + 1] ?? 0) / 255.0;
        let sb = (data[idx + 2] ?? 0) / 255.0;

        if (gradeToApply) {
          [sr, sg, sb] = gradeRgbPixel(sr, sg, sb, gradeToApply);
        }

        const lr = srgbToLinear(sr);
        const lg = srgbToLinear(sg);
        const lb = srgbToLinear(sb);
        const linY = 0.2126 * lr + 0.7152 * lg + 0.0722 * lb;

        const [L, A, B] = linearRgbToOklab(lr, lg, lb);
        const chroma = Math.hypot(A, B);

        lValues.push(L);
        sumL += L;
        sumL2 += L * L;
        sumA += A;
        sumB += B;
        sumChroma += chroma;
        sumLinY += linY;

        if (L > 0.03 && L < 0.45) {
          const w = 1.0 - L / 0.45;
          shA += A * w;
          shB += B * w;
          shWeight += w;
        }
        if (L > 0.55) {
          const w = (L - 0.55) / 0.45;
          hiA += A * w;
          hiB += B * w;
          hiWeight += w;
        }

        count++;
      }
    }
  }

  if (count === 0) {
    return {
      p05L: 0.1,
      p20L: 0.3,
      p50L: 0.5,
      p80L: 0.7,
      p95L: 0.9,
      meanL: 0.5,
      stdL: 0.18,
      meanA: 0,
      meanB: 0,
      shadowA: 0,
      shadowB: 0,
      highA: 0,
      highB: 0,
      meanChroma: 0.05,
      meanLinY: 0.18,
    };
  }

  lValues.sort((a, b) => a - b);
  const pct = (q: number): number =>
    lValues[Math.min(lValues.length - 1, Math.max(0, Math.floor(q * (lValues.length - 1))))] ?? 0.5;

  const meanL = sumL / count;
  const varianceL = Math.max(0.0001, sumL2 / count - meanL * meanL);

  return {
    p05L: pct(0.05),
    p20L: pct(0.20),
    p50L: pct(0.50),
    p80L: pct(0.80),
    p95L: pct(0.95),
    meanL,
    stdL: Math.sqrt(varianceL),
    meanA: sumA / count,
    meanB: sumB / count,
    shadowA: shA / shWeight,
    shadowB: shB / shWeight,
    highA: hiA / hiWeight,
    highB: hiB / hiWeight,
    meanChroma: sumChroma / count,
    meanLinY: sumLinY / count,
  };
}

/**
 * Computes human-readable shot difference metrics and 0..100% perceptual Match Score.
 */
export function computeAnalysisMetrics(refStats: LabStats, tgtStats: LabStats): AnalysisMetrics {
  const safeRefY = Math.max(0.004, refStats.meanLinY);
  const safeTgtY = Math.max(0.004, tgtStats.meanLinY);
  const exposureDiffEv = Math.log2(safeTgtY / safeRefY);

  const refSpread = Math.max(0.05, refStats.p95L - refStats.p05L);
  const tgtSpread = Math.max(0.05, tgtStats.p95L - tgtStats.p05L);
  const contrastDiffPct = ((tgtSpread - refSpread) / refSpread) * 100;

  const refC = Math.max(0.008, refStats.meanChroma);
  const saturationDiffPct = ((tgtStats.meanChroma - refC) / refC) * 100;

  const bDelta = tgtStats.meanB - refStats.meanB;
  const aDelta = tgtStats.meanA - refStats.meanA;
  const tempDiffK = Math.round(bDelta * 26000);
  const tintDiff = Math.round(aDelta * 1200);

  const parts: string[] = [];
  if (bDelta < -0.0045) parts.push('Cooler');
  else if (bDelta > 0.0045) parts.push('Warmer');

  if (aDelta > 0.0045) parts.push('Magenta');
  else if (aDelta < -0.0045) parts.push('Green');

  const balanceLabel = parts.length > 0 ? parts.join(' · ') : 'Matched';

  const lErr =
    Math.abs(refStats.p20L - tgtStats.p20L) +
    Math.abs(refStats.p50L - tgtStats.p50L) * 1.5 +
    Math.abs(refStats.p80L - tgtStats.p80L);
  const cErr =
    Math.hypot(refStats.meanA - tgtStats.meanA, refStats.meanB - tgtStats.meanB) * 6.0 +
    Math.abs(refStats.meanChroma - tgtStats.meanChroma) * 3.5;
  const rawScore = 100 * Math.exp(-2.2 * (lErr + cErr));
  const matchScore = Math.round(clamp(rawScore, 0, 100));

  return {
    exposureDiffEv: Math.round(exposureDiffEv * 100) / 100,
    contrastDiffPct: Math.round(contrastDiffPct),
    saturationDiffPct: Math.round(saturationDiffPct),
    tempDiffK,
    tintDiff,
    balanceLabel,
    matchScore,
  };
}
