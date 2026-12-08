import * as fs from 'node:fs';
import {
  BluesteinFftPlan,
  accumulateMdxIstftChunk,
  computeMdxStftChunk,
  createHannWindow,
} from './stftMath';

const HOP_LENGTH = 1024;
const DEFAULT_COMPENSATE = 1.021;
const WINDOW_DURATION_SAMPLES = 44100 * 30; // ~30s per streaming window (~40 MB RAM)
const CROSSFADE_SAMPLES = 44100; // 1.0s raised-cosine crossfade between windows

export function separateStereoStemsWithRunner(opts: {
  readonly mixL: Float32Array;
  readonly mixR: Float32Array;
  readonly nFft: number;
  readonly dimF: number;
  readonly dimT: number;
  readonly compensate?: number;
  readonly runModel: (chunk: Float32Array) => Promise<Float32Array> | Float32Array;
  readonly isCancelled?: () => boolean;
  readonly onChunkProgress?: (doneChunks: number, totalChunks: number) => Promise<void> | void;
}): Promise<{ voiceL: Float32Array; voiceR: Float32Array; bgL: Float32Array; bgR: Float32Array }> {
  return (async () => {
    const {
      mixL,
      mixR,
      nFft,
      dimF,
      dimT,
      compensate = DEFAULT_COMPENSATE,
      runModel,
      isCancelled,
      onChunkProgress,
    } = opts;
    const origLen = mixL.length;
    const padHalf = nFft >> 1;
    const stepFrames = Math.max(1, dimT >> 1);
    const fadeEdgeFrames = dimT > 4 ? dimT >> 2 : 0;

    const minFrames = Math.max(dimT, Math.ceil((origLen + nFft) / HOP_LENGTH));
    const totalChunks = Math.max(1, Math.ceil((minFrames - dimT) / stepFrames) + 1);
    const totalFrames = (totalChunks - 1) * stepFrames + dimT;
    const paddedSamples = (totalFrames - 1) * HOP_LENGTH + nFft;

    const leftPad = new Float32Array(paddedSamples);
    const rightPad = new Float32Array(paddedSamples);
    leftPad.set(mixL, padHalf);
    rightPad.set(mixR, padHalf);

    const leftAcc = new Float64Array(paddedSamples);
    const rightAcc = new Float64Array(paddedSamples);
    const weightAcc = new Float64Array(paddedSamples);
    const window = createHannWindow(nFft);
    const plan = new BluesteinFftPlan(nFft);

    for (let c = 0; c < totalChunks; c++) {
      if (isCancelled?.()) {
        throw new Error('Stem separation cancelled.');
      }
      const startFrame = c * stepFrames;
      const specIn = computeMdxStftChunk({
        leftPadded: leftPad,
        rightPadded: rightPad,
        startFrame,
        nFft,
        hopLength: HOP_LENGTH,
        dimF,
        dimT,
        window,
        plan,
      });
      const specOut = await runModel(specIn);
      accumulateMdxIstftChunk({
        spec: specOut,
        leftAcc,
        rightAcc,
        weightAcc,
        startFrame,
        nFft,
        hopLength: HOP_LENGTH,
        dimF,
        dimT,
        window,
        plan,
        fadeEdgeFrames: totalChunks > 1 ? fadeEdgeFrames : 0,
        compensate,
      });
      await onChunkProgress?.(c + 1, totalChunks);
    }

    const voiceL = new Float32Array(origLen);
    const voiceR = new Float32Array(origLen);
    const bgL = new Float32Array(origLen);
    const bgR = new Float32Array(origLen);

    for (let i = 0; i < origLen; i++) {
      const w = weightAcc[padHalf + i]!;
      const invW = w > 1e-8 ? 1 / w : 0;
      const vl = Math.max(-1, Math.min(1, leftAcc[padHalf + i]! * invW));
      const vr = Math.max(-1, Math.min(1, rightAcc[padHalf + i]! * invW));
      voiceL[i] = vl;
      voiceR[i] = vr;
      bgL[i] = Math.max(-1, Math.min(1, mixL[i]! - vl));
      bgR[i] = Math.max(-1, Math.min(1, mixR[i]! - vr));
    }

    return { voiceL, voiceR, bgL, bgR };
  })();
}

