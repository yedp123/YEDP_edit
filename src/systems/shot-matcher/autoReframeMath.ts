import { ClipTitleParams, KeyframePoint, Ticks } from '../../contracts';
import { linearRgbToOklab, srgbToLinear } from '../color-grade';
import { RawFrameBuffer } from './types';

export interface AutoReframePreset {
  readonly id: '9:16' | '1:1' | '4:5' | '16:9';
  readonly label: string;
  readonly width: number;
  readonly height: number;
}

export const AUTO_REFRAME_PRESETS: readonly AutoReframePreset[] = [
  { id: '9:16', label: '9:16 Vertical (1080×1920)', width: 1080, height: 1920 },
  { id: '1:1', label: '1:1 Square (1080×1080)', width: 1080, height: 1080 },
  { id: '4:5', label: '4:5 Social (1080×1350)', width: 1080, height: 1350 },
  { id: '16:9', label: '16:9 Widescreen (1920×1080)', width: 1920, height: 1080 },
];

export interface SubjectCentroid {
  readonly cx: number;
  readonly cy: number;
  readonly confidence: number;
}

export interface CentroidSample {
  readonly sourceOffsetTicks: Ticks;
  readonly cx: number;
  readonly cy: number;
}

export function computeSubjectCentroid(
  frame: RawFrameBuffer,
  matteFrame?: RawFrameBuffer | null
): SubjectCentroid {
  const { width, height, data } = frame;
  if (width <= 0 || height <= 0) return { cx: 0.5, cy: 0.5, confidence: 0 };

  if (matteFrame && matteFrame.width === width && matteFrame.height === height) {
    let sumW = 0;
    let sumX = 0;
    let sumY = 0;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const idx = (y * width + x) * 4;
        const m = matteFrame.data[idx]! / 255;
        if (m > 0.35) {
          sumW += m;
          sumX += ((x + 0.5) / width) * m;
          sumY += ((y + 0.5) / height) * m;
        }
      }
    }
    if (sumW > 0.35) {
      return { cx: sumX / sumW, cy: sumY / sumW, confidence: 1 };
    }
  }

  let sumW = 0;
  let sumX = 0;
  let sumY = 0;

  for (let y = 0; y < height; y++) {
    const ny = (y + 0.5) / height;
    const centerBiasY = 1 - 0.35 * Math.abs(ny - 0.45);
    for (let x = 0; x < width; x++) {
      const nx = (x + 0.5) / width;
      const idx = (y * width + x) * 4;
      const r = srgbToLinear(data[idx]! / 255);
      const g = srgbToLinear(data[idx + 1]! / 255);
      const b = srgbToLinear(data[idx + 2]! / 255);
      const [L, a, ob] = linearRgbToOklab(r, g, b);

      // OKLab skin-tone + foreground salience heuristic
      const isSkin = a >= 0.02 && a <= 0.19 && ob >= 0.01 && ob <= 0.17 && L >= 0.2 && L <= 0.88;
      let edge = 0;
      if (x + 1 < width) {
        const rIdx = (y * width + (x + 1)) * 4;
        edge +=
          Math.abs(data[idx]! - data[rIdx]!) +
          Math.abs(data[idx + 1]! - data[rIdx + 1]!) +
          Math.abs(data[idx + 2]! - data[rIdx + 2]!);
      }
      const centerBiasX = 1 - 0.3 * Math.abs(nx - 0.5);
      const w = ((isSkin ? 3.5 : 0.15) + Math.min(2.0, edge / 90)) * centerBiasX * centerBiasY;
      sumW += w;
      sumX += nx * w;
      sumY += ny * w;
    }
  }

  if (sumW <= 1e-6) return { cx: 0.5, cy: 0.5, confidence: 0 };
  return {
    cx: Math.max(0.05, Math.min(0.95, sumX / sumW)),
    cy: Math.max(0.05, Math.min(0.95, sumY / sumW)),
    confidence: 0.7,
  };
}

