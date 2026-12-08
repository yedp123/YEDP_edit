import { Ticks } from '../contracts';

type PlayheadListener = (ticks: Ticks) => void;

let currentTicks: Ticks = 0;
let seekHandler: ((ticks: Ticks) => void) | null = null;
const listeners = new Set<PlayheadListener>();

export function registerPlayheadBridge(seeker: (ticks: Ticks) => void): void {
  seekHandler = seeker;
}

export function notifyPlayheadBridge(ticks: Ticks): void {
  if (ticks === currentTicks) return;
  currentTicks = ticks;
  for (const fn of listeners) {
    fn(ticks);
  }
}

export function getBridgePlayheadTicks(): Ticks {
  return currentTicks;
}

export function seekBridgePlayheadTicks(ticks: Ticks): void {
  seekHandler?.(ticks);
}

export function subscribeBridgePlayheadTicks(cb: PlayheadListener): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}
