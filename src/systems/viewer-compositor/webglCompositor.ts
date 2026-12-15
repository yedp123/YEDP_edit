import { ComparisonMode, getLoadedCubeLut } from '../../shared';
import {
  BLIT_FRAGMENT_SHADER,
  COMPOSITOR_VERTEX_SHADER,
  LAYER_FRAGMENT_SHADER,
} from './compositorShaders';
import {
  getOrCreatePooledTexture,
  getOrUploadLutStripTexture,
  readGlCanvasPixelsRgba,
  sampleGlCanvasPixelRgb,
} from './glCompositorHelpers';
import { CompositorLayerInput, bindCompositorLayerUniforms } from './glLayerUniforms';
import {
  LAYER_UNIFORM_NAMES,
  buildGlProgram,
  computeClipTransitionAlpha,
  createLinearClampTexture,
  getSourceDims,
  parseHexColorRgb,
} from './glProgramHelpers';
import { MaskRasterizer } from './maskRasterizer';
import { MaskStackCompositor, resolveLayerMaskState } from './maskStackRasterizer';
import { WipeBlitPass } from './wipeRenderer';

export { computeClipTransitionAlpha };

export interface ViewerComparisonOptions {
  readonly mode: ComparisonMode;
  readonly wipePos: number;
  readonly refSource: TexImageSource | null;
}

export class WebGL2Compositor {
  private readonly gl: WebGL2RenderingContext;
  private readonly layerProg: WebGLProgram;
  private readonly blitProg: WebGLProgram;
  private readonly quadBuf: WebGLBuffer;
  private readonly layerTex: WebGLTexture;
  private readonly maskTex: WebGLTexture;
  private readonly aiMaskTex: WebGLTexture;
  private readonly fboTex: [WebGLTexture, WebGLTexture];
  private readonly fbo: [WebGLFramebuffer, WebGLFramebuffer];
  private fboWidth = 0;
  private fboHeight = 0;
  private readonly locs: Record<string, WebGLUniformLocation | null> = {};
  private readonly wipePass: WipeBlitPass;
  private readonly maskRasterizer = new MaskRasterizer();
  private readonly maskStackCompositor = new MaskStackCompositor();
  private readonly clipMaskTextures = new Map<string, WebGLTexture>();
  private readonly lutTextures = new Map<string, WebGLTexture>();
  private blitTexLoc: WebGLUniformLocation | null = null;
  private blitFlipYLoc: WebGLUniformLocation | null = null;

