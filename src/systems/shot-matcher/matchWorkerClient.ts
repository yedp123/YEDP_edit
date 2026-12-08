import { GradeParams } from '../../contracts';
import { computeAnalysisMetrics, computeStatsFromBuffers } from './frameStats';
import { solveAutoMatch } from './matchSolver';
import type { MatchWorkerRequest, MatchWorkerResponse } from './matchWorker';
import { AnalysisMetrics, NormalizedRect, RawFrameBuffer } from './types';

export interface MatchSolveResult {
  readonly grade: GradeParams;
  readonly beforeMetrics: AnalysisMetrics;
  readonly afterMetrics: AnalysisMetrics;
}

let workerInstance: Worker | null = null;
let nextRequestId = 1;
const pending = new Map<
  number,
  { resolve: (r: MatchSolveResult) => void; reject: (err: Error) => void }
>();

function getWorker(): Worker | null {
  if (typeof Worker === 'undefined') return null;
  if (!workerInstance) {
    workerInstance = new Worker(new URL('./matchWorker.ts', import.meta.url), { type: 'module' });
    workerInstance.onmessage = (e: MessageEvent<MatchWorkerResponse>): void => {
      const { id, grade, beforeMetrics, afterMetrics, error } = e.data;
      const entry = pending.get(id);
      if (!entry) return;
      pending.delete(id);
      if (error || !grade || !beforeMetrics || !afterMetrics) {
        entry.reject(new Error(error ?? 'Unknown Shot Matcher worker error'));
      } else {
        entry.resolve({ grade, beforeMetrics, afterMetrics });
      }
    };
    workerInstance.onerror = (err): void => {
      for (const [, entry] of pending) {
        entry.reject(new Error(err.message || 'Shot Matcher worker crashed'));
      }
      pending.clear();
      workerInstance = null;
    };
  }
  return workerInstance;
}

export async function solveMatchAsync(
  refFrames: readonly RawFrameBuffer[],
  tgtFrames: readonly RawFrameBuffer[],
  refRoi: NormalizedRect | null = null,
  tgtRoi: NormalizedRect | null = null
): Promise<MatchSolveResult> {
  const worker = getWorker();
  if (!worker) {
    const refStats = computeStatsFromBuffers(refFrames, refRoi);
    const beforeTgtStats = computeStatsFromBuffers(tgtFrames, tgtRoi);
    const beforeMetrics = computeAnalysisMetrics(refStats, beforeTgtStats);
    const grade = solveAutoMatch(refFrames, tgtFrames, refRoi, tgtRoi);
    const afterTgtStats = computeStatsFromBuffers(tgtFrames, tgtRoi, grade);
    const afterMetrics = computeAnalysisMetrics(refStats, afterTgtStats);
    return { grade, beforeMetrics, afterMetrics };
  }

  const id = nextRequestId++;
  const req: MatchWorkerRequest = { id, refFrames, tgtFrames, refRoi, tgtRoi };
  return new Promise<MatchSolveResult>((resolve, reject) => {
    pending.set(id, { resolve, reject });
    worker.postMessage(req);
  });
}
