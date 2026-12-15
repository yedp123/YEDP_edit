import { MediaAsset, MediaProbeResult } from '../../contracts';
import {
  cancelActiveAiJobsForClips,
  recalculateClipAiRecipes,
  useEditorStore,
  verifyAndHealProjectProxies,
} from '../../shared';
import {
  AssetReplacementImpact,
  EditorCommand,
  analyzeAssetReplacementImpact,
} from '../core';

export { importMediaPaths } from '../../shared';

type DispatchFn = (cmd: EditorCommand) => void;

export interface PendingAssetReplacement {
  readonly asset: MediaAsset;
  readonly probe: MediaProbeResult;
  readonly impact: AssetReplacementImpact;
}

export async function prepareAssetReplacement(opts: {
  readonly asset: MediaAsset;
  readonly projectFilePath: string | null;
  readonly dispatch: DispatchFn;
}): Promise<PendingAssetReplacement | null> {
  const bridge = window.yedpBridge;
  if (!bridge) return null;

  const newPath = await bridge.media.relinkDialog(opts.asset.name);
  if (!newPath) return null;

  const probe = await bridge.media.probeFile(newPath);
  const project = useEditorStore.getState().project;
  const impact = analyzeAssetReplacementImpact(project, opts.asset.id, probe);

  if (!impact.hasImpact) {
    await commitAssetReplacement({
      asset: opts.asset,
      probe,
      impact,
      projectFilePath: opts.projectFilePath,
      dispatch: opts.dispatch,
      recalculateAi: false,
    });
    return null;
  }

  return { asset: opts.asset, probe, impact };
}

export async function commitAssetReplacement(opts: {
  readonly asset: MediaAsset;
  readonly probe: MediaProbeResult;
  readonly impact: AssetReplacementImpact;
  readonly projectFilePath: string | null;
  readonly dispatch: DispatchFn;
  readonly recalculateAi: boolean;
}): Promise<boolean> {
  const bridge = window.yedpBridge;
  if (!bridge) return false;
  const { asset, probe, impact, projectFilePath, dispatch, recalculateAi } = opts;

  cancelActiveAiJobsForClips(impact.affectedClipIds);

  dispatch({
    type: 'replaceAsset',
    assetId: asset.id,
    filePath: probe.filePath,
    name: probe.name,
    durationTicks: probe.durationTicks,
    width: probe.width,
    height: probe.height,
    fps: probe.fps,
    hasVideo: probe.hasVideo,
    hasAudio: probe.hasAudio,
    audioChannels: probe.audioChannels,
    sampleRateHz: probe.sampleRateHz,
    codec: probe.codec,
    isVfr: probe.isVfr,
    fileSizeBytes: probe.fileSizeBytes,
  });

  if (recalculateAi && impact.aiRecipes.length > 0) {
    recalculateClipAiRecipes(impact.aiRecipes, asset.id, projectFilePath);
  }

  const cacheRoot = await bridge.media.getDefaultCacheRoot(projectFilePath);

  if (probe.kind === 'video' || probe.kind === 'image') {
    void bridge.media
      .extractThumbnails({
        jobId: `thumb-relink-${asset.id}-${Date.now()}`,
        assetId: asset.id,
        filePath: probe.filePath,
        cacheRoot,
        durationTicks: probe.durationTicks,
        kind: probe.kind,
      })
      .then((res) => {
        useEditorStore.getState().dispatchSilentMetadata({
          type: 'relinkAsset',
          assetId: asset.id,
          filePath: probe.filePath,
          isOffline: false,
          thumbnailPath: res.thumbnailPath,
        });
      })
      .catch(() => {});
  }

  if (probe.hasAudio) {
    const jobId = `wf-relink-${asset.id}-${Date.now()}`;
    void bridge.media
      .extractWaveform({ jobId, assetId: asset.id, filePath: probe.filePath, cacheRoot })
      .then((res) => {
        useEditorStore.getState().dispatchSilentMetadata({
          type: 'relinkAsset',
          assetId: asset.id,
          filePath: probe.filePath,
          isOffline: false,
          waveformPath: res.waveformPath,
        });
      })
      .catch(() => {});
  }

  const st = useEditorStore.getState();
  void verifyAndHealProjectProxies(st.project, projectFilePath);
  return true;
}

export async function relinkMissingAsset(opts: {
  readonly asset: MediaAsset;
  readonly projectFilePath: string | null;
  readonly dispatch: DispatchFn;
}): Promise<boolean> {
  const pending = await prepareAssetReplacement(opts);
  if (!pending) return true;
  return await commitAssetReplacement({
    ...pending,
    projectFilePath: opts.projectFilePath,
    dispatch: opts.dispatch,
    recalculateAi: false,
  });
}

export const replaceAssetFootage = relinkMissingAsset;
