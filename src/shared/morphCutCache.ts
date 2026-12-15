import {
  ClipTransition,
  MediaAsset,
  RationalFps,
  TimelineClip,
  clampMorphCutFrames,
  computeClipSourceTicks,
  computeMorphCutCacheKey,
  ticksPerFrame,
  ticksToSeconds,
} from '../contracts';
import { isCacheGenerationSuspended } from './cachePurgeGate';

const morphPathCache = new Map<string, string>();
const inFlightKeys = new Set<string>();
const failedKeys = new Map<string, number>();
const listeners = new Set<() => void>();

const FAILURE_COOLDOWN_MS = 15_000;

export function subscribeMorphCutCache(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function notifyListeners(): void {
  for (const fn of listeners) fn();
}

export function getCachedMorphCutPath(cacheKey: string): string | null {
  return morphPathCache.get(cacheKey) ?? null;
}

export function setCachedMorphCutPath(cacheKey: string, outputPath: string | null): void {
  if (outputPath) morphPathCache.set(cacheKey, outputPath);
  else morphPathCache.delete(cacheKey);
  notifyListeners();
}

export function clearMorphCutCache(): void {
  morphPathCache.clear();
  inFlightKeys.clear();
  failedKeys.clear();
  notifyListeners();
}

export function isMorphCutGenerating(cacheKey: string): boolean {
  return inFlightKeys.has(cacheKey);
}

export function ensureMorphCutGenerated(opts: {
  readonly transition: ClipTransition;
  readonly clipA: TimelineClip;
  readonly assetA: MediaAsset;
  readonly clipB: TimelineClip;
  readonly assetB: MediaAsset;
  readonly seqWidth: number;
  readonly seqHeight: number;
  readonly fps: RationalFps;
  readonly projectFilePath: string | null;
}): void {
  const { transition, clipA, assetA, clipB, assetB, seqWidth, seqHeight, fps, projectFilePath } = opts;
  if (transition.kind !== 'morph-cut') return;
  if (assetA.kind !== 'video' || assetB.kind !== 'video') return;
  if (assetA.filePath.startsWith('mock://') || assetB.filePath.startsWith('mock://')) return;
  if (isCacheGenerationSuspended()) return;

  const bridge = typeof window !== 'undefined' ? window.yedpBridge : undefined;
  if (!bridge?.transitions) return;

  const cacheKey = computeMorphCutCacheKey({
    clipA,
    assetA,
    clipB,
    assetB,
    transitionDurationTicks: transition.durationTicks,
    fps,
  });

  if (morphPathCache.has(cacheKey) || inFlightKeys.has(cacheKey)) return;
  const lastFail = failedKeys.get(cacheKey);
  if (lastFail && Date.now() - lastFail < FAILURE_COOLDOWN_MS) return;

  inFlightKeys.add(cacheKey);
  notifyListeners();

  const tpf = ticksPerFrame(fps);
  const frameCount = clampMorphCutFrames(Math.round(transition.durationTicks / Math.max(1, tpf)));
  const outTicksA = computeClipSourceTicks(
    clipA,
    Math.max(clipA.timelineStartTicks, clipA.timelineStartTicks + clipA.durationTicks - tpf)
  );
  const inTicksB = computeClipSourceTicks(clipB, clipB.timelineStartTicks);
  const jobId = `morph-${cacheKey}-${Date.now()}`;

  void (async () => {
    try {
      const cacheRoot = await bridge.media.getDefaultCacheRoot(projectFilePath);
      const res = await bridge.transitions.generateMorphCut({
        jobId,
        transitionId: transition.id,
        cacheKey,
        inputPathA: assetA.filePath,
        outgoingEndSecA: ticksToSeconds(outTicksA),
        inputPathB: assetB.filePath,
        incomingStartSecB: ticksToSeconds(inTicksB),
        frameCount,
        width: seqWidth,
        height: seqHeight,
        fps,
        cacheRoot,
        projectFilePath,
      });
      morphPathCache.set(cacheKey, res.outputPath);
      failedKeys.delete(cacheKey);
    } catch {
      failedKeys.set(cacheKey, Date.now());
    } finally {
      inFlightKeys.delete(cacheKey);
      notifyListeners();
    }
  })();
}
