import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { describe, expect, it, vi } from 'vitest';

const tempUserData = fs.mkdtempSync(path.join(os.tmpdir(), 'yedp-phase4-test-'));

vi.mock('electron', () => ({
  app: {
    getPath: () => tempUserData,
  },
}));

import {
  assertSafeProjectFilePath,
  assertSafeWritableTextFilePath,
} from '../../electron/main/ipcSecurityHelpers';
import { enforceCacheLimit, purgeCache } from '../../electron/main/cacheManager';
import { TICKS_PER_SECOND } from '../../src/contracts';
import { createEmptyProject, reduceEditorCommand } from '../../src/systems/core';
import { LAYER_FRAGMENT_SHADER } from '../../src/systems/viewer-compositor/compositorShaders';
import { computeCrossAspectPreviewScale } from '../../src/systems/viewer-compositor/glLayerUniforms';

describe('Phase 4: Cache Safety & Batch/Cross-Aspect Export Parity', () => {
  it('allows .srt in assertSafeWritableTextFilePath while keeping assertSafeProjectFilePath JSON-only', () => {
    expect(() => assertSafeWritableTextFilePath('C:\\Exports\\Movie_Captions.srt')).not.toThrow();
    expect(() => assertSafeWritableTextFilePath('C:\\Exports\\Proj.yedp.json')).not.toThrow();
    expect(() => assertSafeWritableTextFilePath('C:\\Exports\\bad.exe')).toThrow();
    expect(() => assertSafeWritableTextFilePath('\\\\server\\share\\Captions.srt')).toThrow();

    expect(() => assertSafeProjectFilePath('C:\\Exports\\Movie_Captions.srt')).toThrow();
    expect(() => assertSafeProjectFilePath('C:\\Exports\\Proj.yedp.json')).not.toThrow();
  });

  it('reduceClearProjectCachePaths reverts cached RIFE/Inpaint variant clips to originalAssetId and trim', () => {
    let state = createEmptyProject();
    const origAsset = {
      id: 'asset_orig',
      folderId: 'root',
      kind: 'video' as const,
      name: 'Clip.mp4',
      filePath: 'C:\\Media\\Clip.mp4',
      durationTicks: 10 * TICKS_PER_SECOND,
      width: 1920,
      height: 1080,
      fps: { num: 24, den: 1 },
      hasVideo: true,
      hasAudio: true,
      audioChannels: 2,
      sampleRateHz: 48000,
      codec: 'h264',
      isVfr: false,
      fileSizeBytes: 1000,
      isOffline: false,
      proxyPath: 'C:\\cache\\proxies\\abc12345.mp4',
      waveformPath: null,
      cleanedAudioPath: null,
      thumbnailPath: null,
    };
    const inpaintAsset = {
      ...origAsset,
      id: 'asset_inpaint',
      filePath: 'C:\\Proj\\.yedp-cache\\inpaint\\clean_a1b2c3d4.mp4',
      durationTicks: 4 * TICKS_PER_SECOND,
    };
    state = { ...state, assets: [origAsset, inpaintAsset] };
    const videoTrackId = state.tracks.find((t) => t.kind === 'video')!.id;
    state = reduceEditorCommand(state, {
      type: 'placeClip',
      clipId: 'clip_1',
      trackId: videoTrackId,
      assetId: 'asset_inpaint',
      timelineStartTicks: 0,
      sourceInTicks: TICKS_PER_SECOND,
      durationTicks: 2 * TICKS_PER_SECOND,
    });
    const placed = state.tracks.find((t) => t.id === videoTrackId)!.clips[0]!;
    state = {
      ...state,
      tracks: state.tracks.map((t) =>
        t.id === videoTrackId
          ? {
              ...t,
              clips: [
                {
                  ...placed,
                  originalAssetId: 'asset_orig',
                  originalSourceInTicks: 5 * TICKS_PER_SECOND,
                  originalDurationTicks: 3 * TICKS_PER_SECOND,
                  upscaledVariants: [{ mode: 'inpaint-clean', assetId: 'asset_inpaint', label: 'AI Clean' }],
                  params: {
                    ...placed.params,
                    mask: { ...placed.params.mask, aiMattePath: 'C:\\cache\\masks\\matte_12345678.mp4', aiMatteEnabled: true },
                  },
                },
              ],
            }
          : t
      ),
    };

    const cleared = reduceEditorCommand(state, { type: 'clearProjectCachePaths' });
    const reverted = cleared.tracks.find((t) => t.id === videoTrackId)!.clips[0]!;
    expect(reverted.assetId).toBe('asset_orig');
    expect(reverted.sourceInTicks).toBe(5 * TICKS_PER_SECOND);
    expect(reverted.durationTicks).toBe(3 * TICKS_PER_SECOND);
    expect(reverted.params.mask.aiMattePath).toBeNull();
    expect(reverted.params.mask.aiMatteEnabled).toBe(false);
    expect(cleared.assets[0]!.proxyPath).toBeNull();
  });

  it('enforceCacheLimit preserves interpolated/inpaint/stems while evicting old proxies, and purgeCache clears all', async () => {
    const cacheRoot = path.join(tempUserData, 'yedp-cache');
    const proxyDir = path.join(cacheRoot, 'proxies');
    const inpaintDir = path.join(cacheRoot, 'inpaint');
    const rifeDir = path.join(cacheRoot, 'interpolated');
    const stemsDir = path.join(cacheRoot, 'stems');
    for (const d of [proxyDir, inpaintDir, rifeDir, stemsDir]) {
      await fs.promises.mkdir(d, { recursive: true });
    }

    const proxyFile = path.join(proxyDir, 'proxy_abcdef12.mp4');
    const inpaintFile = path.join(inpaintDir, 'clean_abcdef12.mp4');
    const rifeFile = path.join(rifeDir, 'rife_clip1.mp4');
    const stemFile = path.join(stemsDir, 'clip_abcdef12_Voice.wav');

    await fs.promises.writeFile(proxyFile, Buffer.alloc(1024));
    await fs.promises.writeFile(inpaintFile, Buffer.alloc(1024));
    await fs.promises.writeFile(rifeFile, Buffer.alloc(1024));
    await fs.promises.writeFile(stemFile, Buffer.alloc(1024));

    // Set cache limit to 500 bytes via cache-settings.json so LRU triggers
    await fs.promises.writeFile(
      path.join(tempUserData, 'cache-settings.json'),
      JSON.stringify({ customCacheDir: null, maxSizeBytes: 500, autoProxyOnImport: true })
    );

    await enforceCacheLimit(cacheRoot);
    expect(fs.existsSync(proxyFile)).toBe(false);
    expect(fs.existsSync(inpaintFile)).toBe(true);
    expect(fs.existsSync(rifeFile)).toBe(true);
    expect(fs.existsSync(stemFile)).toBe(true);

    const purged = await purgeCache(null);
    expect(purged.freedBytes).toBe(3072);
    expect(fs.existsSync(inpaintFile)).toBe(false);
    expect(fs.existsSync(rifeFile)).toBe(false);
    expect(fs.existsSync(stemFile)).toBe(false);
  });

  it('computeCrossAspectPreviewScale fits uniformly and adjustment layers sample screen-space v_uv', () => {
    expect(computeCrossAspectPreviewScale(1080, 1920, 1920, 1080)).toBeCloseTo(0.5625, 5);
    expect(computeCrossAspectPreviewScale(1920, 1080, 1080, 1920)).toBeCloseTo(0.5625, 5);
    expect(computeCrossAspectPreviewScale(3840, 2160, 1920, 1080)).toBeCloseTo(2.0, 5);
    expect(LAYER_FRAGMENT_SHADER).toContain('u_isAdjustment == 1 ? v_uv');
  });
});
