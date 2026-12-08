import { Ticks, snapTicksToFrame, ticksPerFrame } from '../../contracts';
import { useEditorStore } from '../../shared';
import { findAssetById } from '../core';
import { transportClock } from '../playback-engine';

export const YEDP_SUBCLIP_MIME = 'application/x-yedp-subclip';

let lastProgramPlayheadTicks: Ticks = 0;

export function setLastProgramPlayheadTicks(ticks: Ticks): void {
  lastProgramPlayheadTicks = Math.max(0, ticks);
}

export function getLastProgramPlayheadTicks(): Ticks {
  return lastProgramPlayheadTicks;
}

export function resolveActiveSourceSubclipRange(): {
  readonly assetId: string;
  readonly sourceInTicks: Ticks;
  readonly durationTicks: Ticks;
} | null {
  const store = useEditorStore.getState();
  const assetId = store.previewAssetId;
  if (!assetId) return null;
  const asset = findAssetById(store.project, assetId);
  if (!asset || asset.isOffline) return null;

  const fps = store.project.sequence.fps;
  const tpf = ticksPerFrame(fps);
  const marks = store.sourceMarksByAsset[assetId];
  const rawIn = marks?.inTicks ?? 0;
  const rawOut = marks?.outTicks ?? asset.durationTicks;
  const sourceInTicks = Math.max(0, snapTicksToFrame(rawIn, fps));
  const boundedOut =
    rawOut > sourceInTicks ? snapTicksToFrame(rawOut, fps) : asset.durationTicks;
  const durationTicks = Math.max(tpf, boundedOut - sourceInTicks);
  return { assetId, sourceInTicks, durationTicks };
}

export function placeSourceMonitorSubclip(mode: 'insert' | 'overwrite'): boolean {
  const store = useEditorStore.getState();
  const range = resolveActiveSourceSubclipRange();
  if (!range) return false;

  const startTicks = transportClock.getPlayheadTicks();
  const baseId = `sub-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

  store.dispatch({
    type: 'placeSourceSubclip',
    assetId: range.assetId,
    startTicks,
    sourceInTicks: range.sourceInTicks,
    durationTicks: range.durationTicks,
    mode,
    targetVideoTrackId: store.targetVideoTrackId,
    targetAudioTrackId: store.targetAudioTrackId,
    videoClipId: baseId,
    audioClipId: `${baseId}-a`,
  });

  const endTicks = startTicks + range.durationTicks;
  lastProgramPlayheadTicks = endTicks;
  store.selectClips([baseId]);
  store.setViewerMode('program');
  transportClock.seek(endTicks);
  return true;
}
