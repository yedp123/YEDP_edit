import { DEFAULT_GRADE, GradeParams } from '../../contracts';

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0.0, 1.0);
  return t * t * (3.0 - 2.0 * t);
}

export function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

export function linearToSrgb(c: number): number {
  const v = Math.max(0.0, c);
  const s = v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1.0 / 2.4) - 0.055;
  return clamp(s, 0.0, 1.0);
}

export function linearRgbToOklab(r: number, g: number, b: number): [number, number, number] {
  const l = Math.max(0.0, 0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.max(0.0, 0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.max(0.0, 0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);

  const l_ = Math.cbrt(l);
  const m_ = Math.cbrt(m);
  const s_ = Math.cbrt(s);

  return [
    0.2104542553 * l_ + 0.7936177850 * m_ - 0.0040720468 * s_,
    1.9779984951 * l_ - 2.4285922050 * m_ + 0.4505937099 * s_,
    0.0259040371 * l_ + 0.7827717662 * m_ - 0.8086757660 * s_,
  ];
}

export function oklabToLinearRgb(L: number, A: number, B: number): [number, number, number] {
  const l_ = L + 0.3963377774 * A + 0.2158037573 * B;
  const m_ = L - 0.1055613458 * A - 0.0638541728 * B;
  const s_ = L - 0.0894841775 * A - 1.2914855480 * B;

  const l = l_ * l_ * l_;
  const m = m_ * m_ * m_;
  const s = s_ * s_ * s_;

  return [
    Math.max(0.0, +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    Math.max(0.0, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    Math.max(0.0, -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s),
  ];
}

/**
 * Interpolates between identity DEFAULT_GRADE (strength=0) and full grade (strength=100)
 * in 0ms without altering the stored slider values.
 */
export function resolveEffectiveGrade(p: GradeParams): GradeParams {
  const t = clamp(p.strength / 100, 0, 1);
  if (t >= 0.9999) return p;
  if (t <= 0.0001) return { ...DEFAULT_GRADE, strength: p.strength };
  return {
    exposure: p.exposure * t,
    contrast: p.contrast * t,
    highlights: p.highlights * t,
    shadows: p.shadows * t,
    blacks: p.blacks * t,
    saturation: p.saturation * t,
    temperature: p.temperature * t,
    tint: p.tint * t,
    shadowTemp: p.shadowTemp * t,
    shadowTint: p.shadowTint * t,
    highlightTemp: p.highlightTemp * t,
    highlightTint: p.highlightTint * t,
    strength: p.strength,
    grainAmount: (p.grainAmount ?? 0) * t,
    grainSize: p.grainSize ?? 50,
    halation: (p.halation ?? 0) * t,
    deflicker: (p.deflicker ?? 0) * t,
    lutPath: p.lutPath ?? null,
    lutName: p.lutName ?? null,
    lutIntensity: (p.lutIntensity ?? 100) * t,
  };
}

/**
 * Exact CPU implementation of the WebGL2 color grading shader.
 * Inputs & outputs are normalized sRGB [0..1].
 */
export function gradeRgbPixel(
  srgbR: number,
  srgbG: number,
  srgbB: number,
  rawParams: GradeParams
): [number, number, number] {
  if (isDefaultGrade(rawParams)) {
    return [clamp(srgbR, 0, 1), clamp(srgbG, 0, 1), clamp(srgbB, 0, 1)];
  }
  const p = resolveEffectiveGrade(rawParams);
  let r = srgbToLinear(srgbR);
  let g = srgbToLinear(srgbG);
  let b = srgbToLinear(srgbB);

  if (p.exposure !== 0) {
    const evGain = Math.pow(2.0, p.exposure);
    r *= evGain;
    g *= evGain;
    b *= evGain;
  }

  if (p.temperature !== 0 || p.tint !== 0) {
    const temp = p.temperature / 100.0;
    const tnt = p.tint / 100.0;
    const rW = Math.exp(temp * 0.34 + tnt * 0.14);
    const gW = Math.exp(-tnt * 0.24);
    const bW = Math.exp(-temp * 0.34 + tnt * 0.14);
    const lumaNorm = 0.2126 * rW + 0.7152 * gW + 0.0722 * bW;
    r *= rW / lumaNorm;
    g *= gW / lumaNorm;
    b *= bW / lumaNorm;
  }

  let [L, A, B] = linearRgbToOklab(r, g, b);
  const origL = clamp(L, 0.0, 1.2);

  if (p.blacks !== 0) {
    const toeMask = Math.pow(1.0 - clamp(origL, 0.0, 1.0), 2.5);
    L += (p.blacks / 100.0) * 0.14 * toeMask;
  }

  if (p.shadows !== 0) {
    const shMask = (1.0 - smoothstep(0.14, 0.68, origL)) * smoothstep(0.0, 0.06, origL + 0.02);
    L += (p.shadows / 100.0) * 0.20 * shMask;
  }

  if (p.highlights !== 0) {
    const hiMask = smoothstep(0.32, 0.90, origL);
    L += (p.highlights / 100.0) * 0.20 * hiMask;
  }

  if (p.contrast !== 0) {
    const pivot = 0.55;
    const cFactor = Math.pow(2.0, (p.contrast / 100.0) * 0.65);
    L = pivot + (L - pivot) * cFactor;
  }

  if (L > 0.92) {
    const excess = L - 0.92;
    L = 0.92 + 0.08 * (1.0 - Math.exp(-excess / 0.08));
  }
  L = clamp(L, 0.0, 1.0);

  if (p.shadowTemp !== 0 || p.shadowTint !== 0 || p.highlightTemp !== 0 || p.highlightTint !== 0) {
    const blackGuard = smoothstep(0.0, 0.05, L);
    const wShadow = (1.0 - smoothstep(0.15, 0.62, L)) * blackGuard;
    const wHigh = smoothstep(0.38, 0.88, L);
    A += ((p.shadowTint / 100.0) * wShadow + (p.highlightTint / 100.0) * wHigh) * 0.055;
    B += ((p.shadowTemp / 100.0) * wShadow + (p.highlightTemp / 100.0) * wHigh) * 0.055;
  }

  if (p.saturation !== 0) {
    const satNorm = p.saturation / 100.0;
    const satScale = Math.max(0.0, 1.0 + satNorm * (satNorm >= 0 ? 0.85 : 1.0));
    A *= satScale;
    B *= satScale;
  }

  const [outLinR, outLinG, outLinB] = oklabToLinearRgb(L, A, B);
  return [linearToSrgb(outLinR), linearToSrgb(outLinG), linearToSrgb(outLinB)];
}

export function isDefaultGrade(p: GradeParams): boolean {
  const eff = resolveEffectiveGrade(p);
  return (
    Math.abs(eff.exposure) < 0.001 &&
    Math.abs(eff.contrast) < 0.001 &&
    Math.abs(eff.highlights) < 0.001 &&
    Math.abs(eff.shadows) < 0.001 &&
    Math.abs(eff.blacks) < 0.001 &&
    Math.abs(eff.saturation) < 0.001 &&
    Math.abs(eff.temperature) < 0.001 &&
    Math.abs(eff.tint) < 0.001 &&
    Math.abs(eff.shadowTemp) < 0.001 &&
    Math.abs(eff.shadowTint) < 0.001 &&
    Math.abs(eff.highlightTemp) < 0.001 &&
    Math.abs(eff.highlightTint) < 0.001 &&
    Math.abs(eff.grainAmount ?? 0) < 0.001 &&
    Math.abs(eff.halation ?? 0) < 0.001 &&
    Math.abs(eff.deflicker ?? 0) < 0.001 &&
    !(Boolean(eff.lutPath && eff.lutPath.trim()) && (eff.lutIntensity ?? 100) > 0.001)
  );
}

/**
 * Computes a neutral perceptual auto-balance patch from an RGBA pixel buffer.
 */
export function computeAutoBalanceGrade(rgba: Uint8ClampedArray | Uint8Array): Partial<GradeParams> {
  const pixelCount = Math.floor(rgba.length / 4);
  if (pixelCount === 0) return {};

  const stride = Math.max(1, Math.floor(pixelCount / 1200));
  let sumL = 0;
  let sumA = 0;
  let sumB = 0;
  let count = 0;
  const lVals: number[] = [];

  for (let i = 0; i < pixelCount; i += stride) {
    const idx = i * 4;
    const r = srgbToLinear((rgba[idx] ?? 0) / 255);
    const g = srgbToLinear((rgba[idx + 1] ?? 0) / 255);
    const b = srgbToLinear((rgba[idx + 2] ?? 0) / 255);
    const [L, A, B] = linearRgbToOklab(r, g, b);
    sumL += L;
    sumA += A;
    sumB += B;
    lVals.push(L);
    count += 1;
  }

  if (count === 0) return {};
  const meanL = sumL / count;
  const meanA = sumA / count;
  const meanB = sumB / count;
  let varL = 0;
  for (const l of lVals) varL += (l - meanL) * (l - meanL);
  const stdL = Math.sqrt(varL / count);

  const exposure = clamp(Math.round(((0.52 - meanL) * 1.8) * 20) / 20, -1.2, 1.2);
  const contrast = clamp(Math.round((0.18 - stdL) * 180), -30, 35);
  const temperature = clamp(Math.round(-meanB * 450), -45, 45);
  const tint = clamp(Math.round(-meanA * 450), -45, 45);

  return { exposure, contrast, temperature, tint, strength: 100 };
}

export function formatKelvinOffset(tempSlider: number): string {
  const k = Math.round(tempSlider * 20);
  return k > 0 ? `+${k} K` : k < 0 ? `${k} K` : '0 K';
}
