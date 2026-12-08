import { MediaAsset, RationalFps, Ticks, TimelineClip } from '../contracts';

export interface SeamlessCutSuggestion {
  readonly leftNewEndTicks: Ticks;
  readonly rightNewStartTicks: Ticks;
  readonly score: number;
}

export type SeamFinderHandler = (opts: {
  readonly clipA: TimelineClip;
  readonly assetA: MediaAsset;
  readonly clipB: TimelineClip;
  readonly assetB: MediaAsset;
  readonly fps: RationalFps;
  readonly proxyEnabled: boolean;
}) => Promise<SeamlessCutSuggestion | null>;

let registeredHandler: SeamFinderHandler | null = null;

export function registerSeamFinderHandler(handler: SeamFinderHandler): void {
  registeredHandler = handler;
}

export async function runSeamFinderSuggestion(opts: {
  readonly clipA: TimelineClip;
  readonly assetA: MediaAsset;
  readonly clipB: TimelineClip;
  readonly assetB: MediaAsset;
  readonly fps: RationalFps;
  readonly proxyEnabled: boolean;
}): Promise<SeamlessCutSuggestion | null> {
  if (!registeredHandler) return null;
  return await registeredHandler(opts);
}
