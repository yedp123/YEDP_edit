import { ChildProcess, spawn } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { InpaintClipRequest, InpaintClipResult } from '../../src/contracts/ipc-types';
import { ticksPerFrame, ticksToSeconds } from '../../src/contracts/time';
import { processWatchdog } from '../main/processWatchdog';
import { resolveProjectAiMediaDir } from '../main/projectMediaPaths';
import { getFfmpegPath } from './binaryLookup';
import { checkInpaintModelStatus, downloadAndInstallInpaintModel } from './inpaintInstaller';
import {
  blendRoiIntoRgbFrame,
  computeInpaintCacheHash,
  computeMaskRoiBox,
  evaluateMaskAtOffset,
  rasterizeDilatedMaskRoi,
} from './inpaintMath';
import {
  LAMA_INPUT_SIZE,
  cropAndResizeRoiToLamaTensors,
  resizeLamaOutputToRoiRgb,
} from './inpaintTensorHelpers';
import { ProgressSink } from './jobManager';
import { probeMediaFile } from './probeWorker';

export { checkInpaintModelStatus, downloadAndInstallInpaintModel };

function waitForExit(proc: ChildProcess, label: string, jobId: string): Promise<void> {
  return new Promise((resolve, reject) => {
    let stderr = '';
    proc.stderr?.on('data', (chunk: Buffer) => {
      stderr += chunk.toString();
      if (stderr.length > 4000) stderr = stderr.slice(-4000);
    });
    proc.once('error', reject);
    proc.once('close', (code) => {
      if (processWatchdog.isCancelled(jobId)) {
        reject(new Error(`Job "${jobId}" cancelled.`));
      } else if (code === 0) {
        resolve();
      } else {
        reject(new Error(`${label} failed (code ${code}): ${stderr.trim()}`));
      }
    });
  });
}

async function writeWithBackpressure(stream: NodeJS.WritableStream, data: Uint8Array): Promise<void> {
  if (!stream.write(data)) {
    await new Promise<void>((resolve, reject) => {
      const cleanup = (): void => {
        stream.off('drain', onDrain);
        stream.off('close', onClose);
        stream.off('error', onErr);
      };
      const onDrain = (): void => { cleanup(); resolve(); };
      const onClose = (): void => { cleanup(); reject(new Error('Encode pipe closed.')); };
      const onErr = (err: Error): void => { cleanup(); reject(err); };
      stream.once('drain', onDrain);
      stream.once('close', onClose);
      stream.once('error', onErr);
    });
  }
}

