import { ProjectState } from '../contracts';
import { isCacheGenerationSuspended } from './cachePurgeGate';
import { useEditorStore } from './editorStore';

const inFlightProxyAssets = new Set<string>();

export async function verifyAndHealProjectProxies(
  project: ProjectState,
  projectFilePath: string | null,
  forceGenerateIfNull = false
): Promise<void> {
  const bridge = typeof window !== 'undefined' ? window.yedpBridge : undefined;
  if (!bridge || isCacheGenerationSuspended()) return;

  const videoAssets = project.assets.filter(
    (a) => a.kind === 'video' && !a.isOffline && !a.filePath.startsWith('mock://')
  );
  if (videoAssets.length === 0) return;

  const proxyPaths = videoAssets
    .map((a) => a.proxyPath)
    .filter((p): p is string => typeof p === 'string' && p.length > 0);

  const proxyExistsMap =
    proxyPaths.length > 0 ? await bridge.project.checkPathsExist(proxyPaths) : {};

  const needsProxyIds: string[] = [];
  for (const asset of videoAssets) {
    if (asset.proxyPath && !proxyExistsMap[asset.proxyPath]) {
      useEditorStore.getState().dispatchSilentMetadata({
        type: 'relinkAsset',
        assetId: asset.id,
        filePath: asset.filePath,
        isOffline: false,
        proxyPath: null,
      });
      needsProxyIds.push(asset.id);
    } else if (!asset.proxyPath) {
      needsProxyIds.push(asset.id);
    }
  }

  if (needsProxyIds.length === 0) return;

  const cacheInfo = await bridge.cache.getInfo(projectFilePath).catch(() => null);
  if (!cacheInfo) return;

  const shouldGenerate =
    forceGenerateIfNull ||
    useEditorStore.getState().proxyEnabled ||
    cacheInfo.autoProxyOnImport;
  if (!shouldGenerate) return;

  for (const assetId of needsProxyIds) {
    if (isCacheGenerationSuspended()) break;
    if (inFlightProxyAssets.has(assetId)) continue;
    const latestAsset = useEditorStore
      .getState()
      .project.assets.find((a) => a.id === assetId);
    if (!latestAsset || latestAsset.isOffline || latestAsset.proxyPath) continue;

    inFlightProxyAssets.add(assetId);
    try {
      const res = await bridge.media.generateProxy({
        jobId: `proxy-${assetId}-${Date.now()}`,
        assetId,
        filePath: latestAsset.filePath,
        cacheRoot: cacheInfo.activeCacheRoot,
      });
      useEditorStore.getState().dispatchSilentMetadata({
        type: 'relinkAsset',
        assetId,
        filePath: latestAsset.filePath,
        isOffline: false,
        proxyPath: res.proxyPath,
      });
    } catch {
      // keep original filePath playable if proxy generation fails
    } finally {
      inFlightProxyAssets.delete(assetId);
    }
  }
}