export function buildDeadZoneReframeKeyframes(opts: {
  readonly samples: readonly CentroidSample[];
  readonly seqW: number;
  readonly seqH: number;
  readonly mediaW: number;
  readonly mediaH: number;
  readonly scaleX?: number;
  readonly scaleY?: number;
  readonly deadZoneRatio?: number;
}): {
  readonly posXKeyframes: readonly KeyframePoint[];
  readonly posYKeyframes: readonly KeyframePoint[];
} {
  const { samples, seqW, seqH, mediaW, mediaH } = opts;
  if (samples.length === 0 || mediaW <= 0 || mediaH <= 0) {
    return { posXKeyframes: [], posYKeyframes: [] };
  }

  const fillScale = Math.max(seqW / mediaW, seqH / mediaH);
  const renderedW = mediaW * fillScale * ((opts.scaleX ?? 100) / 100);
  const renderedH = mediaH * fillScale * ((opts.scaleY ?? 100) / 100);

  const maxPanX = Math.max(0, (renderedW - seqW) / 2);
  const maxPanY = Math.max(0, (renderedH - seqH) / 2);
  const deadZoneX = Math.max(6, seqW * (opts.deadZoneRatio ?? 0.04));
  const deadZoneY = Math.max(6, seqH * (opts.deadZoneRatio ?? 0.04));

  const clampX = (v: number): number => Math.max(-maxPanX, Math.min(maxPanX, v));
  const clampY = (v: number): number => Math.max(-maxPanY, Math.min(maxPanY, v));

  const posXKeyframes: KeyframePoint[] = [];
  const posYKeyframes: KeyframePoint[] = [];

  let smoothX = clampX((0.5 - samples[0]!.cx) * renderedW);
  let smoothY = clampY((samples[0]!.cy - 0.5) * renderedH);

  for (let i = 0; i < samples.length; i++) {
    const s = samples[i]!;
    const rawX = clampX((0.5 - s.cx) * renderedW);
    const rawY = clampY((s.cy - 0.5) * renderedH);

    if (i > 0) {
      if (Math.abs(rawX - smoothX) > deadZoneX) {
        smoothX = clampX(smoothX + (rawX - smoothX) * 0.45);
      }
      if (Math.abs(rawY - smoothY) > deadZoneY) {
        smoothY = clampY(smoothY + (rawY - smoothY) * 0.45);
      }
    }

    const roundedX = Math.round(smoothX * 10) / 10;
    const roundedY = Math.round(smoothY * 10) / 10;

    if (
      maxPanX > 1 &&
      (posXKeyframes.length === 0 ||
        Math.abs(roundedX - posXKeyframes[posXKeyframes.length - 1]!.value) >= 1.5)
    ) {
      posXKeyframes.push({
        sourceOffsetTicks: s.sourceOffsetTicks,
        value: roundedX,
        easing: 'ease-in-out',
      });
    }
    if (
      maxPanY > 1 &&
      (posYKeyframes.length === 0 ||
        Math.abs(roundedY - posYKeyframes[posYKeyframes.length - 1]!.value) >= 1.5)
    ) {
      posYKeyframes.push({
        sourceOffsetTicks: s.sourceOffsetTicks,
        value: roundedY,
        easing: 'ease-in-out',
      });
    }
  }

  posXKeyframes.sort((a, b) => a.sourceOffsetTicks - b.sourceOffsetTicks);
  posYKeyframes.sort((a, b) => a.sourceOffsetTicks - b.sourceOffsetTicks);

  return { posXKeyframes, posYKeyframes };
}

export function computeTitleReframeFontSize(
  title: ClipTitleParams,
  oldSeqW: number,
  newSeqW: number
): number {
  const ratio = Math.min(1, newSeqW / Math.max(1, oldSeqW));
  return Math.max(14, Math.round(title.fontSize * ratio));
}
