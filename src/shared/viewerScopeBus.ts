export interface ScopeFrameData {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8ClampedArray;
}

type ScopeListener = (frame: ScopeFrameData) => void;

const listeners = new Set<ScopeListener>();
let latestFrame: ScopeFrameData | null = null;

export function hasScopeSubscribers(): boolean {
  return listeners.size > 0;
}

export function publishScopeFrame(frame: ScopeFrameData): void {
  latestFrame = frame;
  for (const fn of listeners) {
    fn(frame);
  }
}

export function subscribeScopeFrame(fn: ScopeListener): () => void {
  listeners.add(fn);
  if (latestFrame) fn(latestFrame);
  return () => {
    listeners.delete(fn);
  };
}
