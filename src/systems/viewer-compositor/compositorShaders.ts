export { BLIT_FRAGMENT_SHADER, COMPOSITOR_VERTEX_SHADER } from './compositorShaderLib';
import { SHADER_COLOR_MATH, SHADER_LUT_MATH } from './compositorShaderLib';

export const LAYER_FRAGMENT_SHADER = `#version 300 es
precision highp float;

in vec2 v_uv;
out vec4 outColor;

uniform sampler2D u_baseTex;
uniform sampler2D u_layerTex;
uniform sampler2D u_maskTex;
uniform sampler2D u_aiMaskTex;
uniform int u_aiMaskEnabled;
uniform vec2 u_canvasSize;
uniform vec2 u_mediaSize;
uniform vec2 u_fittedSize;

uniform vec2 u_translate;
uniform vec2 u_scale;
uniform float u_rotationRad;
uniform vec4 u_crop; // left, top, right, bottom (0..1)
uniform float u_opacity;
uniform int u_blendMode; // 0=normal, 1=screen, 2=multiply, 3=overlay

uniform int u_maskShape; // 0=none, 1=rect, 2=ellipse, 3=polygon/lasso tex
uniform vec2 u_maskCenter;
uniform vec2 u_maskSize;
uniform float u_maskFeather;
uniform int u_maskInvert;

uniform int u_keyEnabled;
uniform vec3 u_keyTarget;
uniform float u_keyTolerance;
uniform float u_keySoftness;
uniform int u_keyInvert;

uniform float u_exposure;
uniform float u_contrast;
uniform float u_highlights;
uniform float u_shadows;
uniform float u_blacks;
uniform float u_saturation;
uniform float u_temp;
uniform float u_tint;
uniform float u_shadowTemp;
uniform float u_shadowTint;
uniform float u_highlightTemp;
uniform float u_highlightTint;
uniform float u_grainAmount;
uniform float u_grainSize;
uniform float u_halation;
uniform float u_deflicker;
uniform float u_frameSeed;
uniform int u_isAdjustment;

uniform int u_transKind; // -1=none, 0=dissolve, 1=dip-black, 2=dip-white, 3=wipe-left, 4=wipe-right, 5=slide-left, 6=zoom-dissolve, 7=flash-white
uniform float u_transProg;
uniform int u_transIn;
uniform float u_transAlpha;

${SHADER_COLOR_MATH}
${SHADER_LUT_MATH}

vec3 applyGrade(vec3 srgb) {
  vec3 lin = srgbToLinear(srgb);
  if (abs(u_exposure) > 0.0001) lin *= pow(2.0, u_exposure);

  if (abs(u_temp) > 0.001 || abs(u_tint) > 0.001) {
    float temp = u_temp / 100.0;
    float tnt = u_tint / 100.0;
    vec3 w = vec3(exp(temp * 0.34 + tnt * 0.14), exp(-tnt * 0.24), exp(-temp * 0.34 + tnt * 0.14));
    lin *= (w / dot(w, vec3(0.2126, 0.7152, 0.0722)));
  }

  vec3 lab = linearRgbToOklab(lin);
  float L = lab.x, A = lab.y, B = lab.z;
  float origL = clamp(L, 0.0, 1.2);

  if (abs(u_blacks) > 0.001) L += (u_blacks / 100.0) * 0.14 * pow(1.0 - clamp(origL, 0.0, 1.0), 2.5);
  if (abs(u_shadows) > 0.001) {
    float shMask = (1.0 - smoothstep(0.14, 0.68, origL)) * smoothstep(0.0, 0.06, origL + 0.02);
    L += (u_shadows / 100.0) * 0.20 * shMask;
  }
  if (abs(u_highlights) > 0.001) L += (u_highlights / 100.0) * 0.20 * smoothstep(0.32, 0.90, origL);
  if (abs(u_contrast) > 0.001) L = 0.55 + (L - 0.55) * pow(2.0, (u_contrast / 100.0) * 0.65);

  if (L > 0.92) L = 0.92 + 0.08 * (1.0 - exp(-(L - 0.92) / 0.08));
  L = clamp(L, 0.0, 1.0);

  if (abs(u_shadowTemp) > 0.001 || abs(u_shadowTint) > 0.001 ||
      abs(u_highlightTemp) > 0.001 || abs(u_highlightTint) > 0.001) {
    float wShadow = (1.0 - smoothstep(0.15, 0.62, L)) * smoothstep(0.0, 0.05, L);
    float wHigh = smoothstep(0.38, 0.88, L);
    A += ((u_shadowTint / 100.0) * wShadow + (u_highlightTint / 100.0) * wHigh) * 0.055;
    B += ((u_shadowTemp / 100.0) * wShadow + (u_highlightTemp / 100.0) * wHigh) * 0.055;
  }

  if (abs(u_saturation) > 0.001) {
    float satNorm = u_saturation / 100.0;
    float satScale = max(0.0, 1.0 + satNorm * (satNorm >= 0.0 ? 0.85 : 1.0));
    A *= satScale;
    B *= satScale;
  }

  if (u_deflicker > 0.001) {
    float df = clamp(u_deflicker / 100.0, 0.0, 1.0);
    float targetL = mix(L, 0.50 + (L - 0.50) * 0.86, df * 0.65);
    float micro = (fract(sin(u_frameSeed * 12.9898) * 43758.5453) - 0.5) * 0.008 * df;
    L = clamp(targetL - micro, 0.0, 1.0);
  }

  return linearToSrgb(oklabToLinearRgb(vec3(L, A, B)));
}

float hash21(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

vec3 applyFilmFinisher(vec3 gradedSrgb, vec2 sampleUv) {
  vec3 outCol = gradedSrgb;
  if (u_halation > 0.001) {
    vec2 stepPx = vec2(4.0) / max(vec2(1.0), u_canvasSize);
    vec3 hSum = vec3(0.0);
    for (int i = 0; i < 4; i++) {
      vec2 off = vec2(i == 0 || i == 2 ? -stepPx.x : stepPx.x, i < 2 ? -stepPx.y : stepPx.y);
      vec3 tap = srgbToLinear(texture(u_layerTex, clamp(sampleUv + off, 0.0, 1.0)).rgb);
      float lum = dot(tap, vec3(0.2126, 0.7152, 0.0722));
      hSum += tap * smoothstep(0.66, 1.0, lum);
    }
    vec3 lin = srgbToLinear(outCol);
    lin += (hSum * 0.25) * vec3(1.0, 0.28, 0.08) * (u_halation / 100.0) * 0.85;
    outCol = linearToSrgb(lin);
  }
  if (u_grainAmount > 0.001) {
    float cellPx = max(1.0, u_grainSize / 33.0);
    vec2 cell = floor(gl_FragCoord.xy / cellPx);
    float n1 = hash21(cell + vec2(u_frameSeed * 0.37, u_frameSeed * 0.71));
    float n2 = hash21(cell + vec2(u_frameSeed * 0.19 + 17.0, u_frameSeed * 0.53 + 9.0));
    float noise = n1 - n2;
    float luma = dot(outCol, vec3(0.2126, 0.7152, 0.0722));
    float midWeight = 0.25 + 3.0 * luma * (1.0 - luma);
    outCol = clamp(outCol + vec3(noise * (u_grainAmount / 100.0) * 0.10 * midWeight), 0.0, 1.0);
  }
  return outCol;
}

float evalMask(vec2 uv) {
  if (u_maskShape == 0) return 1.0;
  if (u_maskShape == 3) {
    float texAlpha = texture(u_maskTex, vec2(uv.x, 1.0 - uv.y)).r;
    return u_maskInvert == 1 ? (1.0 - texAlpha) : texAlpha;
  }
  vec2 halfSize = max(vec2(0.005), u_maskSize * 0.5);
  vec2 p = uv - u_maskCenter;
  float feather = max(0.001, u_maskFeather);
  float dist = 0.0;
  if (u_maskShape == 1) {
    vec2 d = abs(p) - halfSize;
    dist = length(max(d, 0.0)) + min(max(d.x, d.y), 0.0);
  } else {
    vec2 q = p / halfSize;
    dist = (length(q) - 1.0) * min(halfSize.x, halfSize.y);
  }
  float alpha = 1.0 - smoothstep(-feather, feather, dist);
  return u_maskInvert == 1 ? (1.0 - alpha) : alpha;
}

float evalAiMask(vec2 uv) {
  if (u_aiMaskEnabled == 0) return 1.0;
  vec2 mUv = vec2(uv.x, 1.0 - uv.y);
  float a = texture(u_aiMaskTex, mUv).r;
  if (u_maskFeather > 0.0025) {
    vec2 texel = (u_maskFeather * 12.0) / max(vec2(1.0), u_mediaSize);
    float sum = a * 0.25;
    sum += texture(u_aiMaskTex, clamp(mUv + vec2(texel.x, 0.0), 0.0, 1.0)).r * 0.125;
    sum += texture(u_aiMaskTex, clamp(mUv - vec2(texel.x, 0.0), 0.0, 1.0)).r * 0.125;
    sum += texture(u_aiMaskTex, clamp(mUv + vec2(0.0, texel.y), 0.0, 1.0)).r * 0.125;
    sum += texture(u_aiMaskTex, clamp(mUv - vec2(0.0, texel.y), 0.0, 1.0)).r * 0.125;
    sum += texture(u_aiMaskTex, clamp(mUv + vec2(texel.x, texel.y), 0.0, 1.0)).r * 0.0625;
    sum += texture(u_aiMaskTex, clamp(mUv + vec2(-texel.x, texel.y), 0.0, 1.0)).r * 0.0625;
    sum += texture(u_aiMaskTex, clamp(mUv + vec2(texel.x, -texel.y), 0.0, 1.0)).r * 0.0625;
    sum += texture(u_aiMaskTex, clamp(mUv + vec2(-texel.x, -texel.y), 0.0, 1.0)).r * 0.0625;
    a = sum;
  }
  return u_maskInvert == 1 ? (1.0 - a) : a;
}

float evalColorKey(vec3 srcSrgb) {
  if (u_keyEnabled == 0) return 1.0;
  vec3 srcLab = linearRgbToOklab(srgbToLinear(srcSrgb));
  vec3 tgtLab = linearRgbToOklab(srgbToLinear(u_keyTarget));
  float tgtChroma = length(tgtLab.yz);
  float lWeight = mix(1.0, 0.38, smoothstep(0.02, 0.10, tgtChroma));
  float cWeight = mix(1.2, 2.35, smoothstep(0.02, 0.10, tgtChroma));
  float dL = (srcLab.x - tgtLab.x) * lWeight;
  vec2 dAB = (srcLab.yz - tgtLab.yz) * cWeight;
  float dist = sqrt(dL * dL + dot(dAB, dAB));
  float tol = (u_keyTolerance / 100.0) * 0.55;
  float soft = max(0.002, (u_keySoftness / 100.0) * 0.35);
  float keyAlpha = smoothstep(tol, tol + soft, dist);
  return u_keyInvert == 1 ? (1.0 - keyAlpha) : keyAlpha;
}

vec3 applyBlend(vec3 base, vec3 top) {
  if (u_blendMode == 1) return 1.0 - (1.0 - base) * (1.0 - top);
  if (u_blendMode == 2) return base * top;
  if (u_blendMode == 3) {
    vec3 lo = 2.0 * base * top;
    vec3 hi = 1.0 - 2.0 * (1.0 - base) * (1.0 - top);
    return mix(lo, hi, step(vec3(0.5), base));
  }
  return top;
}

void main() {
  vec4 base = texture(u_baseTex, v_uv);
  if (u_mediaSize.x <= 1.0 || u_mediaSize.y <= 1.0) {
    outColor = base;
    return;
  }

  vec2 canvasPx = (v_uv - 0.5) * u_canvasSize - u_translate;
  if (u_transKind == 5) {
    float slideShift = u_transIn == 1 ? (1.0 - u_transProg) * u_canvasSize.x : -u_transProg * u_canvasSize.x;
    canvasPx.x -= slideShift;
  }
  float c = cos(-u_rotationRad);
  float s = sin(-u_rotationRad);
  vec2 rotPx = vec2(canvasPx.x * c - canvasPx.y * s, canvasPx.x * s + canvasPx.y * c);
  float zoomMul = u_transKind == 6 ? (u_transIn == 1 ? 1.0 + 0.18 * (1.0 - u_transProg) : 1.0 + 0.18 * u_transProg) : 1.0;
  vec2 unscaledPx = rotPx / (max(vec2(0.01), u_scale) * zoomMul);
  vec2 mediaUv = unscaledPx / max(vec2(1.0), u_fittedSize) + 0.5;

  if (mediaUv.x < u_crop.x || mediaUv.x > (1.0 - u_crop.z) ||
      mediaUv.y < u_crop.y || mediaUv.y > (1.0 - u_crop.w)) {
    outColor = base;
    return;
  }

  float maskAlpha = evalMask(mediaUv) * evalAiMask(mediaUv);
  float alpha = clamp(u_opacity * maskAlpha, 0.0, 1.0);
  if (alpha <= 0.0001) {
    outColor = base;
    return;
  }

  vec2 sampleUv = u_isAdjustment == 1 ? v_uv : vec2(mediaUv.x, 1.0 - mediaUv.y);
  vec4 sampleCol = texture(u_layerTex, sampleUv);
  if (sampleCol.a <= 0.001) {
    outColor = base;
    return;
  }
  float keyAlpha = evalColorKey(sampleCol.rgb);
  float baseAlpha = clamp(alpha * keyAlpha * sampleCol.a, 0.0, 1.0);
  if (baseAlpha <= 0.0001) {
    outColor = base;
    return;
  }

  vec3 graded = applyFilmFinisher(applyGrade(applyCubeLutStrip(sampleCol.rgb)), sampleUv);
  float outAlpha = clamp(baseAlpha * u_transAlpha, 0.0, 1.0);
  if (u_transKind == 2) {
    float whiteAmt = u_transIn == 1 ? (1.0 - u_transProg) : u_transProg;
    graded = mix(graded, vec3(1.0), smoothstep(0.0, 1.0, whiteAmt));
    outAlpha = baseAlpha;
  } else if (u_transKind == 3) {
    float edge = smoothstep(u_transProg - 0.02, u_transProg + 0.02, v_uv.x);
    float wipeMask = u_transIn == 1 ? (1.0 - edge) : edge;
    outAlpha = baseAlpha * wipeMask;
  } else if (u_transKind == 4) {
    float edge = smoothstep((1.0 - u_transProg) - 0.02, (1.0 - u_transProg) + 0.02, v_uv.x);
    float wipeMask = u_transIn == 1 ? edge : (1.0 - edge);
    outAlpha = baseAlpha * wipeMask;
  } else if (u_transKind == 5) {
    outAlpha = baseAlpha;
  } else if (u_transKind == 7) {
    float flash = u_transIn == 1 ? (1.0 - u_transProg) : u_transProg;
    graded = clamp(graded + vec3(flash * 0.95), 0.0, 1.0);
  }
  if (outAlpha <= 0.0001) {
    outColor = base;
    return;
  }
  vec3 blended = applyBlend(base.rgb, graded);
  outColor = vec4(mix(base.rgb, blended, outAlpha), 1.0);
}
`;
