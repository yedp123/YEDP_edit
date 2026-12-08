import { ClipMask, MaskPoint } from '../../contracts';

function perpendicularDistance(pt: MaskPoint, lineStart: MaskPoint, lineEnd: MaskPoint): number {
  const dx = lineEnd.x - lineStart.x;
  const dy = lineEnd.y - lineStart.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-12) {
    return Math.hypot(pt.x - lineStart.x, pt.y - lineStart.y);
  }
  const t = Math.max(0, Math.min(1, ((pt.x - lineStart.x) * dx + (pt.y - lineStart.y) * dy) / lenSq));
  const projX = lineStart.x + t * dx;
  const projY = lineStart.y + t * dy;
  return Math.hypot(pt.x - projX, pt.y - projY);
}

function rdpOpen(pts: readonly MaskPoint[], epsilon: number): MaskPoint[] {
  if (pts.length <= 2) return pts.map((p) => ({ x: p.x, y: p.y }));
  const first = pts[0]!;
  const last = pts[pts.length - 1]!;
  let maxDist = -1;
  let splitIdx = 0;

  for (let i = 1; i < pts.length - 1; i++) {
    const d = perpendicularDistance(pts[i]!, first, last);
    if (d > maxDist) {
      maxDist = d;
      splitIdx = i;
    }
  }

  if (maxDist > epsilon && splitIdx > 0) {
    const left = rdpOpen(pts.slice(0, splitIdx + 1), epsilon);
    const right = rdpOpen(pts.slice(splitIdx), epsilon);
    return [...left.slice(0, -1), ...right];
  }
  return [
    { x: first.x, y: first.y },
    { x: last.x, y: last.y },
  ];
}

/**
 * Simplifies a freehand Lasso or dense polygon path using Ramer-Douglas-Peucker,
 * handling closed loops cleanly even when start and end points meet (including off-canvas points).
 */
export function simplifyMaskPath(points: readonly MaskPoint[], epsilon = 0.004): MaskPoint[] {
  if (points.length <= 3) {
    return points.map((p) => ({
      x: Number(p.x.toFixed(4)),
      y: Number(p.y.toFixed(4)),
    }));
  }

  const first = points[0]!;
  const last = points[points.length - 1]!;
  let simplified: MaskPoint[];

  if (Math.hypot(first.x - last.x, first.y - last.y) <= Math.max(epsilon * 2, 0.015)) {
    let farthestIdx = 1;
    let maxDist = -1;
    for (let i = 1; i < points.length; i++) {
      const d = Math.hypot(points[i]!.x - first.x, points[i]!.y - first.y);
      if (d > maxDist) {
        maxDist = d;
        farthestIdx = i;
      }
    }
    const halfA = rdpOpen(points.slice(0, farthestIdx + 1), epsilon);
    const halfB = rdpOpen([...points.slice(farthestIdx), first], epsilon);
    simplified = [...halfA.slice(0, -1), ...halfB.slice(0, -1)];
  } else {
    simplified = rdpOpen(points, epsilon);
  }

  if (simplified.length < 3) {
    const mid = points[Math.floor(points.length / 2)]!;
    simplified = [first, mid, last];
  }

  return simplified.map((p) => ({
    x: Number(p.x.toFixed(4)),
    y: Number(p.y.toFixed(4)),
  }));
}

/**
 * Even-odd ray-casting point-in-polygon check in normalized [0..1] space.
 */
export function isPointInPolygon(x: number, y: number, points: readonly MaskPoint[]): boolean {
  if (points.length < 3) return false;
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const xi = points[i]!.x;
    const yi = points[i]!.y;
    const xj = points[j]!.x;
    const yj = points[j]!.y;
    const intersect = yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function isCustomPathMaskActive(mask: ClipMask): boolean {
  return (
    (mask.shape === 'polygon' || mask.shape === 'lasso') &&
    mask.closed !== false &&
    mask.points.length >= 3
  );
}

export class MaskRasterizer {
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private readonly lastKeyByCacheId = new Map<string, string>();

  uploadMaskTexture(
    gl: WebGL2RenderingContext,
    tex: WebGLTexture,
    mask: ClipMask,
    seqWidth: number,
    seqHeight: number,
    cacheId = 'default'
  ): boolean {
    if (!isCustomPathMaskActive(mask)) return false;

    const rw = Math.max(64, Math.min(1024, Math.round(seqWidth)));
    const rh = Math.max(64, Math.min(1024, Math.round(seqHeight)));
    const ptsKey = mask.points.map((p) => `${p.x.toFixed(4)},${p.y.toFixed(4)}`).join(';');
    const key = `${rw}x${rh}|${mask.feather.toFixed(1)}|${ptsKey}`;

    if (this.lastKeyByCacheId.get(cacheId) === key) {
      gl.bindTexture(gl.TEXTURE_2D, tex);
      return true;
    }

    if (!this.canvas && typeof document !== 'undefined') {
      this.canvas = document.createElement('canvas');
      this.ctx = this.canvas.getContext('2d');
    }
    if (!this.canvas || !this.ctx) return false;

    if (this.canvas.width !== rw || this.canvas.height !== rh) {
      this.canvas.width = rw;
      this.canvas.height = rh;
    }

    const ctx = this.ctx;
    ctx.save();
    ctx.filter = 'none';
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, rw, rh);

    const blurPx = (mask.feather / 250) * rw;
    if (blurPx > 0.25) {
      ctx.filter = `blur(${blurPx.toFixed(2)}px)`;
    }

    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    mask.points.forEach((pt, idx) => {
      const px = pt.x * rw;
      const py = pt.y * rh;
      if (idx === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, this.canvas);
    if (this.lastKeyByCacheId.size >= 32 && !this.lastKeyByCacheId.has(cacheId)) {
      const oldest = this.lastKeyByCacheId.keys().next().value;
      if (oldest !== undefined) this.lastKeyByCacheId.delete(oldest);
    }
    this.lastKeyByCacheId.set(cacheId, key);
    return true;
  }
}
