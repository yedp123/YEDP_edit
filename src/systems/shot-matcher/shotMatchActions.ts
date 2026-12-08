import {
  ADJUSTMENT_SYNTHETIC_ASSET_ID,
  GradeParams,
  MediaAsset,
  ProjectState,
  TITLE_SYNTHETIC_ASSET_ID,
  TimelineClip,
} from '../../contracts';
import { findAssetById, findClipLocation } from '../core';
import { getRoiForMode, sampleClipFrames } from './frameSampler';
import { solveMatchAsync } from './matchWorkerClient';
import { AnalysisMetrics, RoiMode, SampleWindowMode } from './types';

export function isMatchableVideoClip(clip: TimelineClip): boolean {
  return (
    !clip.title &&
    !clip.isAdjustment &&
    clip.assetId !== TITLE_SYNTHETIC_ASSET_ID &&
    clip.assetId !== ADJUSTMENT_SYNTHETIC_ASSET_ID
  );
}

export function findPreviousVideoClip(
  project: ProjectState,
  targetClip: TimelineClip
): TimelineClip | null {
  const sameTrack = project.tracks.find((t) => t.id === targetClip.trackId && t.kind === 'video');
  const candidates = sameTrack
    ? sameTrack.clips
    : project.tracks.filter((t) => t.kind === 'video').flatMap((t) => t.clips);

  let best: TimelineClip | null = null;
  for (const c of candidates) {
    if (c.id === targetClip.id || !isMatchableVideoClip(c)) continue;
    const endTicks = c.timelineStartTicks + c.durationTicks;
    if (endTicks <= targetClip.timelineStartTicks + 1) {
      if (!best || endTicks > best.timelineStartTicks + best.durationTicks) {
        best = c;
      }
    }
  }
  return best;
}

export function resolveReferenceTarget(
  project: ProjectState,
  clip: TimelineClip,
  prevClip: TimelineClip | null,
  videoAssets: readonly MediaAsset[]
): { asset: MediaAsset | null; refClip: TimelineClip | null } {
  const { shotMatch } = clip.params;
  if (shotMatch.referenceClipId) {
    const loc = findClipLocation(project, shotMatch.referenceClipId);
    if (loc) return { asset: findAssetById(project, loc.clip.assetId) ?? null, refClip: loc.clip };
  }
  if (shotMatch.referenceAssetId) {
    return { asset: findAssetById(project, shotMatch.referenceAssetId) ?? null, refClip: null };
  }
  if (prevClip) {
    return { asset: findAssetById(project, prevClip.assetId) ?? null, refClip: prevClip };
  }
  return { asset: videoAssets[0] ?? null, refClip: null };
}

export async function runSingleShotMatch(opts: {
  refAsset: MediaAsset;
  refClip: TimelineClip | null;
  targetAsset: MediaAsset;
  targetClip: TimelineClip;
  sampleMode: SampleWindowMode;
  roiMode: RoiMode;
  proxyEnabled: boolean;
}): Promise<{ grade: GradeParams; metrics: AnalysisMetrics }> {
  const roi = getRoiForMode(opts.roiMode);
  const [refFrames, tgtFrames] = await Promise.all([
    sampleClipFrames(opts.refAsset, {
      windowMode: opts.sampleMode,
      isReference: true,
      clip: opts.refClip,
      proxyEnabled: opts.proxyEnabled,
    }),
    sampleClipFrames(opts.targetAsset, {
      windowMode: opts.sampleMode,
      isReference: false,
      clip: opts.targetClip,
      proxyEnabled: opts.proxyEnabled,
    }),
  ]);
  const result = await solveMatchAsync(refFrames, tgtFrames, roi, roi);
  const keepStrength = opts.targetClip.params.grade.strength;
  return {
    grade: { ...result.grade, strength: keepStrength > 0 ? keepStrength : 100 },
    metrics: result.afterMetrics,
  };
}

export async function runBatchShotMatch(opts: {
  project: ProjectState;
  refAsset: MediaAsset;
  refClip: TimelineClip | null;
  targets: readonly TimelineClip[];
  activeClipId: string;
  sampleMode: SampleWindowMode;
  roiMode: RoiMode;
  proxyEnabled: boolean;
  onProgress: (done: number, total: number) => void;
}): Promise<{
  updates: {
    clipId: string;
    params: {
      grade: GradeParams;
      shotMatch: { referenceAssetId: string; referenceClipId: string | null; matchScore: number };
    };
  }[];
  activeMetrics: AnalysisMetrics | null;
}> {
  const roi = getRoiForMode(opts.roiMode);
  const refFrames = await sampleClipFrames(opts.refAsset, {
    windowMode: opts.sampleMode,
    isReference: true,
    clip: opts.refClip,
    proxyEnabled: opts.proxyEnabled,
  });

  const updates: {
    clipId: string;
    params: {
      grade: GradeParams;
      shotMatch: { referenceAssetId: string; referenceClipId: string | null; matchScore: number };
    };
  }[] = [];
  let activeMetrics: AnalysisMetrics | null = null;

  for (let i = 0; i < opts.targets.length; i++) {
    const tgtClip = opts.targets[i]!;
    const tgtAsset = findAssetById(opts.project, tgtClip.assetId);
    if (tgtAsset) {
      const tgtFrames = await sampleClipFrames(tgtAsset, {
        windowMode: opts.sampleMode,
        isReference: false,
        clip: tgtClip,
        proxyEnabled: opts.proxyEnabled,
      });
      const result = await solveMatchAsync(refFrames, tgtFrames, roi, roi);
      const keepStrength = tgtClip.params.grade.strength;
      updates.push({
        clipId: tgtClip.id,
        params: {
          grade: { ...result.grade, strength: keepStrength > 0 ? keepStrength : 100 },
          shotMatch: {
            referenceAssetId: opts.refAsset.id,
            referenceClipId: opts.refClip?.id ?? null,
            matchScore: result.afterMetrics.matchScore,
          },
        },
      });
      if (tgtClip.id === opts.activeClipId) activeMetrics = result.afterMetrics;
    }
    opts.onProgress(i + 1, opts.targets.length);
  }

  return { updates, activeMetrics };
}
