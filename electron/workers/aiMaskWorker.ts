import { ChildProcess, spawn } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { AiMaskGenerateRequest, AiMaskGenerateResult } from '../../src/contracts/ipc-types';
import { ticksToSeconds } from '../../src/contracts/time';
import { processWatchdog } from '../main/processWatchdog';
import { resolveProjectAiMediaDir } from '../main/projectMediaPaths';
import { checkAiMaskModelStatus, downloadAndInstallAiMaskModel } from './aiMaskInstaller';
import {
  computeMatteCacheHash,
  computeRvmTargetDims,
  phaFloat32ToGray8,
  rgb24ToChwFloat32,
} from './aiMaskMath';
import { getFfmpegPath } from './binaryLookup';
import { ProgressSink } from './jobManager';
import { probeMediaFile } from './probeWorker';

export { checkAiMaskModelStatus, downloadAndInstallAiMaskModel };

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
      const onDrain = (): void => {
        cleanup();
        resolve();
      };
      const onClose = (): void => {
        cleanup();
        reject(new Error('Encode pipe closed unexpectedly.'));
      };
      const onErr = (err: Error): void => {
        cleanup();
        reject(err);
      };
      const cleanup = (): void => {
        stream.off('drain', onDrain);
        stream.off('close', onClose);
        stream.off('error', onErr);
      };
      stream.once('drain', onDrain);
      stream.once('close', onClose);
      stream.once('error', onErr);
    });
  }
}

