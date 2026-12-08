import { afterEach, describe, expect, it, vi } from 'vitest';
import { FPS_24, MediaAsset, framesToTicks } from '../../src/contracts';
import { useEditorStore, verifyAndHealProjectProxies } from '../../src/shared';
import { createEmptyProject } from '../../src/systems/core';

describe('Proxy Auto-Heal on Project Open & Proxy Toggle', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('clears stale missing proxyPath and regenerates proxy silently when enabled', async () => {
    const tpf = framesToTicks(1, FPS_24);
    const asset: MediaAsset = {
      id: 'v1',
      name: 'clip.mp4',
      filePath: 'C:/media/clip.mp4',
      folderId: null,
      kind: 'video',
      durationTicks: tpf * 100,
      width: 1920,
      height: 1080,
      fps: FPS_24,
      hasVideo: true,
      hasAudio: false,
      audioChannels: 0,
      sampleRateHz: 0,
      codec: 'h264',
      isVfr: false,
      fileSizeBytes: 1024,
      isOffline: false,
      proxyPath: 'C:/cache/proxies/proxy_deleted.mp4',
      waveformPath: null,
      cleanedAudioPath: null,
    };

    const proj = { ...createEmptyProject({ projectName: 'ProxyHeal' }), assets: [asset] };
    useEditorStore.getState().loadProjectState(proj, 'C:/proj/test.yedp.json');

    const generateProxy = vi.fn().mockResolvedValue({
      assetId: 'v1',
      proxyPath: 'C:/cache/proxies/proxy_regenerated.mp4',
    });

    vi.stubGlobal('window', {
      yedpBridge: {
        project: {
          checkPathsExist: vi.fn().mockResolvedValue({
            'C:/cache/proxies/proxy_deleted.mp4': false,
          }),
        },
        cache: {
          getInfo: vi.fn().mockResolvedValue({
            activeCacheRoot: 'C:/cache',
            autoProxyOnImport: true,
          }),
        },
        media: { generateProxy },
      },
    });

    await verifyAndHealProjectProxies(
      useEditorStore.getState().project,
      'C:/proj/test.yedp.json',
      true
    );

    expect(generateProxy).toHaveBeenCalledTimes(1);
    const updated = useEditorStore.getState().project.assets[0]!;
    expect(updated.proxyPath).toBe('C:/cache/proxies/proxy_regenerated.mp4');
    expect(useEditorStore.getState().isDirty).toBe(false);
  });
});
