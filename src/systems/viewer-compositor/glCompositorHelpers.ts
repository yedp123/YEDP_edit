import { createLinearClampTexture } from './glProgramHelpers';

export interface LutTextureUpload {
  readonly stripWidth: number;
  readonly stripHeight: number;
  readonly stripRgba8: Uint8Array;
}

export function getOrCreatePooledTexture(
  gl: WebGL2RenderingContext,
  pool: Map<string, WebGLTexture>,
  key: string,
  fallbackTex: WebGLTexture,
  maxEntries = 16
): WebGLTexture {
  if (!key) return fallbackTex;
  const existing = pool.get(key);
  if (existing) {
    pool.delete(key);
    pool.set(key, existing);
    return existing;
  }
  if (pool.size >= maxEntries) {
    const oldest = pool.keys().next().value;
    if (oldest !== undefined) {
      const oldTex = pool.get(oldest);
      if (oldTex) gl.deleteTexture(oldTex);
      pool.delete(oldest);
    }
  }
  const tex = createLinearClampTexture(gl);
  pool.set(key, tex);
  return tex;
}

export function getOrUploadLutStripTexture(
  gl: WebGL2RenderingContext,
  pool: Map<string, WebGLTexture>,
  lutKey: string,
  lut: LutTextureUpload
): WebGLTexture {
  const existing = pool.get(lutKey);
  if (existing) {
    pool.delete(lutKey);
    pool.set(lutKey, existing);
    return existing;
  }
  if (pool.size >= 16) {
    const oldest = pool.keys().next().value;
    if (oldest !== undefined) {
      const oldTex = pool.get(oldest);
      if (oldTex) gl.deleteTexture(oldTex);
      pool.delete(oldest);
    }
  }
  const tex = createLinearClampTexture(gl);
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  gl.texImage2D(
    gl.TEXTURE_2D,
    0,
    gl.RGBA,
    lut.stripWidth,
    lut.stripHeight,
    0,
    gl.RGBA,
    gl.UNSIGNED_BYTE,
    lut.stripRgba8
  );
  pool.set(lutKey, tex);
  return tex;
}

export function sampleGlCanvasPixelRgb(
  gl: WebGL2RenderingContext,
  canvasWidth: number,
  canvasHeight: number,
  normX: number,
  normY: number
): [number, number, number] | null {
  if (canvasWidth <= 0 || canvasHeight <= 0) return null;
  const cx = Math.max(0, Math.min(canvasWidth - 1, Math.round(normX * (canvasWidth - 1))));
  const cy = Math.max(0, Math.min(canvasHeight - 1, Math.round((1 - normY) * (canvasHeight - 1))));
  const x0 = Math.max(0, cx - 1);
  const y0 = Math.max(0, cy - 1);
  const sw = Math.min(3, canvasWidth - x0);
  const sh = Math.min(3, canvasHeight - y0);
  const buf = new Uint8Array(sw * sh * 4);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.readPixels(x0, y0, sw, sh, gl.RGBA, gl.UNSIGNED_BYTE, buf);
  const n = sw * sh;
  let r = 0;
  let g = 0;
  let b = 0;
  for (let i = 0; i < n; i++) {
    r += buf[i * 4] ?? 0;
    g += buf[i * 4 + 1] ?? 0;
    b += buf[i * 4 + 2] ?? 0;
  }
  return [Math.round(r / n), Math.round(g / n), Math.round(b / n)];
}

export function readGlCanvasPixelsRgba(
  gl: WebGL2RenderingContext,
  width: number,
  height: number
): Uint8Array {
  const out = new Uint8Array(width * height * 4);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, out);
  return out;
}
