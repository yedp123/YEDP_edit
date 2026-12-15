import {
  ClipAssetVariant,
  JobProgressEvent,
  MediaAsset,
  RifeMode,
  RifeStatus,
  TimelineClip,
  computeClipSourceSpanTicks,
} from '../contracts';
import { useEditorStore } from './editorStore';

let activeJobId: string | null = null;

export async function getRifeStatus(): Promise<RifeStatus | null> {
  const bridge = window.yedpBridge;
  if (!bridge?.rife) return null;
  return await bridge.rife.getStatus();
}

export async function installRifeEngine(
  onProgress?: (stage: string, percent: number) => void
): Promise<RifeStatus> {
  const bridge = window.yedpBridge;
  if (!bridge?.rife) throw new Error('Desktop bridge unavailable.');
  const jobId = `rife-install-${Date.now()}`;
  activeJobId = jobId;
  const unsub = bridge.media.onJobProgress((ev: JobProgressEvent) => {
    if (ev.jobId === jobId && onProgress) {
      onProgress(ev.stage, ev.percent);
    }
  });
  try {
    return await bridge.rife.install(jobId);
  } finally {
    unsub();
    if (activeJobId === jobId) activeJobId = null;
  }
}

export async function cancelActiveRifeJob(): Promise<void> {
  const bridge = window.yedpBridge;
  if (!bridge?.media || !activeJobId) return;
  await bridge.media.cancelJob(activeJobId);
  activeJobId = null;
}

export async function runRifeInterpolationForClip(
  clipId: string,
  mode: RifeMode,
  onProgress?: (stage: string, percent: number) => void
): Promise<void> {
  const bridge = window.yedpBridge;
  if (!bridge?.rife) throw new Error('Desktop bridge unavailable.');

  const store = useEditorStore.getState();
  const state = store.project;
  let targetClip: TimelineClip | null = null;
  for (const track of state.tracks) {
    const found = track.clips.find((c) => c.id === clipId);
    if (found) {
      targetClip = found;
      break;
    }
  }
  if (!targetClip) throw new Error('Selected clip not found.');

  const sourceAssetId = targetClip.originalAssetId ?? targetClip.assetId;
  const asset = state.assets.find((a) => a.id === sourceAssetId);
  if (!asset || asset.kind !== 'video') {
    throw new Error('RIFE optical-flow interpolation requires a video clip.');
  }

  const cacheRoot = await bridge.media.getDefaultCacheRoot(store.projectFilePath);
  const jobId = `rife-${clipId}-${Date.now()}`;
  activeJobId = jobId;
  const unsub = bridge.media.onJobProgress((ev: JobProgressEvent) => {
    if (ev.jobId === jobId && onProgress) {
      onProgress(ev.stage, ev.percent);
    }
  });

  try {
    const consumed = computeClipSourceSpanTicks(targetClip, targetClip.durationTicks);
    const sourceOutTicks = Math.min(asset.durationTicks, targetClip.sourceInTicks + Math.max(1, consumed));
    const res = await bridge.rife.interpolate({
      jobId,
      clipId,
      clipName: asset.name,
      inputPath: asset.filePath,
      sourceInTicks: targetClip.sourceInTicks,
      sourceOutTicks,
      fps: state.sequence.fps,
      mode,
      cacheRoot,
      projectFilePath: store.projectFilePath,
    });

    const newAssetId = `${asset.id}__${mode}_${Date.now()}`;
    const labelMap: Record<RifeMode, string> = {
      'rife-2x': 'RIFE 2x',
      'rife-4x': 'RIFE 4x',
      'rife-tail-1s': 'Tail +1s',
      'rife-tail-2s': 'Tail +2s',
    };
    const newAsset: MediaAsset = {
      ...asset,
      id: newAssetId,
      name: `${asset.name} (${labelMap[mode]})`,
      filePath: res.outputPath,
      durationTicks: res.probe.durationTicks,
      width: res.probe.width,
      height: res.probe.height,
      fps: res.probe.fps,
      hasVideo: res.probe.hasVideo,
      hasAudio: res.probe.hasAudio,
      audioChannels: res.probe.audioChannels,
      sampleRateHz: res.probe.sampleRateHz,
      codec: res.probe.codec,
      isVfr: res.probe.isVfr,
      fileSizeBytes: res.probe.fileSizeBytes,
      isOffline: false,
      proxyPath: null,
      isInternalVariant: true,
    };

    const variant: ClipAssetVariant = {
      mode,
      assetId: newAssetId,
      label: labelMap[mode],
    };

    store.dispatch({
      type: 'swapClipAssetVariant',
      clipId,
      targetAssetId: newAssetId,
      upscaledAsset: newAsset,
      variant,
      sourceInTicks: res.newSourceInTicks,
      ...(res.addedTimelineTicks > 0
        ? { durationTicks: targetClip.durationTicks + res.addedTimelineTicks }
        : {}),
    });
  } finally {
    unsub();
    if (activeJobId === jobId) activeJobId = null;
  }
}