export async function streamDiskStemSeparation(opts: {
  readonly rawMixPath: string;
  readonly rawVoicePath: string;
  readonly rawBgPath: string;
  readonly totalSamplesPerCh: number;
  readonly nFft: number;
  readonly dimF: number;
  readonly dimT: number;
  readonly runModel: (chunk: Float32Array) => Promise<Float32Array>;
  readonly isCancelled: () => boolean;
  readonly onProgressPercent: (pct: number, winIdx: number, totalWin: number) => void;
}): Promise<void> {
  const {
    rawMixPath,
    rawVoicePath,
    rawBgPath,
    totalSamplesPerCh,
    nFft,
    dimF,
    dimT,
    runModel,
    isCancelled,
    onProgressPercent,
  } = opts;

  const stride = WINDOW_DURATION_SAMPLES - CROSSFADE_SAMPLES;
  const totalWindows = Math.max(1, Math.ceil(Math.max(1, totalSamplesPerCh - CROSSFADE_SAMPLES) / stride));

  const inFh = await fs.promises.open(rawMixPath, 'r');
  const voiceFh = await fs.promises.open(rawVoicePath, 'w');
  const bgFh = await fs.promises.open(rawBgPath, 'w');

  let prevTailVoiceL: Float32Array | null = null;
  let prevTailVoiceR: Float32Array | null = null;
  let prevTailBgL: Float32Array | null = null;
  let prevTailBgR: Float32Array | null = null;

  try {
    for (let w = 0; w < totalWindows; w++) {
      if (isCancelled()) throw new Error('Stem separation cancelled.');
      const startSample = w * stride;
      const endSample = Math.min(totalSamplesPerCh, startSample + WINDOW_DURATION_SAMPLES);
      const winLen = endSample - startSample;
      if (winLen <= 0) break;

      const byteLen = winLen * 8;
      const buf = Buffer.allocUnsafe(byteLen);
      const { bytesRead } = await inFh.read(buf, 0, byteLen, startSample * 8);
      const actualSamples = Math.floor(bytesRead / 8);
      if (actualSamples <= 0) break;

      const view = new DataView(buf.buffer, buf.byteOffset, actualSamples * 8);
      const mixL = new Float32Array(actualSamples);
      const mixR = new Float32Array(actualSamples);
      for (let i = 0; i < actualSamples; i++) {
        mixL[i] = view.getFloat32(i * 8, true);
        mixR[i] = view.getFloat32(i * 8 + 4, true);
      }

      const { voiceL, voiceR, bgL, bgR } = await separateStereoStemsWithRunner({
        mixL,
        mixR,
        nFft,
        dimF,
        dimT,
        isCancelled,
        runModel,
        onChunkProgress: async (done, total) => {
          const winFrac = (w + done / total) / totalWindows;
          const pct = Math.min(90, 12 + Math.round(winFrac * 78));
          onProgressPercent(pct, w + 1, totalWindows);
          await new Promise<void>((r) => setImmediate(r));
        },
      });

      const isLast = endSample >= totalSamplesPerCh || w === totalWindows - 1;
      const overlapIn = prevTailVoiceL ? Math.min(prevTailVoiceL.length, actualSamples) : 0;
      const keepEnd = isLast ? actualSamples : Math.max(overlapIn, actualSamples - CROSSFADE_SAMPLES);

      const writeSamples = keepEnd;
      const outVoice = new Float32Array(writeSamples * 2);
      const outBg = new Float32Array(writeSamples * 2);

      for (let i = 0; i < writeSamples; i++) {
        let vl = voiceL[i]!;
        let vr = voiceR[i]!;
        let bl = bgL[i]!;
        let br = bgR[i]!;
        if (i < overlapIn && prevTailVoiceL && prevTailVoiceR && prevTailBgL && prevTailBgR) {
          const t = (i + 0.5) / overlapIn;
          const fadeIn = 0.5 - 0.5 * Math.cos(Math.PI * t);
          const fadeOut = 1 - fadeIn;
          vl = prevTailVoiceL[i]! * fadeOut + vl * fadeIn;
          vr = prevTailVoiceR[i]! * fadeOut + vr * fadeIn;
          bl = prevTailBgL[i]! * fadeOut + bl * fadeIn;
          br = prevTailBgR[i]! * fadeOut + br * fadeIn;
        }
        outVoice[i * 2] = vl;
        outVoice[i * 2 + 1] = vr;
        outBg[i * 2] = bl;
        outBg[i * 2 + 1] = br;
      }

      await voiceFh.write(Buffer.from(outVoice.buffer, outVoice.byteOffset, outVoice.byteLength));
      await bgFh.write(Buffer.from(outBg.buffer, outBg.byteOffset, outBg.byteLength));

      if (!isLast && actualSamples > keepEnd) {
        prevTailVoiceL = voiceL.slice(keepEnd);
        prevTailVoiceR = voiceR.slice(keepEnd);
        prevTailBgL = bgL.slice(keepEnd);
        prevTailBgR = bgR.slice(keepEnd);
      } else {
        prevTailVoiceL = null;
        prevTailVoiceR = null;
        prevTailBgL = null;
        prevTailBgR = null;
      }
    }
  } finally {
    await inFh.close().catch(() => undefined);
    await voiceFh.close().catch(() => undefined);
    await bgFh.close().catch(() => undefined);
  }
}
