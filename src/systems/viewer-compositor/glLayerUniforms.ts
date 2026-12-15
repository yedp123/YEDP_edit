import { BlendMode, DEFAULT_COLOR_KEY, DEFAULT_GRADE } from '../../contracts';
import { getLoadedCubeLut } from '../../shared';
import { resolveEffectiveGrade } from '../color-grade';
import { ActiveVideoLayer } from '../playback-engine';
import { computeSpatialBaseSize } from './spatialConform';

export type CompositorLayerInput = ActiveVideoLayer & {
  transitionAlpha?: number;
  fadeAlpha?: number;
  transAlpha?: number;
  transKindId?: number;
  transProg?: number;
  transIn?: boolean;
};

export function computeCrossAspectPreviewScale(
  w: number,
  h: number,
  seqW: number,
  seqH: number
): number {
  const safeSeqW = seqW > 0 ? seqW : w;
  const safeSeqH = seqH > 0 ? seqH : h;
  return Math.min(w / safeSeqW, h / safeSeqH);
}

const BLEND_ID: Record<BlendMode, number> = {
  normal: 0,
  screen: 1,
  multiply: 2,
  overlay: 3,
};

export function bindCompositorLayerUniforms(opts: {
  readonly gl: WebGL2RenderingContext;
  readonly loc: (name: string) => WebGLUniformLocation | null;
  readonly layer: CompositorLayerInput;
  readonly mw: number;
  readonly mh: number;
  readonly w: number;
  readonly h: number;
  readonly logicalSeqWidth?: number;
  readonly logicalSeqHeight?: number;
  readonly forceNeutralGrade: boolean;
  readonly bypassColorKeyClipId?: string | null;
  readonly maskShapeId: number;
  readonly maskInvertFlag: number;
  readonly frameSeed?: number;
}): void {
  const {
    gl,
    loc,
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
  } = opts;
  const { transform, crop, opacity, blendMode, mask } = layer.clip.params;
  const colorKey = layer.clip.params.colorKey ?? DEFAULT_COLOR_KEY;
  const g = forceNeutralGrade ? DEFAULT_GRADE : resolveEffectiveGrade(layer.clip.params.grade);
  const fadeAlpha =
    layer.fadeAlpha !== undefined
      ? layer.fadeAlpha
      : layer.transAlpha !== undefined
        ? 1
        : (layer.transitionAlpha ?? 1);
  const transAlpha =
    layer.transAlpha !== undefined ? layer.transAlpha : 1;
  const keyActive = colorKey.enabled && bypassColorKeyClipId !== layer.clip.id;
  const seqW = logicalSeqWidth && logicalSeqWidth > 0 ? logicalSeqWidth : w;
  const seqH = logicalSeqHeight && logicalSeqHeight > 0 ? logicalSeqHeight : h;
  const previewScale = computeCrossAspectPreviewScale(w, h, seqW, seqH);
  const isAdj = Boolean(layer.clip.isAdjustment);
  const nativeW = layer.asset?.width > 0 ? layer.asset.width : mw;
  const nativeH = layer.asset?.height > 0 ? layer.asset.height : mh;
  const [baseW, baseH] = isAdj
    ? [w, h]
    : computeSpatialBaseSize(
        seqW,
        seqH,
        nativeW,
        nativeH,
        transform.spatialConform ?? 'none'
      );

  gl.uniform2f(loc('u_mediaSize'), mw, mh);
  gl.uniform2f(
    loc('u_fittedSize'),
    isAdj ? w : baseW * previewScale,
    isAdj ? h : baseH * previewScale
  );
  gl.uniform2f(
    loc('u_translate'),
    transform.positionX * previewScale,
    -transform.positionY * previewScale
  );
  gl.uniform2f(loc('u_scale'), transform.scaleX / 100, transform.scaleY / 100);
  gl.uniform1f(loc('u_rotationRad'), (transform.rotationDeg * Math.PI) / 180);
  gl.uniform4f(
    loc('u_crop'),
    crop.left / 100,
    crop.top / 100,
    crop.right / 100,
    crop.bottom / 100
  );
  gl.uniform1f(loc('u_opacity'), (opacity / 100) * fadeAlpha);
  gl.uniform1i(loc('u_blendMode'), BLEND_ID[blendMode]);
  gl.uniform1i(loc('u_maskShape'), maskShapeId);
  gl.uniform2f(loc('u_maskCenter'), mask.centerX, mask.centerY);
  gl.uniform2f(loc('u_maskSize'), mask.width, mask.height);
  gl.uniform1f(loc('u_maskFeather'), Math.max(0.002, mask.feather / 200));
  gl.uniform1i(loc('u_maskInvert'), maskInvertFlag);

  gl.uniform1i(loc('u_keyEnabled'), keyActive ? 1 : 0);
  gl.uniform3f(
    loc('u_keyTarget'),
    colorKey.targetR / 255,
    colorKey.targetG / 255,
    colorKey.targetB / 255
  );
  gl.uniform1f(loc('u_keyTolerance'), colorKey.tolerance);
  gl.uniform1f(loc('u_keySoftness'), colorKey.softness);
  gl.uniform1i(loc('u_keyInvert'), colorKey.invert ? 1 : 0);

  gl.uniform1f(loc('u_exposure'), g.exposure);
  gl.uniform1f(loc('u_contrast'), g.contrast);
  gl.uniform1f(loc('u_highlights'), g.highlights);
  gl.uniform1f(loc('u_shadows'), g.shadows);
  gl.uniform1f(loc('u_blacks'), g.blacks);
  gl.uniform1f(loc('u_saturation'), g.saturation);
  gl.uniform1f(loc('u_temp'), g.temperature);
  gl.uniform1f(loc('u_tint'), g.tint);
  gl.uniform1f(loc('u_shadowTemp'), g.shadowTemp);
  gl.uniform1f(loc('u_shadowTint'), g.shadowTint);
  gl.uniform1f(loc('u_highlightTemp'), g.highlightTemp);
  gl.uniform1f(loc('u_highlightTint'), g.highlightTint);
  gl.uniform1f(loc('u_grainAmount'), g.grainAmount ?? 0);
  gl.uniform1f(loc('u_grainSize'), g.grainSize ?? 50);
  gl.uniform1f(loc('u_halation'), g.halation ?? 0);
  gl.uniform1f(loc('u_deflicker'), g.deflicker ?? 0);
  gl.uniform1f(loc('u_frameSeed'), frameSeed ?? 0);
  gl.uniform1i(loc('u_isAdjustment'), layer.clip.isAdjustment ? 1 : 0);
  const activeLut = !forceNeutralGrade ? getLoadedCubeLut(g.lutPath) : null;
  if (activeLut) {
    gl.uniform1f(loc('u_lutSize'), activeLut.size);
    gl.uniform1f(loc('u_lutIntensity'), (g.lutIntensity ?? 100) / 100);
    gl.uniform3f(
      loc('u_lutDomainMin'),
      activeLut.domainMin[0],
      activeLut.domainMin[1],
      activeLut.domainMin[2]
    );
    gl.uniform3f(
      loc('u_lutDomainMax'),
      activeLut.domainMax[0],
      activeLut.domainMax[1],
      activeLut.domainMax[2]
    );
  } else {
    gl.uniform1f(loc('u_lutSize'), 0);
    gl.uniform1f(loc('u_lutIntensity'), 0);
    gl.uniform3f(loc('u_lutDomainMin'), 0, 0, 0);
    gl.uniform3f(loc('u_lutDomainMax'), 1, 1, 1);
  }
  gl.uniform1i(loc('u_transKind'), layer.transKindId ?? -1);
  gl.uniform1f(loc('u_transProg'), layer.transProg ?? 0);
  gl.uniform1i(loc('u_transIn'), layer.transIn ? 1 : 0);
  gl.uniform1f(loc('u_transAlpha'), transAlpha);
}
