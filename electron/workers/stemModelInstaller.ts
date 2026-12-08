import * as fs from 'node:fs';
import { StemModelStatus } from '../../src/contracts/ipc-types';
import { processWatchdog } from '../main/processWatchdog';
import { getStemModelPath } from './binaryLookup';
import { ProgressSink } from './jobManager';
import { atomicDownloadModel } from './modelDownloadHelper';

export const UVR_VOCAL_ONNX_URL =
  'https://github.com/TRvlvr/model_repo/releases/download/all_public_uvr_models/UVR-MDX-NET-Voc_FT.onnx';
const MIN_STEM_MODEL_BYTES = 50_000_000;

export async function checkStemModelStatus(): Promise<StemModelStatus> {
  const modelPath = getStemModelPath();
  let installed = false;
  try {
    const stat = await fs.promises.stat(modelPath);
    installed = stat.isFile() && stat.size >= MIN_STEM_MODEL_BYTES;
  } catch {
    installed = false;
  }
  return { installed, modelPath };
}

export async function downloadAndInstallStemModel(
  jobId: string,
  onProgress: ProgressSink
): Promise<StemModelStatus> {
  processWatchdog.clearCancelled(jobId);
  try {
    const modelPath = getStemModelPath();
    onProgress({
      jobId,
      kind: 'stem-split',
      stage: 'Downloading UVR-MDX-NET Vocal Model...',
      percent: 2,
      detail: 'Connecting...',
    });

    await atomicDownloadModel(
      jobId,
      UVR_VOCAL_ONNX_URL,
      modelPath,
      MIN_STEM_MODEL_BYTES,
      (percent, detail) => {
        onProgress({
          jobId,
          kind: 'stem-split',
          stage: 'Downloading UVR-MDX-NET Vocal Model...',
          percent,
          detail,
        });
      }
    );

    onProgress({
      jobId,
      kind: 'stem-split',
      stage: 'Vocal Model Ready',
      percent: 100,
    });

    return await checkStemModelStatus();
  } finally {
    processWatchdog.clearCancelled(jobId);
  }
}
