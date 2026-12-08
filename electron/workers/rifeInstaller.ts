import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { RifeStatus } from '../../src/contracts/ipc-types';
import { processWatchdog } from '../main/processWatchdog';
import { getRifeDir } from './binaryLookup';
import { detectGpuAndNvenc } from './exportWorker';
import { ProgressSink, runTrackedCommand } from './jobManager';
import { downloadFileWithRedirects } from './modelDownloadHelper';

export const RIFE_ZIP_URL =
  'https://github.com/nihui/rife-ncnn-vulkan/releases/download/20221029/rife-ncnn-vulkan-20221029-windows.zip';
const MIN_RIFE_ZIP_BYTES = 5_000_000;

export function resolveRifeModelDirName(rifeDir: string): string {
  const preferred = ['rife-v4.6', 'rife-v4', 'rife-v3.1', 'rife-v2.4'];
  for (const name of preferred) {
    if (fs.existsSync(path.join(rifeDir, name))) return name;
  }
  return 'rife-v4.6';
}

export async function checkRifeStatus(): Promise<RifeStatus> {
  const dir = getRifeDir();
  const exePath = path.join(dir, 'rife-ncnn-vulkan.exe');
  const installed = fs.existsSync(exePath);
  const gpu = await detectGpuAndNvenc();
  return {
    installed,
    exePath,
    hasNvidiaGpu: gpu.hasNvenc,
    gpuName: gpu.gpuName,
  };
}

async function flattenNestedRifeDir(targetDir: string): Promise<void> {
  const entries = await fs.promises.readdir(targetDir, { withFileTypes: true });
  for (const ent of entries) {
    if (!ent.isDirectory()) continue;
    const sub = path.join(targetDir, ent.name);
    if (!fs.existsSync(path.join(sub, 'rife-ncnn-vulkan.exe'))) continue;
    const inner = await fs.promises.readdir(sub);
    for (const item of inner) {
      const src = path.join(sub, item);
      const dst = path.join(targetDir, item);
      await fs.promises.rm(dst, { recursive: true, force: true }).catch(() => undefined);
      await fs.promises.rename(src, dst);
    }
    await fs.promises.rm(sub, { recursive: true, force: true }).catch(() => undefined);
    break;
  }
}

export async function downloadAndInstallRife(
  jobId: string,
  onProgress: ProgressSink
): Promise<RifeStatus> {
  processWatchdog.clearCancelled(jobId);
  const targetDir = getRifeDir();
  await fs.promises.mkdir(targetDir, { recursive: true });

  const tempZip = path.join(os.tmpdir(), `yedp-rife-${process.pid}-${Date.now()}.zip`);
  try {
    onProgress({
      jobId,
      kind: 'rife',
      stage: 'Downloading RIFE Optical-Flow Engine...',
      percent: 2,
      detail: 'Connecting...',
    });

    await downloadFileWithRedirects(jobId, RIFE_ZIP_URL, tempZip, (percent, detail) => {
      onProgress({
        jobId,
        kind: 'rife',
        stage: 'Downloading RIFE Optical-Flow Engine...',
        percent: Math.min(90, percent),
        detail,
      });
    });

    const zipStat = await fs.promises.stat(tempZip);
    if (zipStat.size < MIN_RIFE_ZIP_BYTES) {
      throw new Error(`Downloaded RIFE archive is incomplete (${zipStat.size} bytes).`);
    }

    onProgress({
      jobId,
      kind: 'rife',
      stage: 'Extracting RIFE Vulkan weights...',
      percent: 93,
      detail: targetDir,
    });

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

    await flattenNestedRifeDir(targetDir);

    onProgress({
      jobId,
      kind: 'rife',
      stage: 'RIFE Optical-Flow ready!',
      percent: 100,
      detail: 'Installed locally',
    });

    return await checkRifeStatus();
  } finally {
    processWatchdog.clearCancelled(jobId);
    await fs.promises.rm(tempZip, { force: true }).catch(() => undefined);
  }
}
