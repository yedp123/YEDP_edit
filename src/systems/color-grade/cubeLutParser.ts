export interface ParsedCubeLut {
  readonly title: string | null;
  readonly size: number;
  readonly domainMin: readonly [number, number, number];
  readonly domainMax: readonly [number, number, number];
  readonly tableFloat: Float32Array;
  readonly stripWidth: number;
  readonly stripHeight: number;
  readonly stripRgba8: Uint8Array;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function packStripRgba8(tableFloat: Float32Array, size: number): Uint8Array {
  const stripWidth = size * size;
  const stripHeight = size;
  const rgba = new Uint8Array(stripWidth * stripHeight * 4);

  for (let bIdx = 0; bIdx < size; bIdx++) {
    for (let gIdx = 0; gIdx < size; gIdx++) {
      for (let rIdx = 0; rIdx < size; rIdx++) {
        const srcIdx = ((bIdx * size + gIdx) * size + rIdx) * 3;
        const x = bIdx * size + rIdx;
        const y = gIdx;
        const dstIdx = (y * stripWidth + x) * 4;
        rgba[dstIdx] = Math.round(clamp01(tableFloat[srcIdx] ?? 0) * 255);
        rgba[dstIdx + 1] = Math.round(clamp01(tableFloat[srcIdx + 1] ?? 0) * 255);
        rgba[dstIdx + 2] = Math.round(clamp01(tableFloat[srcIdx + 2] ?? 0) * 255);
        rgba[dstIdx + 3] = 255;
      }
    }
  }
  return rgba;
}

function expand1DLutTo3D(
  table1D: Float32Array,
  size1D: number,
  targetSize = 33
): Float32Array {
  const out = new Float32Array(targetSize * targetSize * targetSize * 3);
  const sample1D = (tNorm: number, ch: 0 | 1 | 2): number => {
    const pos = clamp01(tNorm) * (size1D - 1);
    const i0 = Math.floor(pos);
    const i1 = Math.min(size1D - 1, i0 + 1);
    const frac = pos - i0;
    const v0 = table1D[i0 * 3 + ch] ?? 0;
    const v1 = table1D[i1 * 3 + ch] ?? 0;
    return v0 + (v1 - v0) * frac;
  };

  const denom = targetSize - 1;
  for (let bIdx = 0; bIdx < targetSize; bIdx++) {
    const bVal = sample1D(bIdx / denom, 2);
    for (let gIdx = 0; gIdx < targetSize; gIdx++) {
      const gVal = sample1D(gIdx / denom, 1);
      for (let rIdx = 0; rIdx < targetSize; rIdx++) {
        const rVal = sample1D(rIdx / denom, 0);
        const dst = ((bIdx * targetSize + gIdx) * targetSize + rIdx) * 3;
        out[dst] = rVal;
        out[dst + 1] = gVal;
        out[dst + 2] = bVal;
      }
    }
  }
  return out;
}

export function parseCubeLut(cubeText: string): ParsedCubeLut {
  let title: string | null = null;
  let size3D = 0;
  let size1D = 0;
  let domainMin: [number, number, number] = [0, 0, 0];
  let domainMax: [number, number, number] = [1, 1, 1];
  const rawValues: number[] = [];

  const lines = cubeText.split(/\r?\n/);
  for (const rawLine of lines) {
    const hashIdx = rawLine.indexOf('#');
    const clean = (hashIdx >= 0 ? rawLine.slice(0, hashIdx) : rawLine).trim();
    if (!clean) continue;

    if (/^TITLE\b/i.test(clean)) {
      const m = clean.match(/^TITLE\s+"?([^"]*)"?/i);
      if (m && m[1]?.trim()) title = m[1].trim();
      continue;
    }
    if (/^LUT_3D_SIZE\b/i.test(clean)) {
      const val = Number(clean.split(/\s+/)[1]);
      if (!Number.isInteger(val) || val < 2 || val > 65) {
        throw new Error(`Unsupported LUT_3D_SIZE "${clean}" (expected integer 2..65).`);
      }
      size3D = val;
      continue;
    }
    if (/^LUT_1D_SIZE\b/i.test(clean)) {
      const val = Number(clean.split(/\s+/)[1]);
      if (!Number.isInteger(val) || val < 2 || val > 4096) {
        throw new Error(`Unsupported LUT_1D_SIZE "${clean}" (expected integer 2..4096).`);
      }
      size1D = val;
      continue;
    }
    if (/^DOMAIN_MIN\b/i.test(clean)) {
      const parts = clean.split(/\s+/).slice(1).map(Number);
      if (parts.length === 3 && parts.every(Number.isFinite)) {
        domainMin = [parts[0]!, parts[1]!, parts[2]!];
      }
      continue;
    }
    if (/^DOMAIN_MAX\b/i.test(clean)) {
      const parts = clean.split(/\s+/).slice(1).map(Number);
      if (parts.length === 3 && parts.every(Number.isFinite)) {
        domainMax = [parts[0]!, parts[1]!, parts[2]!];
      }
      continue;
    }
    if (/^(?:LUT_1D_INPUT_RANGE|LUT_3D_INPUT_RANGE)\b/i.test(clean)) {
      continue;
    }

    const parts = clean.split(/\s+/);
    if (parts.length >= 3) {
      const r = Number(parts[0]);
      const g = Number(parts[1]);
      const b = Number(parts[2]);
      if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
        rawValues.push(r, g, b);
      }
    }
  }

  const tripletCount = Math.floor(rawValues.length / 3);
  if (size3D > 0) {
    const expected = size3D * size3D * size3D;
    if (tripletCount !== expected) {
      throw new Error(
        `Invalid .cube LUT: expected ${expected} RGB entries for size ${size3D}, got ${tripletCount}.`
      );
    }
    const tableFloat = new Float32Array(rawValues);
    return {
      title,
      size: size3D,
      domainMin,
      domainMax,
      tableFloat,
      stripWidth: size3D * size3D,
      stripHeight: size3D,
      stripRgba8: packStripRgba8(tableFloat, size3D),
    };
  }

  if (size1D > 0) {
    if (tripletCount !== size1D) {
      throw new Error(
        `Invalid 1D .cube LUT: expected ${size1D} RGB entries, got ${tripletCount}.`
      );
    }
    const size = 33;
    const tableFloat = expand1DLutTo3D(new Float32Array(rawValues), size1D, size);
    return {
      title,
      size,
      domainMin,
      domainMax,
      tableFloat,
      stripWidth: size * size,
      stripHeight: size,
      stripRgba8: packStripRgba8(tableFloat, size),
    };
  }

  throw new Error('Invalid .cube file: missing LUT_3D_SIZE or LUT_1D_SIZE.');
}

