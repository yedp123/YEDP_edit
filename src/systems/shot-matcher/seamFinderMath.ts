import { Ticks } from '../../contracts';
import { linearRgbToOklab, srgbToLinear } from '../color-grade';
import { RawFrameBuffer } from './types';

export interface SeamSampleFrame {
  readonly timelineTicks: Ticks;
  readonly frame: RawFrameBuffer;
}

export interface SeamCandidate {
  readonly indexA: number;
  readonly indexB: number;
  readonly leftNewEndTicks: Ticks;
  readonly rightNewStartTicks: Ticks;
  readonly score: number;
  readonly distance: number;
}

export interface FrameGridSignature {
  readonly gridLab: Float32Array; // 16 * 3 = 48
  readonly lumaGrid: Float32Array; // 16 * 9 = 144
}

const GRID_COLS = 4;
const GRID_ROWS = 4;
const LUMA_W = 16;
const LUMA_H = 9;

export function computeFrameGridSignature(frame: RawFrameBuffer): FrameGridSignature {
  const { width, height, data } = frame;
  const gridLab = new Float32Array(GRID_COLS * GRID_ROWS * 3);
  const gridCount = new Float32Array(GRID_COLS * GRID_ROWS);
  const lumaGrid = new Float32Array(LUMA_W * LUMA_H);
  const lumaCount = new Float32Array(LUMA_W * LUMA_H);

  for (let y = 0; y < height; y++) {
    const gr = Math.min(GRID_ROWS - 1, Math.floor((y * GRID_ROWS) / height));
    const lr = Math.min(LUMA_H - 1, Math.floor((y * LUMA_H) / height));
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      const rLin = srgbToLinear(data[idx]! / 255);
      const gLin = srgbToLinear(data[idx + 1]! / 255);
      const bLin = srgbToLinear(data[idx + 2]! / 255);
      const [L, a, b] = linearRgbToOklab(rLin, gLin, bLin);

      const gc = Math.min(GRID_COLS - 1, Math.floor((x * GRID_COLS) / width));
      const gCell = gr * GRID_COLS + gc;
      gridLab[gCell * 3] = (gridLab[gCell * 3] ?? 0) + L;
      gridLab[gCell * 3 + 1] = (gridLab[gCell * 3 + 1] ?? 0) + a;
      gridLab[gCell * 3 + 2] = (gridLab[gCell * 3 + 2] ?? 0) + b;
      gridCount[gCell] = (gridCount[gCell] ?? 0) + 1;

      const lc = Math.min(LUMA_W - 1, Math.floor((x * LUMA_W) / width));
      const lCell = lr * LUMA_W + lc;
      lumaGrid[lCell] = (lumaGrid[lCell] ?? 0) + L;
      lumaCount[lCell] = (lumaCount[lCell] ?? 0) + 1;
    }
  }

  for (let i = 0; i < GRID_COLS * GRID_ROWS; i++) {
    const c = gridCount[i] || 1;
    gridLab[i * 3] = (gridLab[i * 3] ?? 0) / c;
    gridLab[i * 3 + 1] = (gridLab[i * 3 + 1] ?? 0) / c;
    gridLab[i * 3 + 2] = (gridLab[i * 3 + 2] ?? 0) / c;
  }
  for (let i = 0; i < LUMA_W * LUMA_H; i++) {
    lumaGrid[i] = (lumaGrid[i] ?? 0) / (lumaCount[i] || 1);
  }

  return { gridLab, lumaGrid };
}

export function scoreSeamSignatures(a: FrameGridSignature, b: FrameGridSignature): {
  readonly distance: number;
  readonly score: number;
} {
  let labErr = 0;
  const cells = GRID_COLS * GRID_ROWS;
  for (let i = 0; i < cells; i++) {
    const dL = a.gridLab[i * 3]! - b.gridLab[i * 3]!;
    const da = a.gridLab[i * 3 + 1]! - b.gridLab[i * 3 + 1]!;
    const db = a.gridLab[i * 3 + 2]! - b.gridLab[i * 3 + 2]!;
    labErr += dL * dL + 1.6 * (da * da + db * db);
  }
  labErr /= cells;

  let structErr = 0;
  const lumaCells = LUMA_W * LUMA_H;
  for (let i = 0; i < lumaCells; i++) {
    const d = a.lumaGrid[i]! - b.lumaGrid[i]!;
    structErr += d * d;
  }
  structErr /= lumaCells;

  const distance = 0.65 * labErr + 0.35 * structErr;
  const score = Math.max(0, Math.min(100, Math.round(100 * Math.exp(-8.5 * distance))));
  return { distance, score };
}

export function findBestSeamPair(
  samplesA: readonly SeamSampleFrame[],
  samplesB: readonly SeamSampleFrame[]
): SeamCandidate | null {
  if (samplesA.length === 0 || samplesB.length === 0) return null;

  const sigsA = samplesA.map((s) => computeFrameGridSignature(s.frame));
  const sigsB = samplesB.map((s) => computeFrameGridSignature(s.frame));

  let best: SeamCandidate | null = null;
  for (let i = 0; i < samplesA.length; i++) {
    for (let j = 0; j < samplesB.length; j++) {
      const { distance, score } = scoreSeamSignatures(sigsA[i]!, sigsB[j]!);
      if (!best || distance < best.distance) {
        best = {
          indexA: i,
          indexB: j,
          leftNewEndTicks: samplesA[i]!.timelineTicks,
          rightNewStartTicks: samplesB[j]!.timelineTicks,
          score,
          distance,
        };
      }
    }
  }
  return best;
}