  constructor(private readonly canvas: HTMLCanvasElement) {
    const gl = canvas.getContext('webgl2', {
      alpha: false,
      antialias: false,
      preserveDrawingBuffer: true,
    });
    if (!gl) throw new Error('WebGL2 context unavailable.');
    this.gl = gl;

    this.layerProg = buildGlProgram(gl, COMPOSITOR_VERTEX_SHADER, LAYER_FRAGMENT_SHADER);
    this.blitProg = buildGlProgram(gl, COMPOSITOR_VERTEX_SHADER, BLIT_FRAGMENT_SHADER);

    const quad = new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]);
    this.quadBuf = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quadBuf);
    gl.bufferData(gl.ARRAY_BUFFER, quad, gl.STATIC_DRAW);
    this.bindQuadAttrib(this.layerProg);
    this.bindQuadAttrib(this.blitProg);

    this.layerTex = createLinearClampTexture(gl);
    this.maskTex = createLinearClampTexture(gl);
    this.aiMaskTex = createLinearClampTexture(gl);
    this.fboTex = [createLinearClampTexture(gl), createLinearClampTexture(gl)];
    this.fbo = [gl.createFramebuffer()!, gl.createFramebuffer()!];
    this.wipePass = new WipeBlitPass(
      gl,
      (v, f) => buildGlProgram(gl, v, f),
      () => createLinearClampTexture(gl)
    );
    this.cacheUniforms();
  }

  private bindQuadAttrib(prog: WebGLProgram): void {
    const { gl } = this;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quadBuf);
    const posLoc = gl.getAttribLocation(prog, 'a_pos');
    if (posLoc >= 0) {
      gl.enableVertexAttribArray(posLoc);
      gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);
    }
  }

  private cacheUniforms(): void {
    for (const n of LAYER_UNIFORM_NAMES) {
      this.locs[n] = this.gl.getUniformLocation(this.layerProg, n);
    }
    this.blitTexLoc = this.gl.getUniformLocation(this.blitProg, 'u_tex');
    this.blitFlipYLoc = this.gl.getUniformLocation(this.blitProg, 'u_flipY');
  }

  private getClipMaskTexture(clipId: string): WebGLTexture {
    return getOrCreatePooledTexture(this.gl, this.clipMaskTextures, clipId, this.maskTex, 16);
  }

  private loc(name: string): WebGLUniformLocation | null {
    return this.locs[name] ?? null;
  }

  private ensureFboSize(w: number, h: number): void {
    if (this.fboWidth === w && this.fboHeight === h) return;
    const { gl } = this;
    this.fboWidth = w;
    this.fboHeight = h;
    for (let i = 0; i < 2; i++) {
      gl.bindTexture(gl.TEXTURE_2D, this.fboTex[i]!);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo[i]!);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.fboTex[i]!, 0);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  private compositeToFbo(
    layers: readonly CompositorLayerInput[],
    w: number,
    h: number,
    forceNeutralGrade: boolean,
    backgroundColor?: string,
    bypassColorKeyClipId?: string | null,
    logicalSeqWidth?: number,
    logicalSeqHeight?: number,
    frameSeed?: number
  ): number {
    const { gl } = this;
    let readIdx = 0;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo[readIdx]!);
    gl.viewport(0, 0, w, h);
    const [bgR, bgG, bgB] = parseHexColorRgb(backgroundColor);
    gl.clearColor(bgR, bgG, bgB, 1.0);
    gl.clear(gl.COLOR_BUFFER_BIT);

    gl.useProgram(this.layerProg);
    this.bindQuadAttrib(this.layerProg);
    gl.uniform1i(this.loc('u_baseTex'), 0);
    gl.uniform1i(this.loc('u_layerTex'), 1);
    gl.uniform1i(this.loc('u_maskTex'), 2);
    gl.uniform1i(this.loc('u_aiMaskTex'), 3);
    gl.uniform1i(this.loc('u_lutTex'), 4);
    gl.uniform2f(this.loc('u_canvasSize'), w, h);

    for (const layer of layers) {
      const isAdj = Boolean(layer.clip.isAdjustment);
      if (!isAdj && (!layer.element || !layer.ready)) continue;
      const [mw, mh] = isAdj ? [w, h] : getSourceDims(layer.element!);
      if (mw <= 0 || mh <= 0) continue;

      const { mask } = layer.clip.params;
      const layerMaskTex = this.getClipMaskTexture(layer.clip.id);
      const { shapeId: maskShapeId, invertFlag: maskInvertFlag } = resolveLayerMaskState(
        gl,
        layerMaskTex,
        mask,
        layer.clip.params.masks,
        w,
        h,
        this.maskStackCompositor,
        this.maskRasterizer,
        layer.clip.id
      );

      const writeIdx = 1 - readIdx;
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo[writeIdx]!);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.fboTex[readIdx]!);
      gl.activeTexture(gl.TEXTURE1);
      if (isAdj) {
        gl.bindTexture(gl.TEXTURE_2D, this.fboTex[readIdx]!);
      } else {
        gl.bindTexture(gl.TEXTURE_2D, this.layerTex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, layer.element!);
      }
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, layerMaskTex);
      const hasAiMatte = Boolean(mask.aiMattePath && mask.aiMatteEnabled && layer.maskElement);
      if (hasAiMatte && layer.maskElement) {
        gl.activeTexture(gl.TEXTURE3);
        gl.bindTexture(gl.TEXTURE_2D, this.aiMaskTex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, layer.maskElement);
      }
      gl.uniform1i(this.loc('u_aiMaskEnabled'), hasAiMatte ? 1 : 0);
      const lutPath = !forceNeutralGrade ? layer.clip.params.grade.lutPath : null;
      const loadedLut = getLoadedCubeLut(lutPath);
      gl.activeTexture(gl.TEXTURE4);
      gl.bindTexture(
        gl.TEXTURE_2D,
        loadedLut && lutPath
          ? getOrUploadLutStripTexture(this.gl, this.lutTextures, lutPath, loadedLut)
          : this.maskTex
      );

      bindCompositorLayerUniforms({
        gl,
        loc: (n) => this.loc(n),
        layer,
        mw,
        mh,
        w,
        h,
        logicalSeqWidth,
        logicalSeqHeight,
        forceNeutralGrade,
        bypassColorKeyClipId,
        maskShapeId,
        maskInvertFlag,
        frameSeed,
      });

      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      readIdx = writeIdx;
    }
    return readIdx;
  }

  private blitTextureToTarget(tex: WebGLTexture, target: WebGLFramebuffer | null, w: number, h: number, flipY: boolean): void {
    const { gl } = this;
    gl.bindFramebuffer(gl.FRAMEBUFFER, target);
    gl.viewport(0, 0, w, h);
    gl.useProgram(this.blitProg);
    this.bindQuadAttrib(this.blitProg);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.uniform1i(this.blitTexLoc, 0);
    gl.uniform1i(this.blitFlipYLoc, flipY ? 1 : 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  renderLayers(
    layers: readonly CompositorLayerInput[],
    seqWidth: number,
    seqHeight: number,
    flipOutputY = false,
    comparison?: ViewerComparisonOptions,
    backgroundColor?: string,
    bypassColorKeyClipId?: string | null,
    logicalSeqWidth?: number,
    logicalSeqHeight?: number,
    frameSeed?: number
  ): void {
    const w = Math.max(2, seqWidth);
    const h = Math.max(2, seqHeight);
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    this.ensureFboSize(w, h);

    const runComp = (neutral: boolean): number =>
      this.compositeToFbo(
        layers, w, h, neutral, backgroundColor, bypassColorKeyClipId, logicalSeqWidth, logicalSeqHeight, frameSeed
      );

    if (comparison && comparison.mode !== 'off') {
      if (comparison.mode === 'before-after') {
        const ungradedIdx = runComp(true);
        this.blitTextureToTarget(this.fboTex[ungradedIdx]!, this.wipePass.getUngradedFramebuffer(w, h), w, h, false);
      }
      const gradedIdx = runComp(false);
      this.wipePass.render({
        gradedTex: this.fboTex[gradedIdx]!,
        mode: comparison.mode,
        wipePos: comparison.wipePos,
        refSource: comparison.refSource,
        width: w,
        height: h,
        flipY: flipOutputY,
      });
      return;
    }

    this.blitTextureToTarget(this.fboTex[runComp(false)]!, null, w, h, flipOutputY);
  }

  samplePixelRgbAtNormalized(normX: number, normY: number): [number, number, number] | null {
    return sampleGlCanvasPixelRgb(this.gl, this.canvas.width, this.canvas.height, normX, normY);
  }

  readPixelsRGBA(): Uint8Array {
    return readGlCanvasPixelsRgba(this.gl, this.canvas.width, this.canvas.height);
  }

  dispose(): void {
    const { gl } = this;
    this.wipePass.dispose();
    gl.deleteBuffer(this.quadBuf);
    gl.deleteTexture(this.layerTex);
    gl.deleteTexture(this.maskTex);
    gl.deleteTexture(this.aiMaskTex);
    for (const t of this.clipMaskTextures.values()) gl.deleteTexture(t);
    this.clipMaskTextures.clear();
    for (const t of this.lutTextures.values()) gl.deleteTexture(t);
    this.lutTextures.clear();
    gl.deleteTexture(this.fboTex[0]);
    gl.deleteTexture(this.fboTex[1]);
    gl.deleteFramebuffer(this.fbo[0]);
    gl.deleteFramebuffer(this.fbo[1]);
    gl.deleteProgram(this.layerProg);
    gl.deleteProgram(this.blitProg);
  }
}
