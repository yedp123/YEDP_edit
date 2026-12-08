import { MediaAsset } from '../../contracts';
import { useEditorStore, verifyAndHealProjectProxies } from '../../shared';
import { EditorCommand } from '../core';

export { importMediaPaths } from '../../shared';

type DispatchFn = (cmd: EditorCommand) => void;

export async function relinkMissingAsset(opts: {
  readonly asset: MediaAsset;
  readonly projectFilePath: string | null;
  readonly dispatch: DispatchFn;
}): Promise<boolean> {
  const bridge = window.yedpBridge;
  if (!bridge) return false;

  const newPath = await bridge.media.relinkDialog(opts.asset.name);
  if (!newPath) return false;

  const probe = await bridge.media.probeFile(newPath);
  opts.dispatch({
    type: 'relinkAsset',
    assetId: opts.asset.id,
    filePath: probe.filePath,
    isOffline: false,
    name: probe.name,
    durationTicks: probe.durationTicks,
    width: probe.width,
    height: probe.height,
    fps: probe.fps,
    hasVideo: probe.hasVideo,
    hasAudio: probe.hasAudio,
    codec: probe.codec,
    fileSizeBytes: probe.fileSizeBytes,
    proxyPath: null,
    waveformPath: null,
    cleanedAudioPath: null,
    thumbnailPath: null,
  });

  const cacheRoot = await bridge.media.getDefaultCacheRoot(opts.projectFilePath);

  if (probe.kind === 'video' || probe.kind === 'image') {
    void bridge.media
      .extractThumbnails({
        jobId: `thumb-relink-${opts.asset.id}-${Date.now()}`,
        assetId: opts.asset.id,
        filePath: probe.filePath,
        cacheRoot,
        durationTicks: probe.durationTicks,
        kind: probe.kind,
      })
      .then((res) => {
        useEditorStore.getState().dispatchSilentMetadata({
          type: 'relinkAsset',
          assetId: opts.asset.id,
          filePath: probe.filePath,
          isOffline: false,
          thumbnailPath: res.thumbnailPath,
        });
      })
      .catch(() => {});
  }

  if (probe.hasAudio) {
    const jobId = `wf-relink-${opts.asset.id}-${Date.now()}`;
    void bridge.media
      .extractWaveform({ jobId, assetId: opts.asset.id, filePath: probe.filePath, cacheRoot })
      .then((res) => {
        useEditorStore.getState().dispatchSilentMetadata({
          type: 'relinkAsset',
          assetId: opts.asset.id,
          filePath: probe.filePath,
          isOffline: false,
          waveformPath: res.waveformPath,
        });
      })
      .catch(() => {});
  }

  const st = useEditorStore.getState();
  void verifyAndHealProjectProxies(st.project, opts.projectFilePath);
  return true;
}

export const replaceAssetFootage = relinkMissingAsset;