export async function runInpaintClip(
  req: InpaintClipRequest,
  onProgress: ProgressSink
): Promise<InpaintClipResult> {
  const status = await checkInpaintModelStatus();
  if (!status.installed) {
    throw new Error('LaMa AI Inpainting model is not installed yet. Click "Download LaMa Model" first.');
  }

  const stat = await fs.promises.stat(req.inputPath);
  const hash = computeInpaintCacheHash(
    req.inputPath,
    req.sourceInTicks,
    req.sourceOutTicks,
    req.maskLayer,
    stat.size,
    stat.mtimeMs
  );
  const safeHash = hash.replace(/[^a-f0-9]/gi, '').toLowerCase() || '00000000';
  const outputPath = path.join(
    resolveProjectAiMediaDir(req.projectFilePath, 'Inpaint'),
    `clean_${safeHash}.mp4`
  );

  try {
    const existing = await fs.promises.stat(outputPath);
    if (existing.isFile() && existing.size > 0) {
      const probe = await probeMediaFile(outputPath);
      onProgress({ jobId: req.jobId, kind: 'inpaint', stage: 'Loaded cached cleaned clip', percent: 100 });
      return { clipId: req.clipId, outputPath, probe };
    }
  } catch {
    // not cached yet
  }

  const srcProbe = await probeMediaFile(req.inputPath);
  const frameW = Math.max(64, (srcProbe.width || 1280) & ~1);
  const frameH = Math.max(64, (srcProbe.height || 720) & ~1);
  const startSec = Math.max(0, ticksToSeconds(req.sourceInTicks));
  const durSec = Math.max(0.05, ticksToSeconds(req.sourceOutTicks - req.sourceInTicks));
  const fpsVal = srcProbe.fps ?? req.fps;
  const fpsRate = Math.max(1, fpsVal.num / Math.max(1, fpsVal.den));
  const estFrames = Math.max(1, Math.round(durSec * fpsRate));
  const frameBytes = frameW * frameH * 3;
  const srcTpf = ticksPerFrame(fpsVal);

  const partPath = `${outputPath}.part.mp4`;
  let decodeProc: ChildProcess | null = null;
  let encodeProc: ChildProcess | null = null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let session: any = null;

  try {
    await fs.promises.mkdir(path.dirname(outputPath), { recursive: true });
    onProgress({ jobId: req.jobId, kind: 'inpaint', stage: 'Loading LaMa ONNX model...', percent: 5 });

    const ort = await import('onnxruntime-node');
    session = await ort.InferenceSession.create(status.modelPath);
    const inputNames: readonly string[] = session.inputNames;
    const imgInputName = inputNames.find((n) => n.toLowerCase().includes('img') || n.toLowerCase().includes('image')) ?? inputNames[0]!;
    const maskInputName = inputNames.find((n) => n.toLowerCase().includes('mask')) ?? inputNames[1]!;
    const outName = session.outputNames[0]!;

    const ffmpeg = getFfmpegPath();
    decodeProc = spawn(
      ffmpeg,
      [
        '-ss', startSec.toFixed(4),
        '-i', req.inputPath,
        '-t', durSec.toFixed(4),
        '-vf', `scale=${frameW}:${frameH}`,
        '-f', 'rawvideo',
        '-pix_fmt', 'rgb24',
        'pipe:1',
      ],
      { windowsHide: true }
    );
    processWatchdog.register(req.jobId, decodeProc);

    const encArgs = [
      '-y',
      '-f', 'rawvideo',
      '-pix_fmt', 'rgb24',
      '-s', `${frameW}x${frameH}`,
      '-r', fpsRate.toFixed(6),
      '-i', 'pipe:0',
      '-ss', startSec.toFixed(4),
      '-i', req.inputPath,
      '-t', durSec.toFixed(4),
      '-map', '0:v:0',
      '-map', '1:a?',
      '-c:v', 'libx264',
      '-preset', 'fast',
      '-crf', '14',
      '-pix_fmt', 'yuv420p',
      '-c:a', 'aac',
      '-b:a', '192k',
      '-shortest',
      '-movflags', '+faststart',
      partPath,
    ];
    encodeProc = spawn(ffmpeg, encArgs, { windowsHide: true });
    processWatchdog.register(req.jobId, encodeProc);
    encodeProc.stdin?.on('error', () => {});

    const decodeDone = waitForExit(decodeProc, 'Decode ROI input', req.jobId);
    const encodeDone = waitForExit(encodeProc, 'Encode inpainted clip', req.jobId);

    const chunks: Buffer[] = [];
    let buffered = 0;
    let frameIdx = 0;
    let prevRoiRgb: Uint8Array | null = null;

    for await (const chunk of decodeProc.stdout!) {
      if (processWatchdog.isCancelled(req.jobId)) {
        throw new Error(`Job "${req.jobId}" cancelled.`);
      }
      const buf = chunk as Buffer;
      chunks.push(buf);
      buffered += buf.length;

      while (buffered >= frameBytes) {
        const joined = chunks.length === 1 ? chunks[0]! : Buffer.concat(chunks);
        const frameRgb = new Uint8Array(joined.subarray(0, frameBytes));
        const rem = joined.subarray(frameBytes);
        chunks.length = 0;
        if (rem.length > 0) chunks.push(Buffer.from(rem));
        buffered = rem.length;

        const offsetTicks = req.sourceInTicks + Math.round(frameIdx * srcTpf);
        const evalMask = evaluateMaskAtOffset(req.maskLayer, offsetTicks);
        const roi = computeMaskRoiBox(evalMask, frameW, frameH);
        const { binary, alpha } = rasterizeDilatedMaskRoi(evalMask, roi, frameW, frameH, 5);
        const { imageTensor, maskTensor } = cropAndResizeRoiToLamaTensors(frameRgb, frameW, roi, binary);

        const imgOrt = new ort.Tensor('float32', imageTensor, [1, 3, LAMA_INPUT_SIZE, LAMA_INPUT_SIZE]);
        const maskOrt = new ort.Tensor('float32', maskTensor, [1, 1, LAMA_INPUT_SIZE, LAMA_INPUT_SIZE]);
        const results = await session.run({ [imgInputName]: imgOrt, [maskInputName]: maskOrt });
        const outTensor = results[outName]!;
        const inpaintedRoiRgb = resizeLamaOutputToRoiRgb(outTensor.data as Float32Array, roi);

        prevRoiRgb = blendRoiIntoRgbFrame({
          frameRgb,
          frameW,
          roi,
          inpaintedRoiRgb,
          alpha,
          prevRoiRgb,
        });

        await writeWithBackpressure(encodeProc.stdin!, frameRgb);
        frameIdx += 1;
        const pct = Math.min(96, Math.max(8, Math.round((frameIdx / estFrames) * 90) + 6));
        onProgress({
          jobId: req.jobId,
          kind: 'inpaint',
          stage: `Inpainting frame ${frameIdx}/${estFrames}...`,
          percent: pct,
        });
      }
    }

    encodeProc.stdin?.end();
    await Promise.all([decodeDone, encodeDone]);
    await fs.promises.rename(partPath, outputPath);

    const probe = await probeMediaFile(outputPath);
    onProgress({ jobId: req.jobId, kind: 'inpaint', stage: 'Inpainting complete!', percent: 100 });
    return { clipId: req.clipId, outputPath, probe };
  } catch (err) {
    processWatchdog.killJob(req.jobId);
    try { encodeProc?.stdin?.end(); } catch { /* ignore */ }
    await Promise.allSettled([
      decodeProc && decodeProc.exitCode === null && decodeProc.signalCode === null
        ? new Promise<void>((resolve) => {
            decodeProc!.once('close', () => resolve());
            setTimeout(resolve, 2000);
          })
        : Promise.resolve(),
      encodeProc && encodeProc.exitCode === null && encodeProc.signalCode === null
        ? new Promise<void>((resolve) => {
            encodeProc!.once('close', () => resolve());
            setTimeout(resolve, 2000);
          })
        : Promise.resolve(),
    ]);
    throw err;
  } finally {
    await session?.release?.().catch(() => {});
    processWatchdog.clearCancelled(req.jobId);
    await fs.promises.rm(partPath, { force: true }).catch(() => {});
  }
}
