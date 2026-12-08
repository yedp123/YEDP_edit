import { ClipTransform, MaskPoint } from '../../contracts';
import { computeSpatialBaseSize } from './spatialConform';

export function clampMask01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

export function getFittedMediaSize(
  seqW: number,
  seqH: number,
  mw?: number,
  mh?: number,
  conform = 'none' as ClipTransform['spatialConform']
): [number, number] {
  return computeSpatialBaseSize(seqW, seqH, mw, mh, conform ?? 'none');
}

export function viewerToMediaUv(
  vx: number,
  vy: number,
  tr: ClipTransform,
  seqW: number,
  seqH: number,
  fitW: number,
  fitH: number
): MaskPoint {
  const cx = (vx - 0.5) * seqW - tr.positionX;
  const cy = (0.5 - vy) * seqH + tr.positionY;
  const rad = (-tr.rotationDeg * Math.PI) / 180;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  const rx = cx * c - cy * s;
  const ry = cx * s + cy * c;
  const ux = rx / Math.max(0.01, tr.scaleX / 100);
  const uy = ry / Math.max(0.01, tr.scaleY / 100);
  return {
    x: Number((ux / fitW + 0.5).toFixed(4)),
    y: Number((1 - (uy / fitH + 0.5)).toFixed(4)),
  };
}

export function mediaUvToViewer(
  pt: MaskPoint,
  tr: ClipTransform,
  seqW: number,
  seqH: number,
  fitW: number,
  fitH: number
): MaskPoint {
  const ux = (pt.x - 0.5) * fitW * (tr.scaleX / 100);
  const uy = (0.5 - pt.y) * fitH * (tr.scaleY / 100);
  const rad = (tr.rotationDeg * Math.PI) / 180;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  const cx = ux * c - uy * s;
  const cy = ux * s + uy * c;
  return { x: (cx + tr.positionX) / seqW + 0.5, y: 0.5 - (cy - tr.positionY) / seqH };
}
