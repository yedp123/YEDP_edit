import { describe, expect, it } from 'vitest';
import { ClipMaskLayer, FPS_24, MediaAsset, framesToTicks } from '../../src/contracts';
import { isManagedCacheFilename } from '../../electron/main/cacheManager';
import {
  blendRoiIntoRgbFrame,
  computeMaskRoiBox,
  rasterizeDilatedMaskRoi,
} from '../../electron/workers/inpaintMath';
import { CommandHistory, createEmptyProject, getEffectiveClipMasks } from '../../src/systems/core';

describe('Step 8I: LaMa Inpainting Math, Cache Allowlist & Variant Swap', () => {
  it('computes 8px-aligned ROI bounding box, dilated mask, and feathered blend', () => {
    const mask: ClipMaskLayer = {
      id: 'm1',
      name: 'Watermark',
      enabled: true,
      mode: 'add',
      shape: 'rectangle',
      centerX: 0.5,
      centerY: 0.5,
      width: 0.1,
      height: 0.1,
      feather: 0,
      opacity: 100,
      invert: false,
      points: [],
      closed: true,
    };

    const roi = computeMaskRoiBox(mask, 320, 180, 0.2);
    expect(roi.width % 8).toBe(0);
    expect(roi.height % 8).toBe(0);
    expect(roi.width).toBeGreaterThanOrEqual(64);
    expect(roi.height).toBeGreaterThanOrEqual(64);

    const { binary, alpha } = rasterizeDilatedMaskRoi(mask, roi, 320, 180, 4);
    const centerIdx = Math.floor(roi.height / 2) * roi.width + Math.floor(roi.width / 2);
    expect(binary[centerIdx]).toBe(1);
    expect(alpha[centerIdx]).toBe(1);
    expect(binary[0]).toBe(0);

    const frameRgb = new Uint8Array(320 * 180 * 3);
    const inpaintedRoi = new Uint8Array(roi.width * roi.height * 3).fill(200);
    const prevRoi = blendRoiIntoRgbFrame({
      frameRgb,
      frameW: 320,
      roi,
      inpaintedRoiRgb: inpaintedRoi,
      alpha,
      prevRoiRgb: null,
    });
    expect(prevRoi.length).toBe(roi.width * roi.height * 3);
    const centerFrameIdx = ((roi.y + Math.floor(roi.height / 2)) * 320 + roi.x + Math.floor(roi.width / 2)) * 3;
    expect(frameRgb[centerFrameIdx]).toBe(200);
  });

  it('allowlists transitions and inpaint cache filenames while rejecting .part files', () => {
    expect(isManagedCacheFilename('transitions', 'morph_abcdef0123456789.mp4')).toBe(true);
    expect(isManagedCacheFilename('transitions', 'morph_abcdef0123456789.mp4.part.mp4')).toBe(false);
    expect(isManagedCacheFilename('transitions', 'user_video.mp4')).toBe(false);

    expect(isManagedCacheFilename('inpaint', 'clean_0123456789abcdef.mp4')).toBe(true);
    expect(isManagedCacheFilename('inpaint', 'clean_0123456789abcdef.mp4.part.mp4')).toBe(false);
    expect(isManagedCacheFilename('inpaint', 'original.mp4')).toBe(false);
  });

  it('swaps clip to Cleaned variant, auto-disables erasing mask, and restores cleanly on Ctrl+Z', () => {
    const tpf = framesToTicks(1, FPS_24);
    const origAsset: MediaAsset = {
      id: 'orig-1',
      name: 'shot.mp4',
      filePath: 'C:/media/shot.mp4',
      folderId: null,
      kind: 'video',
      durationTicks: tpf * 100,
      width: 1920,
      height: 1080,
      fps: FPS_24,
      hasVideo: true,
      hasAudio: true,
      audioChannels: 2,
      sampleRateHz: 48000,
      codec: 'h264',
      isVfr: false,
      fileSizeBytes: 5000,
      isOffline: false,
      proxyPath: null,
      waveformPath: null,
      cleanedAudioPath: null,
    };
    const cleanAsset: MediaAsset = {
      ...origAsset,
      id: 'clean-1',
      name: 'shot.mp4 (Cleaned)',
      filePath: 'C:/cache/inpaint/clean_abcdef0123456789.mp4',
    };

    const history = new CommandHistory(createEmptyProject({ projectName: 'InpaintTest' }));
    history.execute({ type: 'importAsset', asset: origAsset });
    history.execute({
      type: 'placeClip',
      clipId: 'c1',
      assetId: 'orig-1',
      trackId: 'track-v1',
      timelineStartTicks: 0,
      durationTicks: tpf * 48,
    });
    history.execute({
      type: 'setClipMasks',
      clipId: 'c1',
      masks: [
        {
          id: 'mask-1',
          name: 'Logo',
          enabled: true,
          mode: 'add',
          shape: 'rectangle',
          centerX: 0.85,
          centerY: 0.15,
          width: 0.12,
          height: 0.08,
          feather: 0,
          opacity: 100,
          invert: false,
          points: [],
          closed: true,
        },
      ],
    });

    const beforeSwap = history.state;
    history.execute({
      type: 'swapClipAssetVariant',
      clipId: 'c1',
      targetAssetId: 'clean-1',
      upscaledAsset: cleanAsset,
      variant: { mode: 'inpaint-clean', assetId: 'clean-1', label: 'Cleaned' },
      sourceInTicks: 0,
      maskToggle: { maskId: 'mask-1', enabled: false },
    });

    const afterSwap = history.state;
    const swappedClip = afterSwap.tracks.find((t) => t.id === 'track-v1')!.clips[0]!;
    expect(swappedClip.assetId).toBe('clean-1');
    expect(swappedClip.originalAssetId).toBe('orig-1');
    expect(swappedClip.upscaledVariants?.some((v) => v.mode === 'inpaint-clean')).toBe(true);
    expect(getEffectiveClipMasks(swappedClip.params)[0]?.enabled).toBe(false);

    history.undo();
    expect(history.state).toEqual(beforeSwap);
  });
});
