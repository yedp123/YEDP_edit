import { KeyframePoint } from '../../contracts';
import { buildDeadZoneReframeKeyframes, computeSubjectCentroid } from './autoReframeMath';
import type { AutoReframeWorkerRequest, AutoReframeWorkerResponse } from './autoReframeWorker';

let workerInstance: Worker | null = null;
let nextId = 1;

const pending = new Map<
  number,
  {
    resolve: (res: {
      readonly posXKeyframes: readonly KeyframePoint[];
      readonly posYKeyframes: readonly KeyframePoint[];
    }) => void;
    reject: (err: Error) => void;
  }
>();

function getWorker(): Worker | null {
  if (typeof Worker === 'undefined') return null;
  if (!workerInstance) {
    workerInstance = new Worker(new URL('./autoReframeWorker.ts', import.meta.url), {
      type: 'module',
    });
    workerInstance.onmessage = (e: MessageEvent<AutoReframeWorkerResponse>) => {
      const { id, posXKeyframes, posYKeyframes, error } = e.data;
      const entry = pending.get(id);
      if (!entry) return;
      pending.delete(id);
      if (error) entry.reject(new Error(error));
      else
        entry.resolve({
          posXKeyframes: posXKeyframes ?? [],
          posYKeyframes: posYKeyframes ?? [],
        });
    };
    workerInstance.onerror = (ev) => {
      const err = new Error(ev.message || 'Auto-reframe worker crashed.');
      for (const [, entry] of pending) entry.reject(err);
      pending.clear();
      workerInstance?.terminate();
      workerInstance = null;
    };
  }
  return workerInstance;
}

export async function solveClipReframeAsync(
  req: Omit<AutoReframeWorkerRequest, 'id'>
): Promise<{
  readonly posXKeyframes: readonly KeyframePoint[];
  readonly posYKeyframes: readonly KeyframePoint[];
}> {
  const worker = getWorker();
  if (!worker) {
    const centroids = req.samples.map((s) => {
      const c = computeSubjectCentroid(s.frame, s.matteFrame);
      return { sourceOffsetTicks: s.sourceOffsetTicks, cx: c.cx, cy: c.cy };
    });
    return buildDeadZoneReframeKeyframes({
      samples: centroids,
      seqW: req.seqW,
      seqH: req.seqH,
      mediaW: req.mediaW,
      mediaH: req.mediaH,
      scaleX: req.scaleX,
      scaleY: req.scaleY,
    });
  }
  const id = nextId++;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    worker.postMessage({ id, ...req } satisfies AutoReframeWorkerRequest);
  });
}
