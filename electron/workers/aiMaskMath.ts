import * as crypto from 'node:crypto';
import * as path from 'node:path';
import { Ticks } from '../../src/contracts/time';

export interface RvmTargetDims {
  readonly width: number;
  readonly height: number;
  readonly downsampleRatio: number;
}

export function computeMatteCacheHash(
  inputPath: string,
  sourceInTicks: Ticks,
  sourceOutTicks: Ticks,
  fileSizeBytes = 0,
  mtimeMs = 0
): string {
  const normalized = path.resolve(inputPath).toLowerCase();
  const payload = [
    normalized,
    String(fileSizeBytes),
    String(Math.floor(mtimeMs)),
    String(sourceInTicks),
    String(sourceOutTicks),
    'rvm_mobilenetv3_v1',
  ].join('|');
  return crypto.createHash('sha1').update(payload).digest('hex').slice(0, 16);
}

export function resolveMatteOutputPath(cacheRoot: string, hash: string): string {
  return path.join(cacheRoot, 'masks', `matte_${hash}.mp4`);
}

export function computeRvmTargetDims(
  srcWidth: number,
  srcHeight: number,
  maxLongEdge = 960
): RvmTargetDims {
  const safeW = Math.max(16, srcWidth);
  const safeH = Math.max(16, srcHeight);
  const longEdge = Math.max(safeW, safeH);
  const scale = longEdge > maxLongEdge ? maxLongEdge / longEdge : 1;
  const width = Math.max(16, Math.floor((safeW * scale) / 2) * 2);
  const height = Math.max(16, Math.floor((safeH * scale) / 2) * 2);
  const finalLong = Math.max(width, height);
  const downsampleRatio = finalLong >= 720 ? 0.375 : 0.5;
  return { width, height, downsampleRatio };
}

export function rgb24ToChwFloat32(
  rgb: Uint8Array,
  width: number,
  height: number,
  out: Float32Array
): void {
  const planeSize = width * height;
  const inv255 = 1 / 255;
  for (let i = 0; i < planeSize; i++) {
    const base = i * 3;
    out[i] = (rgb[base] ?? 0) * inv255;
    out[planeSize + i] = (rgb[base + 1] ?? 0) * inv255;
    out[planeSize * 2 + i] = (rgb[base + 2] ?? 0) * inv255;
  }
}

export function phaFloat32ToGray8(
  pha: Float32Array,
  pixelCount: number,
  out: Uint8Array
): void {
  for (let i = 0; i < pixelCount; i++) {
    const v = pha[i] ?? 0;
    const clamped = v < 0 ? 0 : v > 1 ? 1 : v;
    out[i] = Math.round(clamped * 255);
  }
}
