import { KeyframePoint, Ticks } from '../../contracts';
import {
  CentroidSample,
  buildDeadZoneReframeKeyframes,
  computeSubjectCentroid,
} from './autoReframeMath';
import { RawFrameBuffer } from './types';

export interface AutoReframeWorkerFrameInput {
  readonly sourceOffsetTicks: Ticks;
  readonly frame: RawFrameBuffer;
  readonly matteFrame?: RawFrameBuffer | null;
}

export interface AutoReframeWorkerRequest {
  readonly id: number;
  readonly samples: readonly AutoReframeWorkerFrameInput[];
  readonly seqW: number;
  readonly seqH: number;
  readonly mediaW: number;
  readonly mediaH: number;
  readonly scaleX: number;
  readonly scaleY: number;
}

export interface AutoReframeWorkerResponse {
  readonly id: number;
  readonly posXKeyframes?: readonly KeyframePoint[];
  readonly posYKeyframes?: readonly KeyframePoint[];
  readonly error?: string;
}

self.onmessage = (e: MessageEvent<AutoReframeWorkerRequest>): void => {
  const { id, samples, seqW, seqH, mediaW, mediaH, scaleX, scaleY } = e.data;
  try {
    const centroids: CentroidSample[] = samples.map((s) => {
      const c = computeSubjectCentroid(s.frame, s.matteFrame);
      return { sourceOffsetTicks: s.sourceOffsetTicks, cx: c.cx, cy: c.cy };
    });
    const { posXKeyframes, posYKeyframes } = buildDeadZoneReframeKeyframes({
      samples: centroids,
      seqW,
      seqH,
      mediaW,
      mediaH,
      scaleX,
      scaleY,
    });
    const res: AutoReframeWorkerResponse = { id, posXKeyframes, posYKeyframes };
    self.postMessage(res);
  } catch (err) {
    const res: AutoReframeWorkerResponse = {
      id,
      error: err instanceof Error ? err.message : 'Auto-reframe worker failed.',
    };
    self.postMessage(res);
  }
};
