import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { UpscalerStatus } from '../../src/contracts/ipc-types';
import { processWatchdog } from '../main/processWatchdog';
import { getUpscalerDir } from './binaryLookup';
import { detectGpuAndNvenc } from './exportWorker';
import { ProgressSink, runTrackedCommand } from './jobManager';
import { downloadFileWithRedirects } from './modelDownloadHelper';

const REALESRGAN_ZIP_URL =
  'https://github.com/xinntao/Real-ESRGAN/releases/download/v0.2.5.0/realesrgan-ncnn-vulkan-20220424-windows.zip';
const MIN_REALESRGAN_ZIP_BYTES = 5_000_000;

export async function checkUpscalerStatus(): Promise<UpscalerStatus> {
  const dir = getUpscalerDir();
  const exePath = path.join(dir, 'realesrgan-ncnn-vulkan.exe');
  const modelsDir = path.join(dir, 'models');
  const installed = fs.existsSync(exePath) && fs.existsSync(modelsDir);

  let availableModels: string[] = [];
  if (installed) {
    try {
      const files = await fs.promises.readdir(modelsDir);
      availableModels = files
        .filter((f) => f.endsWith('.param'))
        .map((f) => f.replace(/\.param$/, ''));
    } catch {
      availableModels = [];
    }
  }

  const gpu = await detectGpuAndNvenc();
  return {
    installed,
    exePath,
    availableModels,
    hasNvidiaGpu: gpu.hasNvenc,
    gpuName: gpu.gpuName,
  };
}

export async function downloadAndInstallUpscaler(
  jobId: string,
  onProgress: ProgressSink
): Promise<UpscalerStatus> {
  processWatchdog.clearCancelled(jobId);
  const targetDir = getUpscalerDir();
  await fs.promises.mkdir(targetDir, { recursive: true });

  const tempZip = path.join(os.tmpdir(), `yedp-realesrgan-${process.pid}-${Date.now()}.zip`);
  try {
    onProgress({
      jobId,
      kind: 'upscale',
      stage: 'Downloading AI Video Upscaler...',
      percent: 2,
      detail: 'Connecting...',
    });

    await downloadFileWithRedirects(jobId, REALESRGAN_ZIP_URL, tempZip, (percent, detail) => {
      onProgress({
        jobId,
        kind: 'upscale',
        stage: 'Downloading AI Video Upscaler...',
        percent: Math.min(92, percent),
        detail,
      });
    });

    const zipStat = await fs.promises.stat(tempZip);
    if (zipStat.size < MIN_REALESRGAN_ZIP_BYTES) {
      throw new Error(`Downloaded archive is incomplete (${zipStat.size} bytes).`);
    }

    onProgress({
      jobId,
      kind: 'upscale',
      stage: 'Extracting upscaler & neural weights...',
      percent: 94,
      detail: targetDir,
    });

    // Pass paths via environment variables + .NET ZipFile to eliminate PowerShell wildcard/smart-quote injection.
    const psExtract =
      'Add-Type -AssemblyName System.IO.Compression.FileSystem; ' +
      '[System.IO.Compression.ZipFile]::ExtractToDirectory($env:YEDP_ZIP_SRC, $env:YEDP_ZIP_DST, $true)';
    const prevSrc = process.env.YEDP_ZIP_SRC;
    const prevDst = process.env.YEDP_ZIP_DST;
    process.env.YEDP_ZIP_SRC = tempZip;
    process.env.YEDP_ZIP_DST = targetDir;
    try {
      await runTrackedCommand(jobId, 'powershell.exe', [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        psExtract,
      ]);
    } catch {
      // PowerShell 5.1 ExtractToDirectory(src, dst) 2-arg fallback via Expand-Archive -LiteralPath
      await runTrackedCommand(jobId, 'powershell.exe', [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        'Expand-Archive -LiteralPath $env:YEDP_ZIP_SRC -DestinationPath $env:YEDP_ZIP_DST -Force',
      ]);
    } finally {
      if (prevSrc === undefined) delete process.env.YEDP_ZIP_SRC;
      else process.env.YEDP_ZIP_SRC = prevSrc;
      if (prevDst === undefined) delete process.env.YEDP_ZIP_DST;
      else process.env.YEDP_ZIP_DST = prevDst;
    }

    onProgress({
      jobId,
      kind: 'upscale',
      stage: 'AI Upscaler ready!',
      percent: 100,
      detail: 'Installed locally',
    });

    return await checkUpscalerStatus();
  } finally {
    processWatchdog.clearCancelled(jobId);
    await fs.promises.rm(tempZip, { force: true }).catch(() => undefined);
  }
}
