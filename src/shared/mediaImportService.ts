import { MediaAsset } from '../contracts';
import { EditorCommand } from '../systems/core';
import { useEditorStore } from './editorStore';

type DispatchFn = (cmd: EditorCommand) => void;

export async function importMediaPaths(opts: {
  readonly filePaths: readonly string[];
  readonly folderId: string | null;
  readonly projectFilePath: string | null;
  readonly dispatch: DispatchFn;
}): Promise<readonly MediaAsset[]> {
  const bridge = window.yedpBridge;
  if (!bridge || opts.filePaths.length === 0) return [];

  const cacheInfo = await bridge.cache.getInfo(opts.projectFilePath);
  const cacheRoot = cacheInfo.activeCacheRoot;
  const imported: MediaAsset[] = [];

  for (const filePath of opts.filePaths) {
    const probe = await bridge.media.probeFile(filePath);
    const assetId = `asset-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

    const asset: MediaAsset = {
      id: assetId,
      name: probe.name,
      filePath: probe.filePath,
      folderId: opts.folderId,
      kind: probe.kind,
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
      isOffline: false,
      proxyPath: null,
      waveformPath: null,
      cleanedAudioPath: null,
      thumbnailPath: null,
      ...(probe.generationMeta ? { generationMeta: probe.generationMeta } : {}),
    };

    opts.dispatch({ type: 'importAsset', asset });
    imported.push(asset);

    if (probe.kind === 'video' || probe.kind === 'image') {
      void bridge.media
        .extractThumbnails({
          jobId: `thumb-${assetId}`,
          assetId,
          filePath: probe.filePath,
          cacheRoot,
          durationTicks: probe.durationTicks,
          kind: probe.kind,
        })
        .then((res) => {
          useEditorStore.getState().dispatchSilentMetadata({
            type: 'relinkAsset',
            assetId,
            filePath: probe.filePath,
            isOffline: false,
            thumbnailPath: res.thumbnailPath,
          });
        })
        .catch(() => {});
    }

    if (probe.hasAudio) {
      const wfJobId = `wf-${assetId}`;
      void bridge.media
        .extractWaveform({ jobId: wfJobId, assetId, filePath: probe.filePath, cacheRoot })
        .then((res) => {
          useEditorStore.getState().dispatchSilentMetadata({
            type: 'relinkAsset',
            assetId,
            filePath: probe.filePath,
            isOffline: false,
            waveformPath: res.waveformPath,
          });
        })
        .catch(() => {});
    }

    if (probe.kind === 'video' && cacheInfo.autoProxyOnImport) {
      void bridge.media
        .generateProxy({ jobId: `proxy-${assetId}`, assetId, filePath: probe.filePath, cacheRoot })
        .then((res) => {
          useEditorStore.getState().dispatchSilentMetadata({
            type: 'relinkAsset',
            assetId,
            filePath: probe.filePath,
            isOffline: false,
            proxyPath: res.proxyPath,
          });
        })
        .catch(() => {});
    }
  }

  return imported;
}
