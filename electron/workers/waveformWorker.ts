import { spawn } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { WaveformPeaksRequest, WaveformPeaksResult } from '../../src/contracts/ipc-types';
import { processWatchdog } from '../main/processWatchdog';
import { getFfmpegPath, hashFileKey } from './binaryLookup';
import { ProgressSink, withLightJobSlot } from './jobManager';

const SAMPLE_RATE = 8000;
const SAMPLES_PER_PEAK = 40; // 200 peaks/sec at 8 kHz
const MAX_PEAKS = 24000;

export function condensePeaksArray(rawPeaks: readonly number[], maxPeaks = MAX_PEAKS): number[] {
  if (rawPeaks.length <= maxPeaks) return rawPeaks.slice();
  const stride = rawPeaks.length / maxPeaks;
  const condensed: number[] = [];
  for (let i = 0; i < maxPeaks; i++) {
    const start = Math.floor(i * stride);
    const end = Math.min(rawPeaks.length, Math.floor((i + 1) * stride));
    let peak = 0;
    for (let j = start; j < end; j++) {
      const val = rawPeaks[j] ?? 0;
      if (val > peak) peak = val;
    }
    condensed.push(peak);
  }
  return condensed;
}

export function downsamplePcmPeaks(pcmChunks: readonly Buffer[], maxPeaks = MAX_PEAKS): number[] {
  const rawPeaks: number[] = [];
  let maxInBucket = 0;
  let countInBucket = 0;

  for (const chunk of pcmChunks) {
    const usableBytes = chunk.length - (chunk.length % 2);
    for (let i = 0; i < usableBytes; i += 2) {
      const sample = Math.abs(chunk.readInt16LE(i)) / 32768;
      if (sample > maxInBucket) maxInBucket = sample;
      countInBucket += 1;
      if (countInBucket >= SAMPLES_PER_PEAK) {
        rawPeaks.push(Math.round(maxInBucket * 1000) / 1000);
        maxInBucket = 0;
        countInBucket = 0;
      }
    }
  }
  if (countInBucket > 0) {
    rawPeaks.push(Math.round(maxInBucket * 1000) / 1000);
  }

  return condensePeaksArray(rawPeaks, maxPeaks);
}

export async function extractWaveformPeaks(
  req: WaveformPeaksRequest,
  onProgress?: ProgressSink
): Promise<WaveformPeaksResult> {
  const stat = await fs.promises.stat(req.filePath);
  const key = hashFileKey(req.filePath, stat.size, stat.mtimeMs);
  const waveformsDir = path.join(req.cacheRoot, 'waveforms');
  await fs.promises.mkdir(waveformsDir, { recursive: true });
  const waveformPath = path.join(waveformsDir, `${key}.peaks.json`);

  if (fs.existsSync(waveformPath)) {
    try {
      const cached = JSON.parse(await fs.promises.readFile(waveformPath, 'utf-8')) as {
        peaks?: number[];
      };
      if (Array.isArray(cached.peaks)) {
        return {
          assetId: req.assetId,
          waveformPath,
          sampleCount: cached.peaks.length,
          peaks: cached.peaks,
        };
      }
    } catch {
      // regenerate if cache file is corrupt
    }
  }

  processWatchdog.clearCancelled(req.jobId);
  onProgress?.({
    jobId: req.jobId,
    kind: 'waveform',
    stage: 'Extracting waveform peaks...',
    percent: 15,
  });

  try {
    const peaks = await withLightJobSlot(
      () =>
        new Promise<number[]>((resolve, reject) => {
          const proc = spawn(
            getFfmpegPath(),
            [
              '-v',
              'error',
              '-i',
              req.filePath,
              '-vn',
              '-ac',
              '1',
              '-ar',
              String(SAMPLE_RATE),
              '-f',
              's16le',
              'pipe:1',
            ],
            { windowsHide: true }
          );
          processWatchdog.register(req.jobId, proc);

          const rawPeaks: number[] = [];
          let maxInBucket = 0;
          let countInBucket = 0;
          let carryByte: number | null = null;
          let stderr = '';

          proc.stdout.on('data', (chunk: Buffer) => {
            let offset = 0;
            if (carryByte !== null && chunk.length > 0) {
              const combined = Buffer.from([carryByte, chunk[0]!]);
              const sample = Math.abs(combined.readInt16LE(0)) / 32768;
              if (sample > maxInBucket) maxInBucket = sample;
              countInBucket += 1;
              if (countInBucket >= SAMPLES_PER_PEAK) {
                rawPeaks.push(Math.round(maxInBucket * 1000) / 1000);
                maxInBucket = 0;
                countInBucket = 0;
              }
              carryByte = null;
              offset = 1;
            }
            const rem = chunk.length - offset;
            const evenEnd = offset + rem - (rem % 2);
            for (let i = offset; i < evenEnd; i += 2) {
              const sample = Math.abs(chunk.readInt16LE(i)) / 32768;
              if (sample > maxInBucket) maxInBucket = sample;
              countInBucket += 1;
              if (countInBucket >= SAMPLES_PER_PEAK) {
                rawPeaks.push(Math.round(maxInBucket * 1000) / 1000);
                maxInBucket = 0;
                countInBucket = 0;
              }
            }
            if (evenEnd < chunk.length) {
              carryByte = chunk[evenEnd]!;
            }
          });
          proc.stderr.on('data', (d: Buffer) => {
            stderr += d.toString();
            if (stderr.length > 4000) stderr = stderr.slice(-4000);
          });
          proc.on('error', reject);
          proc.on('close', (code) => {
            if (processWatchdog.isCancelled(req.jobId)) {
              reject(new Error(`Waveform job "${req.jobId}" cancelled.`));
              return;
            }
            if (code === 0) {
              if (countInBucket > 0) {
                rawPeaks.push(Math.round(maxInBucket * 1000) / 1000);
              }
              resolve(condensePeaksArray(rawPeaks, MAX_PEAKS));
            } else {
              reject(new Error(`Waveform extraction failed (code ${code}): ${stderr.trim()}`));
            }
          });
        })
    );

    const partPath = `${waveformPath}.${process.pid}.${Date.now()}.part`;
    await fs.promises.writeFile(
      partPath,
      JSON.stringify({ version: 1, sampleCount: peaks.length, peaks }),
      'utf-8'
    );
    await fs.promises.rename(partPath, waveformPath);

    onProgress?.({
      jobId: req.jobId,
      kind: 'waveform',
      stage: 'Waveform ready',
      percent: 100,
    });

    return {
      assetId: req.assetId,
      waveformPath,
      sampleCount: peaks.length,
      peaks,
    };
  } finally {
    processWatchdog.clearCancelled(req.jobId);
  }
}
