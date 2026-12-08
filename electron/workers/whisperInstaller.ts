import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { WhisperModelStatus } from '../../src/contracts/ipc-types';
import { processWatchdog } from '../main/processWatchdog';
import { getModelsDir, getWritableBinDir } from './binaryLookup';
import { ProgressSink, runTrackedCommand } from './jobManager';
import { atomicDownloadModel, downloadFileWithRedirects } from './modelDownloadHelper';

export const WHISPER_MODEL_URL =
  'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.en-q5_1.bin';
export const WHISPER_CLI_ZIP_URL =
  'https://github.com/ggml-org/whisper.cpp/releases/download/v1.9.2/whisper-bin-x64.zip';

const MIN_WHISPER_MODEL_BYTES = 40_000_000;
const MIN_WHISPER_ZIP_BYTES = 500_000;

export function getWhisperModelPath(): string {
  return path.join(getModelsDir(), 'ggml-base.en-q5_1.bin');
}

export function getWhisperExePath(): string {
  return path.join(getWritableBinDir(), 'whisper', 'whisper-cli.exe');
}

export async function checkWhisperStatus(): Promise<WhisperModelStatus> {
  const modelPath = getWhisperModelPath();
  const exePath = getWhisperExePath();
  let modelOk = false;
  let exeOk = false;
  try {
    const st = await fs.promises.stat(modelPath);
    modelOk = st.isFile() && st.size >= MIN_WHISPER_MODEL_BYTES;
  } catch {
    modelOk = false;
  }
  try {
    const st = await fs.promises.stat(exePath);
    exeOk = st.isFile() && st.size > 50_000;
  } catch {
    exeOk = false;
  }
  return { installed: modelOk && exeOk, modelPath, exePath };
}

export async function downloadAndInstallWhisper(
  jobId: string,
  onProgress: ProgressSink
): Promise<WhisperModelStatus> {
  processWatchdog.clearCancelled(jobId);
  const modelPath = getWhisperModelPath();
  const whisperDir = path.join(getWritableBinDir(), 'whisper');
  await fs.promises.mkdir(whisperDir, { recursive: true });
  const tempZip = path.join(os.tmpdir(), `yedp-whisper-${process.pid}-${Date.now()}.zip`);

  try {
    onProgress({
      jobId,
      kind: 'captions',
      stage: 'Downloading Whisper Quantized Model...',
      percent: 4,
      detail: 'Connecting...',
    });

    await atomicDownloadModel(
      jobId,
      WHISPER_MODEL_URL,
      modelPath,
      MIN_WHISPER_MODEL_BYTES,
      (pct, detail) => {
        onProgress({
          jobId,
          kind: 'captions',
          stage: 'Downloading Whisper Quantized Model...',
          percent: Math.round(pct * 0.7),
          detail,
        });
      }
    );

    if (!fs.existsSync(getWhisperExePath())) {
      onProgress({
        jobId,
        kind: 'captions',
        stage: 'Downloading Whisper CLI Runtime...',
        percent: 72,
      });
      await downloadFileWithRedirects(jobId, WHISPER_CLI_ZIP_URL, tempZip, (pct, detail) => {
        onProgress({
          jobId,
          kind: 'captions',
          stage: 'Downloading Whisper CLI Runtime...',
          percent: 72 + Math.round(pct * 0.2),
          detail,
        });
      });
      const stat = await fs.promises.stat(tempZip);
      if (stat.size < MIN_WHISPER_ZIP_BYTES) {
        throw new Error('Downloaded Whisper runtime archive was incomplete.');
      }
      const prevSrc = process.env.YEDP_ZIP_SRC;
      const prevDst = process.env.YEDP_ZIP_DST;
      process.env.YEDP_ZIP_SRC = tempZip;
      process.env.YEDP_ZIP_DST = whisperDir;
      try {
        try {
          await runTrackedCommand(jobId, 'powershell.exe', [
            '-NoProfile',
            '-NonInteractive',
            '-Command',
            'Add-Type -AssemblyName System.IO.Compression.FileSystem; ' +
              '[System.IO.Compression.ZipFile]::ExtractToDirectory($env:YEDP_ZIP_SRC, $env:YEDP_ZIP_DST, $true)',
          ]);
        } catch {
          await runTrackedCommand(jobId, 'powershell.exe', [
            '-NoProfile',
            '-NonInteractive',
            '-Command',
            'Expand-Archive -LiteralPath $env:YEDP_ZIP_SRC -DestinationPath $env:YEDP_ZIP_DST -Force',
          ]);
        }
      } finally {
        if (prevSrc === undefined) delete process.env.YEDP_ZIP_SRC;
        else process.env.YEDP_ZIP_SRC = prevSrc;
        if (prevDst === undefined) delete process.env.YEDP_ZIP_DST;
        else process.env.YEDP_ZIP_DST = prevDst;
      }
      // Flatten nested Release/ or bin/ folder if archive extracted into a subfolder
      const entries = await fs.promises.readdir(whisperDir, { withFileTypes: true });
      for (const ent of entries) {
        if (ent.isDirectory()) {
          const sub = path.join(whisperDir, ent.name);
          const inner = await fs.promises.readdir(sub);
          if (inner.includes('whisper-cli.exe') || inner.includes('main.exe')) {
            for (const f of inner) {
              const dstName = f === 'main.exe' ? 'whisper-cli.exe' : f;
              const dstPath = path.join(whisperDir, dstName);
              await fs.promises.rm(dstPath, { force: true }).catch(() => {});
              await fs.promises.rename(path.join(sub, f), dstPath);
            }
          }
        }
      }
    }

    onProgress({
      jobId,
      kind: 'captions',
      stage: 'Whisper Captions Ready',
      percent: 100,
    });
    return await checkWhisperStatus();
  } finally {
    processWatchdog.clearCancelled(jobId);
    await fs.promises.rm(tempZip, { force: true }).catch(() => {});
  }
}
