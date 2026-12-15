import { ClipTransition, Ticks, TimelineClip, TransitionKind } from '../../contracts';

const TRANSITION_KIND_ID: Record<TransitionKind, number> = {
  'cross-dissolve': 0,
  'dip-to-black': 1,
  'dip-to-white': 2,
  'wipe-left': 3,
  'wipe-right': 4,
  'slide-left': 5,
  'zoom-dissolve': 6,
  'flash-white': 7,
  'morph-cut': 0,
  'audio-crossfade': 0,
};

export interface LayerTransitionState {
  readonly alpha: number;
  readonly fadeAlpha: number;
  readonly transAlpha: number;
  readonly transKindId: number;
  readonly transProg: number;
  readonly isIncoming: boolean;
}

const TWO_CLIP_OVERLAP_TRANSITIONS = new Set<TransitionKind>([
  'cross-dissolve',
  'wipe-left',
  'wipe-right',
  'slide-left',
  'zoom-dissolve',
  'morph-cut',
]);

export function isTwoClipOverlapTransition(tr: ClipTransition): boolean {
  return (
    tr.fromClipId !== null &&
    tr.toClipId !== null &&
    TWO_CLIP_OVERLAP_TRANSITIONS.has(tr.kind)
  );
}

export function resolveLayerTransitionState(
  clip: TimelineClip,
  transitions: readonly ClipTransition[],
  playheadTicks: Ticks
): LayerTransitionState {
  const localTicks = playheadTicks - clip.timelineStartTicks;
  const remainingTicks = clip.timelineStartTicks + clip.durationTicks - playheadTicks;
  let fadeAlpha = 1;
  if (clip.fadeInTicks && clip.fadeInTicks > 0 && localTicks >= 0 && localTicks < clip.fadeInTicks) {
    fadeAlpha = Math.min(fadeAlpha, Math.max(0, Math.min(1, localTicks / clip.fadeInTicks)));
  }
  if (
    clip.fadeOutTicks &&
    clip.fadeOutTicks > 0 &&
    remainingTicks >= 0 &&
    remainingTicks < clip.fadeOutTicks
  ) {
    fadeAlpha = Math.min(fadeAlpha, Math.max(0, Math.min(1, remainingTicks / clip.fadeOutTicks)));
  }

  let transAlpha = 1;
  let transKindId = -1;
  let transProg = 0;
  let isIncoming = false;

  for (const tr of transitions) {
    const dur = Math.max(1, tr.durationTicks);
    if (tr.toClipId === clip.id && localTicks >= 0 && localTicks < dur) {
      const p = Math.max(0, Math.min(1, localTicks / dur));
      transAlpha = Math.min(transAlpha, p);
      transKindId = TRANSITION_KIND_ID[tr.kind] ?? 0;
      transProg = p;
      isIncoming = true;
    }
    if (
      tr.fromClipId === clip.id &&
      !isTwoClipOverlapTransition(tr) &&
      remainingTicks >= 0 &&
      remainingTicks < dur
    ) {
      const p = Math.max(0, Math.min(1, 1 - remainingTicks / dur));
      transAlpha = Math.min(transAlpha, 1 - p);
      transKindId = TRANSITION_KIND_ID[tr.kind] ?? 0;
      transProg = p;
      isIncoming = false;
    }
  }
  const alpha = Math.min(fadeAlpha, transAlpha);
  return { alpha, fadeAlpha, transAlpha, transKindId, transProg, isIncoming };
}

export function computeClipTransitionAlpha(
  clip: TimelineClip,
  transitions: readonly ClipTransition[],
  playheadTicks: Ticks
): number {
  return resolveLayerTransitionState(clip, transitions, playheadTicks).alpha;
}

export const LAYER_UNIFORM_NAMES = [
  'u_baseTex', 'u_layerTex', 'u_maskTex', 'u_aiMaskTex', 'u_aiMaskEnabled', 'u_canvasSize', 'u_mediaSize', 'u_fittedSize', 'u_translate',
  'u_scale', 'u_rotationRad', 'u_crop', 'u_opacity', 'u_blendMode', 'u_maskShape',
  'u_maskCenter', 'u_maskSize', 'u_maskFeather', 'u_maskInvert', 'u_keyEnabled',
  'u_keyTarget', 'u_keyTolerance', 'u_keySoftness', 'u_keyInvert', 'u_exposure',
  'u_contrast', 'u_highlights', 'u_shadows', 'u_blacks', 'u_saturation', 'u_temp',
  'u_tint', 'u_shadowTemp', 'u_shadowTint', 'u_highlightTemp', 'u_highlightTint',
  'u_grainAmount', 'u_grainSize', 'u_halation', 'u_deflicker', 'u_frameSeed', 'u_isAdjustment',
  'u_lutTex', 'u_lutSize', 'u_lutIntensity', 'u_lutDomainMin', 'u_lutDomainMax',
  'u_transKind', 'u_transProg', 'u_transIn', 'u_transAlpha',
] as const;

export function compileGlShader(
  gl: WebGL2RenderingContext,
  type: number,
  src: string
): WebGLShader {
  const sh = gl.createShader(type)!;
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    const info = gl.getShaderInfoLog(sh);
    gl.deleteShader(sh);
    throw new Error(`WebGL2 shader error: ${info}`);
  }
  return sh;
}

export function buildGlProgram(
  gl: WebGL2RenderingContext,
  vsSrc: string,
  fsSrc: string
): WebGLProgram {
  const vs = compileGlShader(gl, gl.VERTEX_SHADER, vsSrc);
  const fs = compileGlShader(gl, gl.FRAGMENT_SHADER, fsSrc);
  const prog = gl.createProgram()!;
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    throw new Error(`WebGL2 link error: ${gl.getProgramInfoLog(prog)}`);
  }
  return prog;
}

export function createLinearClampTexture(gl: WebGL2RenderingContext): WebGLTexture {
  const tex = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  return tex;
}

export function parseHexColorRgb(hex?: string): [number, number, number] {
  if (typeof hex !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(hex)) {
    return [0, 0, 0];
  }
  const r = parseInt(hex.slice(1, 3), 16) / 255;
  const g = parseInt(hex.slice(3, 5), 16) / 255;
  const b = parseInt(hex.slice(5, 7), 16) / 255;
  return [r, g, b];
}

export function getSourceDims(
  el: HTMLVideoElement | HTMLImageElement | HTMLCanvasElement
): [number, number] {
  if (typeof HTMLVideoElement !== 'undefined' && el instanceof HTMLVideoElement) {
    return el.readyState >= 2 ? [el.videoWidth, el.videoHeight] : [0, 0];
  }
  if (typeof HTMLCanvasElement !== 'undefined' && el instanceof HTMLCanvasElement) {
    return [el.width, el.height];
  }
  const img = el as HTMLImageElement;
  return img.complete && img.naturalWidth > 0 ? [img.naturalWidth, img.naturalHeight] : [0, 0];
}
