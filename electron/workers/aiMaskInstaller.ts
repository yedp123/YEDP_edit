import * as fs from 'node:fs';
import { AiMaskModelStatus } from '../../src/contracts/ipc-types';
import { processWatchdog } from '../main/processWatchdog';
import { getAiMaskModelPath } from './binaryLookup';
import { ProgressSink } from './jobManager';
import { atomicDownloadModel } from './modelDownloadHelper';

const RVM_MODEL_URL =
  'https://github.com/PeterL1n/RobustVideoMatting/releases/download/v1.0.0/rvm_mobilenetv3_fp32.onnx';
const MIN_MODEL_BYTES = 10_000_000;

export async function checkAiMaskModelStatus(): Promise<AiMaskModelStatus> {
  const modelPath = getAiMaskModelPath();
  let installed = false;
  try {
    const stat = await fs.promises.stat(modelPath);
    installed = stat.isFile() && stat.size >= MIN_MODEL_BYTES;
  } catch {
    installed = false;
  }
  return { installed, modelPath };
}

export async function downloadAndInstallAiMaskModel(
  jobId: string,
  onProgress: ProgressSink
): Promise<AiMaskModelStatus> {
  processWatchdog.clearCancelled(jobId);
  const modelPath = getAiMaskModelPath();

  try {
    onProgress({
      jobId,
      kind: 'ai-mask',
      stage: 'Downloading RVM Subject Matting Model...',
      percent: 2,
      detail: 'Connecting...',
    });

    await atomicDownloadModel(
      jobId,
      RVM_MODEL_URL,
      modelPath,
      MIN_MODEL_BYTES,
      (percent, detail) => {
        onProgress({
          jobId,
          kind: 'ai-mask',
          stage: 'Downloading RVM Subject Matting Model...',
          percent,
          detail,
        });
      }
    );

    onProgress({
      jobId,
      kind: 'ai-mask',
      stage: 'AI Subject Matting model ready!',
      percent: 100,
      detail: 'rvm_mobilenetv3_fp32.onnx',
    });

    return await checkAiMaskModelStatus();
  } finally {
    processWatchdog.clearCancelled(jobId);
  }
}
