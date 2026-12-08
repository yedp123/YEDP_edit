/**
 * Exact Arbitrary-Length Bluestein FFT & MDX-Net Stereo STFT / ISTFT
 *
 * Supports non-power-of-2 MDX-Net STFT sizes (e.g., n_fft = 7680, 6144, 5120)
 * in O(N log N) time with exact overlap-add COLA window normalization.
 */

function nextPow2(n: number): number {
  let p = 1;
  while (p < n) p <<= 1;
  return p;
}

function radix2FftInPlace(re: Float64Array, im: Float64Array, inverse: boolean): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const tr = re[i]!;
      re[i] = re[j]!;
      re[j] = tr;
      const ti = im[i]!;
      im[i] = im[j]!;
      im[j] = ti;
    }
  }
  const sign = inverse ? 1 : -1;
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1;
    const ang = (sign * 2 * Math.PI) / len;
    const wLenR = Math.cos(ang);
    const wLenI = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let wr = 1;
      let wi = 0;
      for (let j = 0; j < half; j++) {
        const uR = re[i + j]!;
        const uI = im[i + j]!;
        const vR = re[i + j + half]! * wr - im[i + j + half]! * wi;
        const vI = re[i + j + half]! * wi + im[i + j + half]! * wr;
        re[i + j] = uR + vR;
        im[i + j] = uI + vI;
        re[i + j + half] = uR - vR;
        im[i + j + half] = uI - vI;
        const nextWr = wr * wLenR - wi * wLenI;
        wi = wr * wLenI + wi * wLenR;
        wr = nextWr;
      }
    }
  }
  if (inverse) {
    for (let i = 0; i < n; i++) {
      re[i] = re[i]! / n;
      im[i] = im[i]! / n;
    }
  }
}

export class BluesteinFftPlan {
  readonly n: number;
  private readonly m: number;
  private readonly cosTable: Float64Array;
  private readonly sinTable: Float64Array;
  private readonly bFftRe: Float64Array;
  private readonly bFftIm: Float64Array;
  private readonly aRe: Float64Array;
  private readonly aIm: Float64Array;

  constructor(n: number) {
    this.n = n;
    this.m = nextPow2(n * 2 - 1);
    this.cosTable = new Float64Array(n);
    this.sinTable = new Float64Array(n);
    const bRe = new Float64Array(this.m);
    const bIm = new Float64Array(this.m);

    for (let k = 0; k < n; k++) {
      const k2 = (k * k) % (2 * n);
      const angle = (Math.PI * k2) / n;
      const c = Math.cos(angle);
      const s = Math.sin(angle);
      this.cosTable[k] = c;
      this.sinTable[k] = s;
      bRe[k] = c;
      bIm[k] = s;
      if (k > 0) {
        bRe[this.m - k] = c;
        bIm[this.m - k] = s;
      }
    }
    radix2FftInPlace(bRe, bIm, false);
    this.bFftRe = bRe;
    this.bFftIm = bIm;
    this.aRe = new Float64Array(this.m);
    this.aIm = new Float64Array(this.m);
  }

  forwardReal(timeIn: Float32Array, outRe: Float32Array, outIm: Float32Array): void {
    const { n, m, cosTable, sinTable, bFftRe, bFftIm, aRe, aIm } = this;
    aRe.fill(0);
    aIm.fill(0);
    for (let k = 0; k < n; k++) {
      const x = timeIn[k]!;
      aRe[k] = x * cosTable[k]!;
      aIm[k] = -x * sinTable[k]!;
    }
    radix2FftInPlace(aRe, aIm, false);
    for (let i = 0; i < m; i++) {
      const ar = aRe[i]!;
      const ai = aIm[i]!;
      const br = bFftRe[i]!;
      const bi = bFftIm[i]!;
      aRe[i] = ar * br - ai * bi;
      aIm[i] = ar * bi + ai * br;
    }
    radix2FftInPlace(aRe, aIm, true);
    const limit = Math.min(n, outRe.length);
    for (let k = 0; k < limit; k++) {
      const c = cosTable[k]!;
      const s = sinTable[k]!;
      const cr = aRe[k]!;
      const ci = aIm[k]!;
      outRe[k] = cr * c + ci * s;
      outIm[k] = -cr * s + ci * c;
    }
  }

  inverseToReal(inRe: Float32Array, inIm: Float32Array, timeOut: Float32Array): void {
    const { n, m, cosTable, sinTable, bFftRe, bFftIm, aRe, aIm } = this;
    aRe.fill(0);
    aIm.fill(0);
    const half = n >> 1;
    const bins = inRe.length;
    for (let k = 0; k < n; k++) {
      let xr = 0;
      let xi = 0;
      if (k <= half) {
        if (k < bins) {
          xr = inRe[k]!;
          xi = inIm[k]!;
        }
      } else {
        const sym = n - k;
        if (sym < bins) {
          xr = inRe[sym]!;
          xi = -inIm[sym]!;
        }
      }
      // Conjugate input -> forward transform -> conjugate / n = inverse DFT
      const c = cosTable[k]!;
      const s = sinTable[k]!;
      aRe[k] = xr * c - xi * s;
      aIm[k] = -xr * s - xi * c;
    }
    radix2FftInPlace(aRe, aIm, false);
    for (let i = 0; i < m; i++) {
      const ar = aRe[i]!;
      const ai = aIm[i]!;
      const br = bFftRe[i]!;
      const bi = bFftIm[i]!;
      aRe[i] = ar * br - ai * bi;
      aIm[i] = ar * bi + ai * br;
    }
    radix2FftInPlace(aRe, aIm, true);
    const invN = 1 / n;
    for (let k = 0; k < n; k++) {
      const c = cosTable[k]!;
      const s = sinTable[k]!;
      const cr = aRe[k]!;
      const ci = aIm[k]!;
      timeOut[k] = (cr * c + ci * s) * invN;
    }
  }
}

