import { SeamCandidate, SeamSampleFrame, findBestSeamPair } from './seamFinderMath';

export interface SeamFinderWorkerRequest {
  readonly id: number;
  readonly samplesA: readonly SeamSampleFrame[];
  readonly samplesB: readonly SeamSampleFrame[];
}

export interface SeamFinderWorkerResponse {
  readonly id: number;
  readonly candidate?: SeamCandidate | null;
  readonly error?: string;
}

self.onmessage = (e: MessageEvent<SeamFinderWorkerRequest>): void => {
  const { id, samplesA, samplesB } = e.data;
  try {
    const candidate = findBestSeamPair(samplesA, samplesB);
    const response: SeamFinderWorkerResponse = { id, candidate };
    self.postMessage(response);
  } catch (err) {
    const response: SeamFinderWorkerResponse = {
      id,
      error: err instanceof Error ? err.message : 'Seam finder worker failed.',
    };
    self.postMessage(response);
  }
};
