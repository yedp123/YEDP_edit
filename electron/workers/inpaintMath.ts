import * as crypto from 'node:crypto';
import * as path from 'node:path';
import { MaskPoint } from '../../src/contracts/clip-param-types';
import { ClipMaskLayer } from '../../src/contracts/keyframe-types';
import { Ticks } from '../../src/contracts/time';

export interface RoiBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export function computeInpaintCacheHash(
  inputPath: string,
  sourceInTicks: Ticks,
  sourceOutTicks: Ticks,
  maskLayer: ClipMaskLayer,
  fileSizeBytes: number,
  mtimeMs: number
): string {
  const payload = JSON.stringify({
    inputPath: path.resolve(inputPath).toLowerCase(),
    sourceInTicks,
    sourceOutTicks,
    maskLayer,
    fileSizeBytes,
    mtimeMs: Math.floor(mtimeMs),
  });
  return crypto.createHash('sha256').update(payload).digest('hex').slice(0, 16);
}

export function resolveInpaintOutputPath(cacheRoot: string, hash: string): string {
  const safeHash = hash.replace(/[^a-f0-9]/gi, '').toLowerCase() || '00000000';
  return path.join(cacheRoot, 'inpaint', `clean_${safeHash}.mp4`);
}

function applyMaskEasing(t: number, easing: string): number {
  const c = Math.max(0, Math.min(1, t));
  switch (easing) {
    case 'hold':
      return 0;
    case 'ease-in':
      return c * c;
    case 'ease-out':
      return 1 - (1 - c) * (1 - c);
    case 'ease-in-out':
      return c < 0.5 ? 2 * c * c : 1 - Math.pow(-2 * c + 2, 2) / 2;
    case 'linear':
    default:
      return c;
  }
}

export function evaluateMaskAtOffset(layer: ClipMaskLayer, offsetTicks: Ticks): ClipMaskLayer {
  const kfs = layer.pathKeyframes;
  if (!kfs || kfs.length === 0) return layer;
  if (offsetTicks <= kfs[0]!.sourceOffsetTicks) {
    const k = kfs[0]!;
    return { ...layer, centerX: k.centerX, centerY: k.centerY, width: k.width, height: k.height, points: k.points };
  }
  const last = kfs[kfs.length - 1]!;
  if (offsetTicks >= last.sourceOffsetTicks) {
    return { ...layer, centerX: last.centerX, centerY: last.centerY, width: last.width, height: last.height, points: last.points };
  }
  for (let i = 0; i < kfs.length - 1; i++) {
    const a = kfs[i]!;
    const b = kfs[i + 1]!;
    if (offsetTicks >= a.sourceOffsetTicks && offsetTicks <= b.sourceOffsetTicks) {
      const span = Math.max(1, b.sourceOffsetTicks - a.sourceOffsetTicks);
      const rawT = Math.max(0, Math.min(1, (offsetTicks - a.sourceOffsetTicks) / span));
      const t = applyMaskEasing(rawT, a.easing);
      const pts: MaskPoint[] =
        a.points.length === b.points.length
          ? a.points.map((pa, idx) => ({
              x: pa.x + (b.points[idx]!.x - pa.x) * t,
              y: pa.y + (b.points[idx]!.y - pa.y) * t,
            }))
          : t < 0.5
            ? [...a.points]
            : [...b.points];
      return {
        ...layer,
        centerX: a.centerX + (b.centerX - a.centerX) * t,
        centerY: a.centerY + (b.centerY - a.centerY) * t,
        width: a.width + (b.width - a.width) * t,
        height: a.height + (b.height - a.height) * t,
        points: pts,
      };
    }
  }
  return layer;
}

export function computeMaskRoiBox(
  mask: ClipMaskLayer,
  frameW: number,
  frameH: number,
  padRatio = 0.25
): RoiBox {
  let minX = 1;
  let minY = 1;
  let maxX = 0;
  let maxY = 0;

  if ((mask.shape === 'polygon' || mask.shape === 'lasso') && mask.points.length >= 3) {
    for (const p of mask.points) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
  } else {
    const cyTop = 1 - mask.centerY;
    minX = mask.centerX - mask.width / 2;
    maxX = mask.centerX + mask.width / 2;
    minY = cyTop - mask.height / 2;
    maxY = cyTop + mask.height / 2;
  }

  const boxW = Math.max(0.02, maxX - minX);
  const boxH = Math.max(0.02, maxY - minY);
  const padX = boxW * padRatio + 16 / Math.max(64, frameW);
  const padY = boxH * padRatio + 16 / Math.max(64, frameH);

  let x0 = Math.max(0, Math.floor((minX - padX) * frameW));
  let y0 = Math.max(0, Math.floor((minY - padY) * frameH));
  let x1 = Math.min(frameW, Math.ceil((maxX + padX) * frameW));
  let y1 = Math.min(frameH, Math.ceil((maxY + padY) * frameH));

  let w = Math.max(64, Math.min(frameW, Math.ceil((x1 - x0) / 8) * 8));
  let h = Math.max(64, Math.min(frameH, Math.ceil((y1 - y0) / 8) * 8));
  if (x0 + w > frameW) x0 = Math.max(0, frameW - w);
  if (y0 + h > frameH) y0 = Math.max(0, frameH - h);

  return { x: x0, y: y0, width: w, height: h };
}