export async function generateAiSubjectMatte(
  req: AiMaskGenerateRequest,
  onProgress: ProgressSink
): Promise<AiMaskGenerateResult> {
  const status = await checkAiMaskModelStatus();
  if (!status.installed) {
    throw new Error(
      'AI Subject Matting model is not installed yet. Click "Download AI Matting Model" first.'
    );
  }

  const stat = await fs.promises.stat(req.inputPath);
  const hash = computeMatteCacheHash(
    req.inputPath,
    req.sourceInTicks,
    req.sourceOutTicks,
    stat.size,
    stat.mtimeMs
  );
  const outputPath = path.join(
    resolveProjectAiMediaDir(req.projectFilePath, 'Masks'),
    `matte_${hash}.mp4`
  );

  try {
    const existing = await fs.promises.stat(outputPath);
    if (existing.isFile() && existing.size > 0) {
      onProgress({
        jobId: req.jobId,
        kind: 'ai-mask',
        stage: 'Loaded cached AI matte',
        percent: 100,
      });
      return {
        clipId: req.clipId,
        mattePath: outputPath,
        sourceInTicks: req.sourceInTicks,
        cached: true,
      };
    }
  } catch {
    // Cache miss; proceed to generate
  }

  const meta = await probeMediaFile(req.inputPath);
  const { width, height, downsampleRatio } = computeRvmTargetDims(meta.width, meta.height);
  const fpsNum = meta.fps?.num ?? 24;
  const fpsDen = meta.fps?.den ?? 1;
  const fpsRate = `${fpsNum}/${fpsDen}`;
  const startSec = Math.max(0, ticksToSeconds(req.sourceInTicks));
  const durTicks = Math.max(1, req.sourceOutTicks - req.sourceInTicks);
  const durSec = Math.max(0.04, ticksToSeconds(durTicks));
  const totalFrames = Math.max(1, Math.round((durSec * fpsNum) / fpsDen));

  await fs.promises.mkdir(path.dirname(outputPath), { recursive: true });
  const partOutput = `${outputPath}.part.mp4`;
  await fs.promises.rm(partOutput, { force: true }).catch(() => undefined);

  processWatchdog.clearCancelled(req.jobId);
  onProgress({
    jobId: req.jobId,
    kind: 'ai-mask',
    stage: 'Loading RVM neural matting...',
    percent: 1,
  });

  const ort = await import('onnxruntime-node');
  const session = await ort.InferenceSession.create(status.modelPath);

  let decodeProc: ChildProcess | null = null;
  let encodeProc: ChildProcess | null = null;
  let decodeExitPromise: Promise<void> | null = null;
  let encodeExitPromise: Promise<void> | null = null;

  try {
    const ffmpeg = getFfmpegPath();
    // Place -ss AFTER -i for frame-accurate GOP seeking matching Chromium <video> seeks!
    decodeProc = spawn(ffmpeg, [
      '-y', '-hide_banner', '-i', req.inputPath,
      '-ss', startSec.toFixed(6), '-t', durSec.toFixed(6),
      '-vf', `scale=${width}:${height}`,
      '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-v', 'error', 'pipe:1',
    ], { windowsHide: true });
    processWatchdog.register(req.jobId, decodeProc);

    encodeProc = spawn(ffmpeg, [
      '-y', '-hide_banner', '-f', 'rawvideo', '-pix_fmt', 'gray',
      '-s', `${width}x${height}`, '-r', fpsRate, '-i', 'pipe:0',
      '-c:v', 'libx264', '-preset', 'fast', '-crf', '18', '-g', '4',
      '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-v', 'error', partOutput,
    ], { windowsHide: true });
    // Prevent unhandled EPIPE if encodeProc exits early or is cancelled!
    encodeProc.stdin?.on('error', () => undefined);
    processWatchdog.register(req.jobId, encodeProc);

    decodeExitPromise = waitForExit(decodeProc, 'FFmpeg frame decode', req.jobId);
    encodeExitPromise = waitForExit(encodeProc, 'FFmpeg matte encode', req.jobId);

    let r1: import('onnxruntime-node').Tensor = new ort.Tensor('float32', new Float32Array(1), [1, 1, 1, 1]);
    let r2: import('onnxruntime-node').Tensor = new ort.Tensor('float32', new Float32Array(1), [1, 1, 1, 1]);
    let r3: import('onnxruntime-node').Tensor = new ort.Tensor('float32', new Float32Array(1), [1, 1, 1, 1]);
    let r4: import('onnxruntime-node').Tensor = new ort.Tensor('float32', new Float32Array(1), [1, 1, 1, 1]);
    const dsTensor = new ort.Tensor('float32', new Float32Array([downsampleRatio]), [1]);

    const pixelCount = width * height;
    const frameBytes = pixelCount * 3;
    const frameBuf = new Uint8Array(frameBytes);
    const chwBuf = new Float32Array(frameBytes);
    const grayBuf = new Uint8Array(pixelCount);
    let filled = 0;
    let frameIdx = 0;

    for await (const rawChunk of decodeProc.stdout!) {
      if (processWatchdog.isCancelled(req.jobId)) {
        throw new Error(`Job "${req.jobId}" cancelled.`);
      }
      const chunk = rawChunk as Buffer;
      let offset = 0;
      while (offset < chunk.length) {
        if (processWatchdog.isCancelled(req.jobId)) {
          throw new Error(`Job "${req.jobId}" cancelled.`);
        }
        const needed = frameBytes - filled;
        const copyLen = Math.min(needed, chunk.length - offset);
        frameBuf.set(chunk.subarray(offset, offset + copyLen), filled);
        filled += copyLen;
        offset += copyLen;

        if (filled === frameBytes) {
          filled = 0;
          rgb24ToChwFloat32(frameBuf, width, height, chwBuf);
          const srcTensor = new ort.Tensor('float32', chwBuf, [1, 3, height, width]);
          const outputs = await session.run({
            src: srcTensor,
            r1i: r1,
            r2i: r2,
            r3i: r3,
            r4i: r4,
            downsample_ratio: dsTensor,
          });

          const pha = outputs.pha;
          if (!pha) throw new Error('RVM inference did not return alpha matte tensor "pha".');
          phaFloat32ToGray8(pha.data as Float32Array, pixelCount, grayBuf);

          r1 = outputs.r1o ?? r1;
          r2 = outputs.r2o ?? r2;
          r3 = outputs.r3o ?? r3;
          r4 = outputs.r4o ?? r4;

          await writeWithBackpressure(encodeProc.stdin!, grayBuf);
          frameIdx += 1;
          const pct = Math.min(97, Math.max(2, Math.round((frameIdx / totalFrames) * 95)));
          onProgress({
            jobId: req.jobId,
            kind: 'ai-mask',
            stage: 'Isolating Subject (RVM)...',
            percent: pct,
            detail: `Frame ${frameIdx} / ${totalFrames}`,
          });
        }
      }
    }

    encodeProc.stdin?.end();
    await decodeExitPromise;
    await encodeExitPromise;

    await fs.promises.rm(outputPath, { force: true }).catch(() => undefined);
    await fs.promises.rename(partOutput, outputPath);

    onProgress({
      jobId: req.jobId,
      kind: 'ai-mask',
      stage: 'AI Subject Matte complete',
      percent: 100,
      detail: `${width}×${height}`,
    });

    return {
      clipId: req.clipId,
      mattePath: outputPath,
      sourceInTicks: req.sourceInTicks,
      cached: false,
    };
  } catch (err) {
    processWatchdog.killJob(req.jobId);
    try {
      encodeProc?.stdin?.end();
    } catch {
      // ignore
    }
    await Promise.allSettled(
      [decodeExitPromise, encodeExitPromise].filter((p): p is Promise<void> => p !== null)
    );
    await fs.promises.rm(partOutput, { force: true }).catch(() => undefined);
    throw err;
  } finally {
    processWatchdog.clearCancelled(req.jobId);
    await session.release();
  }
}
