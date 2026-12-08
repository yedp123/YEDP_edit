import {
  JobProgressEvent,
  SceneCutDetectRequest,
  SceneCutDetectResult,
} from '../../src/contracts/ipc-types';
import { processWatchdog } from '../main/processWatchdog';
import { getFfmpegPath } from './binaryLookup';
import { runTrackedCommand, withLightJobSlot } from './jobManager';

export function parseScdetOutput(output: string): number[] {
  const times: number[] = [];
  const re = /lavfi\.scd\.time=([0-9]+(?:\.[0-9]+)?)/g;
  let match: RegExpExecArray | null = re.exec(output);
  while (match !== null) {
    const val = Number(match[1]);
    if (Number.isFinite(val) && val > 0.04) {
      times.push(val);
    }
    match = re.exec(output);
  }
  return Array.from(new Set(times)).sort((a, b) => a - b);
}

export async function detectSceneCutsInVideo(
  req: SceneCutDetectRequest,
  onProgress?: (ev: JobProgressEvent) => void
): Promise<SceneCutDetectResult> {
  processWatchdog.clearCancelled(req.jobId);
  try {
    return await withLightJobSlot(async () => {
      if (processWatchdog.isCancelled(req.jobId)) {
        throw new Error(`Job "${req.jobId}" cancelled.`);
      }
      const ffmpeg = getFfmpegPath();
      const threshold = Math.max(4, Math.min(40, req.threshold ?? 12));
      const startSec = Math.max(0, req.startSec);
      const durSec = Math.max(0.1, req.durationSec);

      onProgress?.({
        jobId: req.jobId,
        kind: 'probe',
        stage: 'Detecting scene cuts...',
        percent: 15,
      });

      const args = [
        '-hide_banner',
        '-nostats',
        '-ss',
        startSec.toFixed(4),
        '-i',
        req.filePath,
        '-t',
        durSec.toFixed(4),
        '-an',
        '-vf',
        `scdet=threshold=${threshold}:sc_pass=1,metadata=mode=print:key=lavfi.scd.time:file=-`,
        '-f',
        'null',
        '-',
      ];

      const res = await runTrackedCommand(req.jobId, ffmpeg, args);
      const cutTimesSec = parseScdetOutput(`${res.stdout}\n${res.stderr}`);

      onProgress?.({
        jobId: req.jobId,
        kind: 'probe',
        stage: `Detected ${cutTimesSec.length} scene cut(s)`,
        percent: 100,
      });

      return { cutTimesSec };
    });
  } finally {
    processWatchdog.clearCancelled(req.jobId);
  }
}
