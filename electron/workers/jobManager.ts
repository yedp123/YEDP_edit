import { spawn } from 'node:child_process';
import { JobKind, JobProgressEvent } from '../../src/contracts/ipc-types';
import { processWatchdog } from '../main/processWatchdog';
import { getFfmpegPath } from './binaryLookup';

export type ProgressSink = (event: JobProgressEvent) => void;

export interface SpawnTextResult {
  readonly stdout: string;
  readonly stderr: string;
}

const MAX_STDOUT_CHARS = 512_000;
const MAX_CONCURRENT_LIGHT_JOBS = 4;
let activeLightJobs = 0;
const lightQueue: (() => void)[] = [];

export async function withLightJobSlot<T>(fn: () => Promise<T>): Promise<T> {
  if (activeLightJobs >= MAX_CONCURRENT_LIGHT_JOBS) {
    await new Promise<void>((resolve) => lightQueue.push(resolve));
  }
  activeLightJobs += 1;
  try {
    return await fn();
  } finally {
    activeLightJobs -= 1;
    const next = lightQueue.shift();
    next?.();
  }
}

export function runTrackedCommand(
  jobId: string,
  cmd: string,
  args: readonly string[],
  opts?: { readonly cwd?: string }
): Promise<SpawnTextResult> {
  if (processWatchdog.isCancelled(jobId)) {
    return Promise.reject(new Error(`Job "${jobId}" cancelled.`));
  }

  return new Promise((resolve, reject) => {
    const proc = spawn(cmd, [...args], { windowsHide: true, cwd: opts?.cwd });
    processWatchdog.register(jobId, proc);

    let stdout = '';
    let stderr = '';

    proc.stdout.on('data', (chunk: Buffer) => {
      if (stdout.length < MAX_STDOUT_CHARS) {
        stdout += chunk.toString();
      }
    });
    proc.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString();
      if (stderr.length > 12_000) stderr = stderr.slice(-12_000);
    });

    proc.on('error', (err) => {
      reject(err);
    });

    proc.on('close', (code) => {
      if (processWatchdog.isCancelled(jobId)) {
        reject(new Error(`Job "${jobId}" cancelled.`));
        return;
      }
      if (code === 0) {
        resolve({ stdout, stderr });
      } else {
        reject(new Error(stderr.trim() || `${cmd} exited with code ${code}`));
      }
    });
  });
}

export function runTrackedFfmpegJob(opts: {
  readonly jobId: string;
  readonly kind: JobKind;
  readonly stage: string;
  readonly args: readonly string[];
  readonly totalDurationSec: number;
  readonly onProgress?: ProgressSink;
}): Promise<void> {
  const { jobId, kind, stage, args, totalDurationSec, onProgress } = opts;
  if (processWatchdog.isCancelled(jobId)) {
    return Promise.reject(new Error(`Job "${jobId}" cancelled.`));
  }

  return new Promise((resolve, reject) => {
    const ffmpeg = getFfmpegPath();
    const fullArgs = ['-y', '-hide_banner', '-progress', 'pipe:1', '-nostats', ...args];
    const proc = spawn(ffmpeg, fullArgs, { windowsHide: true });
    processWatchdog.register(jobId, proc);

    let stderrLog = '';

    proc.stdout.on('data', (chunk: Buffer) => {
      const text = chunk.toString();
      const match = text.match(/out_time_us=(\d+)/);
      if (match && totalDurationSec > 0 && onProgress) {
        const sec = Number(match[1]) / 1_000_000;
        const pct = Math.min(99, Math.max(1, Math.round((sec / totalDurationSec) * 100)));
        onProgress({
          jobId,
          kind,
          stage,
          percent: pct,
          detail: `${sec.toFixed(1)}s / ${totalDurationSec.toFixed(1)}s`,
        });
      }
    });

    proc.stderr.on('data', (chunk: Buffer) => {
      stderrLog += chunk.toString();
      if (stderrLog.length > 8000) stderrLog = stderrLog.slice(-8000);
    });

    proc.on('error', (err) => {
      reject(err);
    });

    proc.on('close', (code) => {
      if (processWatchdog.isCancelled(jobId)) {
        reject(new Error(`Job "${jobId}" cancelled.`));
      } else if (code === 0) {
        onProgress?.({ jobId, kind, stage: 'Complete', percent: 100 });
        resolve();
      } else {
        reject(new Error(`FFmpeg failed (code ${code}): ${stderrLog.trim().slice(-500)}`));
      }
    });
  });
}

export function cancelTrackedJob(jobId: string): boolean {
  return processWatchdog.killJob(jobId);
}