function pointInPolygon(px: number, py: number, pts: readonly MaskPoint[]): boolean {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const xi = pts[i]!.x;
    const yi = pts[i]!.y;
    const xj = pts[j]!.x;
    const yj = pts[j]!.y;
    const intersect = yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi + 1e-9) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function rasterizeDilatedMaskRoi(
  mask: ClipMaskLayer,
  roi: RoiBox,
  frameW: number,
  frameH: number,
  dilatePx = 5
): { readonly binary: Uint8Array; readonly alpha: Float32Array } {
  const { x: rx, y: ry, width: rw, height: rh } = roi;
  const raw = new Uint8Array(rw * rh);
  const cyTop = 1 - mask.centerY;
  const rxHalf = Math.max(1e-4, mask.width / 2);
  const ryHalf = Math.max(1e-4, mask.height / 2);
  const isPoly = (mask.shape === 'polygon' || mask.shape === 'lasso') && mask.points.length >= 3;

  for (let py = 0; py < rh; py++) {
    const ny = (ry + py + 0.5) / frameH;
    for (let px = 0; px < rw; px++) {
      const nx = (rx + px + 0.5) / frameW;
      let inside = false;
      if (isPoly) {
        inside = pointInPolygon(nx, ny, mask.points);
      } else if (mask.shape === 'ellipse') {
        const dx = (nx - mask.centerX) / rxHalf;
        const dy = (ny - cyTop) / ryHalf;
        inside = dx * dx + dy * dy <= 1;
      } else if (mask.shape === 'rectangle') {
        inside = Math.abs(nx - mask.centerX) <= rxHalf && Math.abs(ny - cyTop) <= ryHalf;
      }
      if (mask.invert) inside = !inside;
      raw[py * rw + px] = inside ? 1 : 0;
    }
  }

  const binary = new Uint8Array(rw * rh);
  const alpha = new Float32Array(rw * rh);
  const r = Math.max(0, Math.round(dilatePx));
  if (r === 0) {
    for (let i = 0; i < raw.length; i++) {
      binary[i] = raw[i]!;
      alpha[i] = raw[i]!;
    }
    return { binary, alpha };
  }

  const rSq = r * r;
  for (let y = 0; y < rh; y++) {
    const yMin = Math.max(0, y - r);
    const yMax = Math.min(rh - 1, y + r);
    for (let x = 0; x < rw; x++) {
      const idx = y * rw + x;
      if (raw[idx] === 1) {
        binary[idx] = 1;
        alpha[idx] = 1;
        continue;
      }
      let minDistSq = rSq + 1;
      const xMin = Math.max(0, x - r);
      const xMax = Math.min(rw - 1, x + r);
      for (let yy = yMin; yy <= yMax; yy++) {
        const dy = yy - y;
        for (let xx = xMin; xx <= xMax; xx++) {
          if (raw[yy * rw + xx] === 1) {
            const dSq = (xx - x) * (xx - x) + dy * dy;
            if (dSq < minDistSq) minDistSq = dSq;
          }
        }
      }
      if (minDistSq <= rSq) {
        binary[idx] = 1;
        const dist = Math.sqrt(minDistSq);
        alpha[idx] = Math.max(0, Math.min(1, 1 - dist / (r + 1)));
      }
    }
  }

  return { binary, alpha };
}

export function blendRoiIntoRgbFrame(opts: {
  readonly frameRgb: Uint8Array;
  readonly frameW: number;
  readonly roi: RoiBox;
  readonly inpaintedRoiRgb: Uint8Array;
  readonly alpha: Float32Array;
  readonly prevRoiRgb: Uint8Array | null;
  readonly temporalWeight?: number;
}): Uint8Array {
  const { frameRgb, frameW, roi, inpaintedRoiRgb, alpha, prevRoiRgb } = opts;
  const tw = opts.temporalWeight ?? 0.18;
  const nextPrevRoi = new Uint8Array(roi.width * roi.height * 3);

  for (let y = 0; y < roi.height; y++) {
    for (let x = 0; x < roi.width; x++) {
      const a = alpha[y * roi.width + x]!;
      const rIdx = (y * roi.width + x) * 3;
      const fIdx = ((roi.y + y) * frameW + (roi.x + x)) * 3;

      let predR = inpaintedRoiRgb[rIdx]!;
      let predG = inpaintedRoiRgb[rIdx + 1]!;
      let predB = inpaintedRoiRgb[rIdx + 2]!;

      if (prevRoiRgb && a > 0.05) {
        predR = Math.round(predR * (1 - tw) + prevRoiRgb[rIdx]! * tw);
        predG = Math.round(predG * (1 - tw) + prevRoiRgb[rIdx + 1]! * tw);
        predB = Math.round(predB * (1 - tw) + prevRoiRgb[rIdx + 2]! * tw);
      }

      nextPrevRoi[rIdx] = predR;
      nextPrevRoi[rIdx + 1] = predG;
      nextPrevRoi[rIdx + 2] = predB;

      if (a > 0.001) {
        frameRgb[fIdx] = Math.round(frameRgb[fIdx]! * (1 - a) + predR * a);
        frameRgb[fIdx + 1] = Math.round(frameRgb[fIdx + 1]! * (1 - a) + predG * a);
        frameRgb[fIdx + 2] = Math.round(frameRgb[fIdx + 2]! * (1 - a) + predB * a);
      }
    }
  }
  return nextPrevRoi;
}
