import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  FPS_24,
  MediaAsset,
  TICKS_PER_SECOND,
  framesToTicks,
} from '../../src/contracts';
import { CommandHistory, createEmptyProject } from '../../src/systems/core';
import {
  resolveUpscaleModelConfig,
  resolveUpscaleOutputPath,
} from '../../electron/workers/upscaleWorker';

function makeAsset(id: string, filePath: string, width: number, height: number): MediaAsset {
  return {
    id,
    name: `Asset ${id}`,
    filePath,
    folderId: null,
    kind: 'video',
    durationTicks: 10 * TICKS_PER_SECOND,
    width,
    height,
    fps: FPS_24,
    hasVideo: true,
    hasAudio: true,
    audioChannels: 2,
    sampleRateHz: 48000,
    codec: 'h264',
    isVfr: false,
    fileSizeBytes: 1024,
    isOffline: false,
    proxyPath: null,
    waveformPath: null,
    cleanedAudioPath: null,
  };
}

describe('AI Clip Upscaler Worker & Core Variant Swap', () => {
  it('resolves model configs for 2x-fast, 2x-hq, and 4x-hq', () => {
    expect(resolveUpscaleModelConfig('2x-fast')).toEqual({
      modelName: 'realesr-animevideov3',
      modelScale: '2',
      outputScale: 2,
      suffix: '2x',
    });
    expect(resolveUpscaleModelConfig('2x-hq')).toEqual({
      modelName: 'realesrgan-x4plus',
      modelScale: '4',
      outputScale: 2,
      suffix: '2x_hq',
    });
    expect(resolveUpscaleModelConfig('4x-hq')).toEqual({
      modelName: 'realesr-animevideov3',
      modelScale: '4',
      outputScale: 4,
      suffix: '4x',
    });
  });

  it('saves upscaled clips into <projectDir>/AI_Media/Upscaled or yedp-ai-staging fallback', () => {
    const projectOut = resolveUpscaleOutputPath(
      'Shot 01.mp4',
      '2x-fast',
      'E:\\Projects\\Demo\\demo.yedp.json',
      'E:\\Cache'
    );
    expect(projectOut).toBe(path.join('E:\\Projects\\Demo', 'AI_Media', 'Upscaled', 'Shot_01_2x.mp4'));

    const cacheOut = resolveUpscaleOutputPath('Shot 01.mp4', '4x-hq', null, 'E:\\Cache');
    expect(cacheOut).toContain(path.join('yedp-ai-staging', 'Upscaled'));
    expect(cacheOut.endsWith('Shot_01_4x.mp4')).toBe(true);
  });

  it('swaps clip asset variant non-destructively with single-Undo and preserves trims & params', () => {
    const base = createEmptyProject({ projectName: 'Upscale Test' });
    const origAsset = makeAsset('asset-orig', 'E:\\Media\\shot01.mp4', 1920, 1080);
    const upAsset = makeAsset('asset-orig__up_2x-fast', 'E:\\Media\\Exports_AI\\shot01_2x.mp4', 3840, 2160);

    const history = new CommandHistory(base);
    history.execute({ type: 'importAsset', asset: origAsset });
    history.execute({
      type: 'placeClip',
      clipId: 'clip-1',
      assetId: origAsset.id,
      trackId: 'track-v1',
      timelineStartTicks: framesToTicks(24, FPS_24),
      durationTicks: framesToTicks(72, FPS_24),
      sourceInTicks: framesToTicks(12, FPS_24),
      params: {
        opacity: 85,
        transform: { positionX: 40, positionY: -20, scaleX: 115, scaleY: 115, uniformScale: true, rotationDeg: 5 },
        grade: { exposure: 0.45, contrast: 18, strength: 80 },
      },
    });

    history.execute({
      type: 'swapClipAssetVariant',
      clipId: 'clip-1',
      targetAssetId: upAsset.id,
      upscaledAsset: upAsset,
      variant: { mode: '2x-fast', assetId: upAsset.id, label: '2x Fast' },
    });

    const swappedClip = history.state.tracks.find((t) => t.id === 'track-v1')?.clips[0];
    expect(swappedClip?.assetId).toBe(upAsset.id);
    expect(swappedClip?.originalAssetId).toBe(origAsset.id);
    expect(swappedClip?.upscaledVariants).toHaveLength(1);
    expect(swappedClip?.sourceInTicks).toBe(framesToTicks(12, FPS_24));
    expect(swappedClip?.durationTicks).toBe(framesToTicks(72, FPS_24));
    expect(swappedClip?.params.opacity).toBe(85);
    expect(swappedClip?.params.transform.positionX).toBe(40);
    expect(swappedClip?.params.grade.exposure).toBe(0.45);

    // Toggle back to Original
    history.execute({
      type: 'swapClipAssetVariant',
      clipId: 'clip-1',
      targetAssetId: origAsset.id,
    });
    expect(history.state.tracks.find((t) => t.id === 'track-v1')?.clips[0]?.assetId).toBe(
      origAsset.id
    );
    expect(history.state.tracks.find((t) => t.id === 'track-v1')?.clips[0]?.upscaledVariants).toHaveLength(1);

    // Undo restores upscaled variant in a single step
    history.undo();
    expect(history.state.tracks.find((t) => t.id === 'track-v1')?.clips[0]?.assetId).toBe(
      upAsset.id
    );

    // Second Undo restores pre-upscale state cleanly
    history.undo();
    expect(history.state.tracks.find((t) => t.id === 'track-v1')?.clips[0]?.assetId).toBe(
      origAsset.id
    );
    expect(history.state.assets.some((a) => a.id === upAsset.id)).toBe(false);
  });
});
