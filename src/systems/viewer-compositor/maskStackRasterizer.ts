import { ClipMask, ClipMaskLayer } from '../../contracts';
import { MaskRasterizer } from './maskRasterizer';

function isMaskLayerRenderable(layer: ClipMaskLayer): boolean {
  if (!layer.enabled || layer.shape === 'none') return false;
  if (layer.shape === 'polygon' || layer.shape === 'lasso') {
    return layer.closed !== false && layer.points.length >= 3;
  }
  return true;
}

function drawSingleMaskLayer(
  ctx: CanvasRenderingContext2D,
  layer: ClipMaskLayer,
  rw: number,
  rh: number
): void {
  ctx.clearRect(0, 0, rw, rh);
  ctx.save();
  const blurPx = (layer.feather / 250) * rw;
  ctx.filter = blurPx > 0.25 ? `blur(${blurPx.toFixed(2)}px)` : 'none';
  ctx.globalAlpha = Math.max(0, Math.min(1, layer.opacity / 100));
  ctx.fillStyle = '#ffffff';

  const cyTop = 1 - layer.centerY;
  const appendShapeSubpath = (): void => {
    if (layer.shape === 'rectangle') {
      const x = (layer.centerX - layer.width / 2) * rw;
      const y = (cyTop - layer.height / 2) * rh;
      ctx.rect(x, y, layer.width * rw, layer.height * rh);
    } else if (layer.shape === 'ellipse') {
      ctx.ellipse(
        layer.centerX * rw,
        cyTop * rh,
        Math.max(1, (layer.width * rw) / 2),
        Math.max(1, (layer.height * rh) / 2),
        0,
        0,
        Math.PI * 2
      );
    } else {
      layer.points.forEach((pt, idx) => {
        const px = pt.x * rw;
        const py = pt.y * rh;
        if (idx === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.closePath();
    }
  };

  if (layer.invert) {
    ctx.beginPath();
    ctx.rect(-rw, -rh, rw * 3, rh * 3);
    appendShapeSubpath();
    ctx.fill('evenodd');
  } else {
    ctx.beginPath();
    appendShapeSubpath();
    ctx.fill();
  }
  ctx.restore();
}

export class MaskStackCompositor {
  private outCanvas: HTMLCanvasElement | null = null;
  private outCtx: CanvasRenderingContext2D | null = null;
  private compCanvas: HTMLCanvasElement | null = null;
  private compCtx: CanvasRenderingContext2D | null = null;
  private layerCanvas: HTMLCanvasElement | null = null;
  private layerCtx: CanvasRenderingContext2D | null = null;
  private readonly lastKeyByCacheId = new Map<string, string>();

  uploadMaskStack(
    gl: WebGL2RenderingContext,
    tex: WebGLTexture,
    masks: readonly ClipMaskLayer[],
    seqWidth: number,
    seqHeight: number,
    cacheId = 'default'
  ): boolean {
    const active = masks.filter(isMaskLayerRenderable);
    if (active.length === 0) return false;

    const rw = Math.max(64, Math.min(1024, Math.round(seqWidth)));
    const rh = Math.max(64, Math.min(1024, Math.round(seqHeight)));
    const key =
      `${rw}x${rh}|` +
      active
        .map(
          (m) =>
            `${m.mode}:${m.shape}:${m.centerX.toFixed(3)},${m.centerY.toFixed(3)},${m.width.toFixed(3)},${m.height.toFixed(3)},${m.feather.toFixed(1)},${m.opacity.toFixed(0)},${m.invert ? 1 : 0}:${m.points.map((p) => `${p.x.toFixed(3)},${p.y.toFixed(3)}`).join(';')}`
        )
        .join('|');

    if (this.lastKeyByCacheId.get(cacheId) === key) {
      gl.bindTexture(gl.TEXTURE_2D, tex);
      return true;
    }
    if (typeof document === 'undefined') return false;

    if (!this.outCanvas) {
      this.outCanvas = document.createElement('canvas');
      this.outCtx = this.outCanvas.getContext('2d');
      this.compCanvas = document.createElement('canvas');
      this.compCtx = this.compCanvas.getContext('2d');
      this.layerCanvas = document.createElement('canvas');
      this.layerCtx = this.layerCanvas.getContext('2d');
    }
    if (!this.outCanvas || !this.outCtx || !this.compCanvas || !this.compCtx || !this.layerCanvas || !this.layerCtx) {
      return false;
    }

    for (const c of [this.outCanvas, this.compCanvas, this.layerCanvas]) {
      if (c.width !== rw) c.width = rw;
      if (c.height !== rh) c.height = rh;
    }

    this.compCtx.clearRect(0, 0, rw, rh);
    for (let i = 0; i < active.length; i++) {
      const m = active[i]!;
      drawSingleMaskLayer(this.layerCtx, m, rw, rh);
      this.compCtx.save();
      if (i === 0 && m.mode !== 'add') {
        this.compCtx.fillStyle = '#ffffff';
        this.compCtx.fillRect(0, 0, rw, rh);
      }
      this.compCtx.globalCompositeOperation =
        m.mode === 'subtract'
          ? 'destination-out'
          : m.mode === 'intersect'
            ? 'destination-in'
            : 'source-over';
      this.compCtx.drawImage(this.layerCanvas, 0, 0);
      this.compCtx.restore();
    }

    this.outCtx.fillStyle = '#000000';
    this.outCtx.fillRect(0, 0, rw, rh);
    this.outCtx.drawImage(this.compCanvas, 0, 0);

    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, this.outCanvas);
    if (this.lastKeyByCacheId.size >= 32 && !this.lastKeyByCacheId.has(cacheId)) {
      const oldest = this.lastKeyByCacheId.keys().next().value;
      if (oldest !== undefined) this.lastKeyByCacheId.delete(oldest);
    }
    this.lastKeyByCacheId.set(cacheId, key);
    return true;
  }
}

export function resolveLayerMaskState(
  gl: WebGL2RenderingContext,
  maskTex: WebGLTexture,
  mask: ClipMask,
  masks: readonly ClipMaskLayer[] | undefined,
  w: number,
  h: number,
  stackComp: MaskStackCompositor,
  rasterizer: MaskRasterizer,
  cacheId = 'default'
): { readonly shapeId: number; readonly invertFlag: number } {
  if (masks && masks.length > 0) {
    gl.activeTexture(gl.TEXTURE2);
    if (stackComp.uploadMaskStack(gl, maskTex, masks, w, h, cacheId)) {
      return { shapeId: 3, invertFlag: 0 };
    }
    return { shapeId: 0, invertFlag: 0 };
  }
  const invertFlag = mask.invert ? 1 : 0;
  if (mask.shape === 'rectangle') return { shapeId: 1, invertFlag };
  if (mask.shape === 'ellipse') return { shapeId: 2, invertFlag };
  if (mask.shape === 'polygon' || mask.shape === 'lasso') {
    gl.activeTexture(gl.TEXTURE2);
    if (rasterizer.uploadMaskTexture(gl, maskTex, mask, w, h, cacheId)) {
      return { shapeId: 3, invertFlag };
    }
  }
  return { shapeId: 0, invertFlag };
}
