import { GradeParams } from '../../contracts';
import { computeAnalysisMetrics, computeStatsFromBuffers } from './frameStats';
import { solveAutoMatch } from './matchSolver';
import { AnalysisMetrics, NormalizedRect, RawFrameBuffer } from './types';

export interface MatchWorkerRequest {
  readonly id: number;
  readonly refFrames: readonly RawFrameBuffer[];
  readonly tgtFrames: readonly RawFrameBuffer[];
  readonly refRoi: NormalizedRect | null;
  readonly tgtRoi: NormalizedRect | null;
}

export interface MatchWorkerResponse {
  readonly id: number;
  readonly grade?: GradeParams;
  readonly beforeMetrics?: AnalysisMetrics;
  readonly afterMetrics?: AnalysisMetrics;
  readonly error?: string;
}

self.onmessage = (e: MessageEvent<MatchWorkerRequest>): void => {
  const { id, refFrames, tgtFrames, refRoi, tgtRoi } = e.data;
  try {
    const refStats = computeStatsFromBuffers(refFrames, refRoi);
    const beforeTgtStats = computeStatsFromBuffers(tgtFrames, tgtRoi);
    const beforeMetrics = computeAnalysisMetrics(refStats, beforeTgtStats);

    const grade = solveAutoMatch(refFrames, tgtFrames, refRoi, tgtRoi);
    const afterTgtStats = computeStatsFromBuffers(tgtFrames, tgtRoi, grade);
    const afterMetrics = computeAnalysisMetrics(refStats, afterTgtStats);

    const response: MatchWorkerResponse = { id, grade, beforeMetrics, afterMetrics };
    self.postMessage(response);
  } catch (err) {
    const response: MatchWorkerResponse = {
      id,
      error: err instanceof Error ? err.message : 'Shot Matcher worker failed.',
    };
    self.postMessage(response);
  }
};