export function sampleParsedCubeLutTrilinear(
  lut: ParsedCubeLut,
  srgbR: number,
  srgbG: number,
  srgbB: number
): [number, number, number] {
  const n = lut.size;
  const [minR, minG, minB] = lut.domainMin;
  const [maxR, maxG, maxB] = lut.domainMax;
  const nr = clamp01((srgbR - minR) / Math.max(1e-5, maxR - minR));
  const ng = clamp01((srgbG - minG) / Math.max(1e-5, maxG - minG));
  const nb = clamp01((srgbB - minB) / Math.max(1e-5, maxB - minB));

  const rx = nr * (n - 1);
  const gy = ng * (n - 1);
  const bz = nb * (n - 1);

  const r0 = Math.floor(rx);
  const g0 = Math.floor(gy);
  const b0 = Math.floor(bz);
  const r1 = Math.min(n - 1, r0 + 1);
  const g1 = Math.min(n - 1, g0 + 1);
  const b1 = Math.min(n - 1, b0 + 1);

  const fr = rx - r0;
  const fg = gy - g0;
  const fb = bz - b0;

  const t = lut.tableFloat;
  const idx = (ri: number, gi: number, bi: number): number => ((bi * n + gi) * n + ri) * 3;
  const lerp = (a: number, b: number, f: number): number => a + (b - a) * f;

  const out: [number, number, number] = [0, 0, 0];
  for (let ch = 0; ch < 3; ch++) {
    const c000 = t[idx(r0, g0, b0) + ch] ?? 0;
    const c100 = t[idx(r1, g0, b0) + ch] ?? 0;
    const c010 = t[idx(r0, g1, b0) + ch] ?? 0;
    const c110 = t[idx(r1, g1, b0) + ch] ?? 0;
    const c001 = t[idx(r0, g0, b1) + ch] ?? 0;
    const c101 = t[idx(r1, g0, b1) + ch] ?? 0;
    const c011 = t[idx(r0, g1, b1) + ch] ?? 0;
    const c111 = t[idx(r1, g1, b1) + ch] ?? 0;

    const c00 = lerp(c000, c100, fr);
    const c10 = lerp(c010, c110, fr);
    const c01 = lerp(c001, c101, fr);
    const c11 = lerp(c011, c111, fr);
    const c0 = lerp(c00, c10, fg);
    const c1 = lerp(c01, c11, fg);
    out[ch] = clamp01(lerp(c0, c1, fb));
  }
  return out;
}