export function createHannWindow(nFft: number): Float32Array {
  const win = new Float32Array(nFft);
  for (let i = 0; i < nFft; i++) {
    win[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / nFft));
  }
  return win;
}

export function computeMdxStftChunk(opts: {
  readonly leftPadded: Float32Array;
  readonly rightPadded: Float32Array;
  readonly startFrame: number;
  readonly nFft: number;
  readonly hopLength: number;
  readonly dimF: number;
  readonly dimT: number;
  readonly window: Float32Array;
  readonly plan: BluesteinFftPlan;
}): Float32Array {
  const { leftPadded, rightPadded, startFrame, nFft, hopLength, dimF, dimT, window, plan } = opts;
  const out = new Float32Array(4 * dimF * dimT);
  const frameBuf = new Float32Array(nFft);
  const re = new Float32Array(dimF);
  const im = new Float32Array(dimF);
  const planeStride = dimF * dimT;

  for (let t = 0; t < dimT; t++) {
    const sampleStart = (startFrame + t) * hopLength;

    // Left channel
    for (let i = 0; i < nFft; i++) {
      frameBuf[i] = (leftPadded[sampleStart + i] ?? 0) * window[i]!;
    }
    plan.forwardReal(frameBuf, re, im);
    for (let f = 0; f < dimF; f++) {
      const idx = f * dimT + t;
      out[idx] = re[f]!;
      out[planeStride + idx] = im[f]!;
    }

    // Right channel
    for (let i = 0; i < nFft; i++) {
      frameBuf[i] = (rightPadded[sampleStart + i] ?? 0) * window[i]!;
    }
    plan.forwardReal(frameBuf, re, im);
    for (let f = 0; f < dimF; f++) {
      const idx = f * dimT + t;
      out[2 * planeStride + idx] = re[f]!;
      out[3 * planeStride + idx] = im[f]!;
    }
  }
  return out;
}

export function accumulateMdxIstftChunk(opts: {
  readonly spec: Float32Array;
  readonly leftAcc: Float64Array;
  readonly rightAcc: Float64Array;
  readonly weightAcc: Float64Array;
  readonly startFrame: number;
  readonly nFft: number;
  readonly hopLength: number;
  readonly dimF: number;
  readonly dimT: number;
  readonly window: Float32Array;
  readonly plan: BluesteinFftPlan;
  readonly fadeEdgeFrames: number;
  readonly compensate: number;
}): void {
  const {
    spec,
    leftAcc,
    rightAcc,
    weightAcc,
    startFrame,
    nFft,
    hopLength,
    dimF,
    dimT,
    window,
    plan,
    fadeEdgeFrames,
    compensate,
  } = opts;
  const re = new Float32Array(dimF);
  const im = new Float32Array(dimF);
  const timeBuf = new Float32Array(nFft);
  const planeStride = dimF * dimT;

  for (let t = 0; t < dimT; t++) {
    let chunkWeight = 1;
    if (fadeEdgeFrames > 0) {
      if (t < fadeEdgeFrames) chunkWeight = (t + 0.5) / fadeEdgeFrames;
      else if (t >= dimT - fadeEdgeFrames) chunkWeight = (dimT - t - 0.5) / fadeEdgeFrames;
    }
    const sampleStart = (startFrame + t) * hopLength;

    for (let f = 0; f < dimF; f++) {
      const idx = f * dimT + t;
      re[f] = spec[idx]! * compensate;
      im[f] = spec[planeStride + idx]! * compensate;
    }
    plan.inverseToReal(re, im, timeBuf);
    for (let i = 0; i < nFft; i++) {
      const pos = sampleStart + i;
      if (pos >= leftAcc.length) break;
      const w = window[i]!;
      leftAcc[pos]! += timeBuf[i]! * w * chunkWeight;
      weightAcc[pos]! += w * w * chunkWeight;
    }

    for (let f = 0; f < dimF; f++) {
      const idx = f * dimT + t;
      re[f] = spec[2 * planeStride + idx]! * compensate;
      im[f] = spec[3 * planeStride + idx]! * compensate;
    }
    plan.inverseToReal(re, im, timeBuf);
    for (let i = 0; i < nFft; i++) {
      const pos = sampleStart + i;
      if (pos >= rightAcc.length) break;
      rightAcc[pos]! += timeBuf[i]! * window[i]! * chunkWeight;
    }
  }
}
