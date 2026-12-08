import { ProjectState, TimelineClip, TimelineTrack, ticksPerFrame } from '../../contracts';
import { SeamlessCutSuggestion, runSeamFinderSuggestion, useEditorStore } from '../../shared';
import { findAssetById } from '../core';

export interface SeamRecommendation extends SeamlessCutSuggestion {
  readonly leftClipId: string;
  readonly rightClipId: string;
  readonly leftDeltaFrames: number;
  readonly rightDeltaFrames: number;
}

export function findAdjacentSeamPair(
  track: TimelineTrack,
  clipId: string
): { readonly left: TimelineClip; readonly right: TimelineClip } | null {
  const sorted = track.clips.slice().sort((a, b) => a.timelineStartTicks - b.timelineStartTicks);
  const idx = sorted.findIndex((c) => c.id === clipId);
  if (idx < 0) return null;
  const cur = sorted[idx]!;
  const next = sorted[idx + 1];
  if (next && cur.timelineStartTicks + cur.durationTicks === next.timelineStartTicks) {
    return { left: cur, right: next };
  }
  const prev = sorted[idx - 1];
  if (prev && prev.timelineStartTicks + prev.durationTicks === cur.timelineStartTicks) {
    return { left: prev, right: cur };
  }
  return null;
}

export async function analyzeSeamlessCutPair(
  project: ProjectState,
  leftClip: TimelineClip,
  rightClip: TimelineClip,
  proxyEnabled: boolean
): Promise<SeamRecommendation | null> {
  if (leftClip.title || leftClip.isAdjustment || rightClip.title || rightClip.isAdjustment) {
    return null;
  }
  const assetA = findAssetById(project, leftClip.assetId);
  const assetB = findAssetById(project, rightClip.assetId);
  if (!assetA || !assetB || assetA.kind !== 'video' || assetB.kind !== 'video') {
    return null;
  }

  const res = await runSeamFinderSuggestion({
    clipA: leftClip,
    assetA,
    clipB: rightClip,
    assetB,
    fps: project.sequence.fps,
    proxyEnabled,
  });
  if (!res) return null;

  const oldCut = leftClip.timelineStartTicks + leftClip.durationTicks;
  const tpf = ticksPerFrame(project.sequence.fps);
  return {
    ...res,
    leftClipId: leftClip.id,
    rightClipId: rightClip.id,
    leftDeltaFrames: Math.round((res.leftNewEndTicks - oldCut) / tpf),
    rightDeltaFrames: Math.round((res.rightNewStartTicks - oldCut) / tpf),
  };
}

export function applySeamlessCutRecommendation(rec: SeamRecommendation): void {
  useEditorStore.getState().dispatch({
    type: 'applySeamlessCutPoint',
    leftClipId: rec.leftClipId,
    rightClipId: rec.rightClipId,
    leftNewEndTicks: rec.leftNewEndTicks,
    rightNewStartTicks: rec.rightNewStartTicks,
    trimLinked: true,
  });
}
