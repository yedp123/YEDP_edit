import * as fs from 'node:fs';
import * as path from 'node:path';
import { ProxyGenerateRequest, ProxyGenerateResult } from '../../src/contracts/ipc-types';
import { ticksToSeconds } from '../../src/contracts/time';
import { processWatchdog } from '../main/processWatchdog';
import { hashFileKey } from './binaryLookup';
import { ProgressSink, runTrackedFfmpegJob } from './jobManager';
import { probeMediaFile } from './probeWorker';

export async function generateScrubProxy(
  req: ProxyGenerateRequest,
  onProgress?: ProgressSink
): Promise<ProxyGenerateResult> {
  const stat = await fs.promises.stat(req.filePath);
  const key = hashFileKey(req.filePath, stat.size, stat.mtimeMs);
  const proxiesDir = path.join(req.cacheRoot, 'proxies');
  await fs.promises.mkdir(proxiesDir, { recursive: true });

  const proxyPath = path.join(proxiesDir, `${key}.mp4`);
  if (fs.existsSync(proxyPath)) {
    const cachedStat = await fs.promises.stat(proxyPath);
    if (cachedStat.size > 0) {
      return { assetId: req.assetId, proxyPath };
    }
  }

  processWatchdog.clearCancelled(req.jobId);
  const probe = await probeMediaFile(req.filePath, req.jobId);
  const totalSec = Math.max(0.1, ticksToSeconds(probe.durationTicks));
  const tempPath = path.join(proxiesDir, `${key}.${Date.now()}.part.mp4`);

  const args: string[] = [
    '-i',
    req.filePath,
    '-vf',
    'scale=-2:720',
    '-c:v',
    'libx264',
    '-preset',
    'veryfast',
    '-crf',
    '23',
    '-g',
    '4',
    '-keyint_min',
    '4',
    '-sc_threshold',
    '0',
    '-pix_fmt',
    'yuv420p',
  ];

  if (probe.hasAudio) {
    args.push('-c:a', 'aac', '-b:a', '128k');
  } else {
    args.push('-an');
  }
  args.push('-movflags', '+faststart', tempPath);

  try {
    onProgress?.({
      jobId: req.jobId,
      kind: 'proxy',
      stage: 'Encoding 720p short-GOP proxy...',
      percent: 1,
      detail: path.basename(req.filePath),
    });

    await runTrackedFfmpegJob({
      jobId: req.jobId,
      kind: 'proxy',
      stage: 'Encoding 720p proxy',
      args,
      totalDurationSec: totalSec,
      onProgress,
    });

    await fs.promises.rename(tempPath, proxyPath);
    return { assetId: req.assetId, proxyPath };
  } finally {
    processWatchdog.clearCancelled(req.jobId);
    try {
      if (fs.existsSync(tempPath)) {
        await fs.promises.rm(tempPath, { force: true });
      }
    } catch {
      // ignore temp cleanup failure
    }
  }
}
