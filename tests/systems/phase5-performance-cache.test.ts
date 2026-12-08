import { afterEach, describe, expect, it, vi } from 'vitest';
import { ClipMask, ClipMaskLayer } from '../../src/contracts';
import { MaskRasterizer } from '../../src/systems/viewer-compositor/maskRasterizer';
import { MaskStackCompositor } from '../../src/systems/viewer-compositor/maskStackRasterizer';

function makeMockCanvas(): HTMLCanvasElement {
  const ctx = {
    save: vi.fn(),
    restore: vi.fn(),
    clearRect: vi.fn(),
    fillRect: vi.fn(),
    beginPath: vi.fn(),
    rect: vi.fn(),
    ellipse: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    closePath: vi.fn(),
    fill: vi.fn(),
    drawImage: vi.fn(),
    filter: 'none',
    fillStyle: '#000',
    globalAlpha: 1,
    globalCompositeOperation: 'source-over',
  };
  return {
    width: 0,
    height: 0,
    getContext: () => ctx,
  } as unknown as HTMLCanvasElement;
}

describe('Phase 5: Per-Clip Mask Texture Cache', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('MaskRasterizer caches multiple clips independently without thrashing texImage2D', () => {
    vi.stubGlobal('document', { createElement: () => makeMockCanvas() });
    const gl = {
      TEXTURE_2D: 0x0de1,
      RGBA: 0x1908,
      UNSIGNED_BYTE: 0x1401,
      bindTexture: vi.fn(),
      texImage2D: vi.fn(),
    } as unknown as WebGL2RenderingContext;

    const tex1 = { id: 1 } as unknown as WebGLTexture;
    const tex2 = { id: 2 } as unknown as WebGLTexture;
    const maskA: ClipMask = {
      shape: 'polygon',
      centerX: 0.5,
      centerY: 0.5,
      width: 0.5,
      height: 0.5,
      feather: 10,
      invert: false,
      points: [
        { x: 0.1, y: 0.1 },
        { x: 0.9, y: 0.1 },
        { x: 0.5, y: 0.9 },
      ],
      closed: true,
    };
    const maskB: ClipMask = {
      ...maskA,
      points: [
        { x: 0.2, y: 0.2 },
        { x: 0.8, y: 0.2 },
        { x: 0.5, y: 0.8 },
      ],
    };

    const rasterizer = new MaskRasterizer();
    expect(rasterizer.uploadMaskTexture(gl, tex1, maskA, 640, 360, 'clip_1')).toBe(true);
    expect(rasterizer.uploadMaskTexture(gl, tex2, maskB, 640, 360, 'clip_2')).toBe(true);
    expect(gl.texImage2D).toHaveBeenCalledTimes(2);

    // Frame 2: neither mask changed -> zero texImage2D re-uploads, both textures still bound
    expect(rasterizer.uploadMaskTexture(gl, tex1, maskA, 640, 360, 'clip_1')).toBe(true);
    expect(rasterizer.uploadMaskTexture(gl, tex2, maskB, 640, 360, 'clip_2')).toBe(true);
    expect(gl.texImage2D).toHaveBeenCalledTimes(2);
    expect(gl.bindTexture).toHaveBeenCalledWith(gl.TEXTURE_2D, tex1);
    expect(gl.bindTexture).toHaveBeenCalledWith(gl.TEXTURE_2D, tex2);
  });

  it('MaskStackCompositor caches multiple clip stacks independently without thrashing texImage2D', () => {
    vi.stubGlobal('document', { createElement: () => makeMockCanvas() });
    const gl = {
      TEXTURE_2D: 0x0de1,
      RGBA: 0x1908,
      UNSIGNED_BYTE: 0x1401,
      bindTexture: vi.fn(),
      texImage2D: vi.fn(),
    } as unknown as WebGL2RenderingContext;

    const tex1 = { id: 1 } as unknown as WebGLTexture;
    const tex2 = { id: 2 } as unknown as WebGLTexture;
    const stack1: ClipMaskLayer[] = [
      {
        id: 'm1',
        name: 'Mask 1',
        enabled: true,
        mode: 'add',
        shape: 'ellipse',
        centerX: 0.5,
        centerY: 0.5,
        width: 0.4,
        height: 0.4,
        feather: 10,
        opacity: 100,
        invert: false,
        points: [],
      },
    ];
    const stack2: ClipMaskLayer[] = [
      { ...stack1[0]!, id: 'm2', shape: 'rectangle', centerX: 0.3 },
    ];

    const comp = new MaskStackCompositor();
    expect(comp.uploadMaskStack(gl, tex1, stack1, 640, 360, 'clip_1')).toBe(true);
    expect(comp.uploadMaskStack(gl, tex2, stack2, 640, 360, 'clip_2')).toBe(true);
    expect(gl.texImage2D).toHaveBeenCalledTimes(2);

    expect(comp.uploadMaskStack(gl, tex1, stack1, 640, 360, 'clip_1')).toBe(true);
    expect(comp.uploadMaskStack(gl, tex2, stack2, 640, 360, 'clip_2')).toBe(true);
    expect(gl.texImage2D).toHaveBeenCalledTimes(2);
  });
});
