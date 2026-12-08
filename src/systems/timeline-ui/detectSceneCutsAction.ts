import {
  TimelineClip,
  computeClipSourceSpanTicks,
  secondsToTicks,
  ticksToSeconds,
} from '../../contracts';
import { useEditorStore } from '../../shared';
import { findAssetById, invertClipSourceSpanToLocalTicks } from '../core';

export async function detectAndSplitSceneCuts(clip: TimelineClip): Promise<number> {
  const bridge = window.yedpBridge;
  if (!bridge || clip.title || clip.isAdjustment || clip.params.freezeFrame) return 0;

  const store = useEditorStore.getState();
  const asset = findAssetById(store.project, clip.assetId);
  if (!asset || asset.isOffline || !asset.hasVideo) return 0;

  const totalSpanTicks = computeClipSourceSpanTicks(clip, clip.durationTicks);
  const startSec = ticksToSeconds(clip.sourceInTicks);
  const durationSec = ticksToSeconds(totalSpanTicks);
  if (durationSec <= 0.15) return 0;

  const res = await bridge.media.detectSceneCuts({
    jobId: `scdet-${clip.id}-${Date.now()}`,
    filePath: asset.filePath,
    startSec,
    durationSec,
    threshold: 12,
  });

  if (res.cutTimesSec.length === 0) return 0;

  const isRev = Boolean(clip.params.reversed);
  const cutTicksList = res.cutTimesSec.map((relSrcSec) => {
    const srcOffsetTicks = secondsToTicks(relSrcSec);
    const consumedTicks = isRev
      ? Math.max(0, totalSpanTicks - srcOffsetTicks)
      : srcOffsetTicks;
    return clip.timelineStartTicks + invertClipSourceSpanToLocalTicks(clip, consumedTicks);
  });

  store.dispatch({
    type: 'splitClipAtPoints',
    clipId: clip.id,
    cutTicksList,
    splitLinked: true,
    idPrefix: `${clip.id}-sc-${Date.now().toString(36)}`,
  });
  return cutTicksList.length;
}
