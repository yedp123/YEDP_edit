import { SeamCandidate, SeamSampleFrame, findBestSeamPair } from './seamFinderMath';
import type { SeamFinderWorkerRequest, SeamFinderWorkerResponse } from './seamFinderWorker';

let workerInstance: Worker | null = null;
let nextId = 1;

const pending = new Map<
  number,
  { resolve: (res: SeamCandidate | null) => void; reject: (err: Error) => void }
>();

function getWorker(): Worker | null {
  if (typeof Worker === 'undefined') return null;
  if (!workerInstance) {
    workerInstance = new Worker(new URL('./seamFinderWorker.ts', import.meta.url), {
      type: 'module',
    });
    workerInstance.onmessage = (e: MessageEvent<SeamFinderWorkerResponse>) => {
      const { id, candidate, error } = e.data;
      const entry = pending.get(id);
      if (!entry) return;
      pending.delete(id);
      if (error) entry.reject(new Error(error));
      else entry.resolve(candidate ?? null);
    };
    workerInstance.onerror = (ev) => {
      const err = new Error(ev.message || 'Seam finder worker crashed.');
      for (const [, entry] of pending) entry.reject(err);
      pending.clear();
      workerInstance?.terminate();
      workerInstance = null;
    };
  }
  return workerInstance;
}

export async function findBestSeamAsync(
  samplesA: readonly SeamSampleFrame[],
  samplesB: readonly SeamSampleFrame[]
): Promise<SeamCandidate | null> {
  const worker = getWorker();
  if (!worker) {
    return findBestSeamPair(samplesA, samplesB);
  }
  const id = nextId++;
  return new Promise<SeamCandidate | null>((resolve, reject) => {
    pending.set(id, { resolve, reject });
    const req: SeamFinderWorkerRequest = { id, samplesA, samplesB };
    worker.postMessage(req);
  });
}
