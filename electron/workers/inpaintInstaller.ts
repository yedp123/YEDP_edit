import * as fs from 'node:fs';
import { InpaintModelStatus } from '../../src/contracts/ipc-types';
import { processWatchdog } from '../main/processWatchdog';
import { getInpaintModelPath } from './binaryLookup';
import { ProgressSink } from './jobManager';
import { atomicDownloadModel } from './modelDownloadHelper';

const LAMA_MODEL_URL =
  'https://huggingface.co/Carve/LaMa-ONNX/resolve/main/lama_fp32.onnx';
const MIN_MODEL_BYTES = 20_000_000;

export async function checkInpaintModelStatus(): Promise<InpaintModelStatus> {
  const modelPath = getInpaintModelPath();
  let installed = false;
  try {
    const stat = await fs.promises.stat(modelPath);
    installed = stat.isFile() && stat.size >= MIN_MODEL_BYTES;
  } catch {
    installed = false;
  }
  return { installed, modelPath };
}

export async function downloadAndInstallInpaintModel(
  jobId: string,
  onProgress: ProgressSink
): Promise<InpaintModelStatus> {
  processWatchdog.clearCancelled(jobId);
  const modelPath = getInpaintModelPath();

  try {
    onProgress({
      jobId,
      kind: 'inpaint',
      stage: 'Downloading LaMa AI Inpainting Model...',
      percent: 2,
      detail: 'Connecting...',
    });

    await atomicDownloadModel(
      jobId,
      LAMA_MODEL_URL,
      modelPath,
      MIN_MODEL_BYTES,
      (percent, detail) => {
        onProgress({
          jobId,
          kind: 'inpaint',
          stage: 'Downloading LaMa AI Inpainting Model...',
          percent,
          detail,
        });
      }
    );

    onProgress({
      jobId,
      kind: 'inpaint',
      stage: 'LaMa Inpainting model ready!',
      percent: 100,
      detail: 'lama_fp32.onnx',
    });

    return await checkInpaintModelStatus();
  } finally {
    processWatchdog.clearCancelled(jobId);
  }
}
