import { EventEmitter } from 'node:events';
import * as path from 'node:path';
import type { ChildProcess } from 'node:child_process';
import { describe, expect, it, vi } from 'vitest';
import {
  FPS_24,
  MediaAsset,
  TICKS_PER_SECOND,
  framesToTicks,
} from '../../src/contracts';
import {
  CommandHistory,
  createEmptyProject,
  deserializeProject,
  findClipLocation,
  serializeProject,
} from '../../src/systems/core';
import { projectNeedsCompositorPipe } from '../../src/systems/export-engine/compositorExportRunner';
import { ProcessWatchdog } from '../../electron/main/processWatchdog';
import {
  computeMatteCacheHash,
  computeRvmTargetDims,
  phaFloat32ToGray8,
  resolveMatteOutputPath,
  rgb24ToChwFloat32,
} from '../../electron/workers/aiMaskMath';

function makeAsset(id: string, filePath: string): MediaAsset {
  return {
    id,
    name: `Asset ${id}`,
    filePath,
    folderId: null,
    kind: 'video',
    durationTicks: 10 * TICKS_PER_SECOND,
    width: 1920,
    height: 1080,
    fps: FPS_24,
    hasVideo: true,
    hasAudio: true,
    audioChannels: 2,
    sampleRateHz: 48000,
    codec: 'h264',
    isVfr: false,
    fileSizeBytes: 2048,
    isOffline: false,
    proxyPath: null,
    waveformPath: null,
    cleanedAudioPath: null,
  };
}

function makeFakeProc(): ChildProcess & { kill: ReturnType<typeof vi.fn> } {
  const ee = new EventEmitter() as ChildProcess & { kill: ReturnType<typeof vi.fn> };
  ee.kill = vi.fn(() => true);
  return ee;
}

describe('Step 6H — AI Subject Auto-Mask Worker, Watchdog & State Preservation', () => {
  it('computes deterministic matte cache hashes and <cacheRoot>/masks/matte_<hash>.mp4 paths', () => {
    const h1 = computeMatteCacheHash('E:\\Media\\subject.mp4', 0, 24 * TICKS_PER_SECOND, 5000, 1700000);
    const h2 = computeMatteCacheHash('e:\\Media\\subject.mp4', 0, 24 * TICKS_PER_SECOND, 5000, 1700000);
    const hDiffRange = computeMatteCacheHash(
      'E:\\Media\\subject.mp4',
      framesToTicks(12, FPS_24),
      24 * TICKS_PER_SECOND,
      5000,
      1700000
    );

    expect(h1).toHaveLength(16);
    expect(h1).toBe(h2);
    expect(h1).not.toBe(hDiffRange);
    expect(resolveMatteOutputPath('E:\\Cache', h1)).toBe(
      path.join('E:\\Cache', 'masks', `matte_${h1}.mp4`)
    );
  });

  it('scales RVM target dimensions to even bounds and converts RGB24 <-> CHW / Gray8 cleanly', () => {
    const dims = computeRvmTargetDims(1920, 1080);
    expect(dims.width).toBe(960);
    expect(dims.height).toBe(540);
    expect(dims.width % 2).toBe(0);
    expect(dims.height % 2).toBe(0);
    expect(dims.downsampleRatio).toBe(0.375);

    const rgb = new Uint8Array([255, 128, 0, 0, 255, 51]);
    const chw = new Float32Array(6);
    rgb24ToChwFloat32(rgb, 2, 1, chw);
    expect(chw[0]).toBeCloseTo(1, 4);
    expect(chw[1]).toBeCloseTo(0, 4);
    expect(chw[2]).toBeCloseTo(128 / 255, 4);
    expect(chw[3]).toBeCloseTo(1, 4);

    const gray = new Uint8Array(2);
    phaFloat32ToGray8(new Float32Array([0, 1]), 2, gray);
    expect(Array.from(gray)).toEqual([0, 255]);
  });

  it('kills all registered decode/encode child processes on ProcessWatchdog cancel', () => {
    const watchdog = new ProcessWatchdog();
    const decodeProc = makeFakeProc();
    const encodeProc = makeFakeProc();

    watchdog.register('aimask-job-1', decodeProc);
    watchdog.register('aimask-job-1', encodeProc);
    expect(watchdog.hasJob('aimask-job-1')).toBe(true);
    expect(watchdog.getActiveJobCount()).toBe(1);

    const killed = watchdog.killJob('aimask-job-1');
    expect(killed).toBe(true);
    expect(watchdog.isCancelled('aimask-job-1')).toBe(true);
    expect(watchdog.hasJob('aimask-job-1')).toBe(false);
    expect(decodeProc.kill).toHaveBeenCalledWith('SIGKILL');
    expect(encodeProc.kill).toHaveBeenCalledWith('SIGKILL');

    watchdog.clearCancelled('aimask-job-1');
    expect(watchdog.isCancelled('aimask-job-1')).toBe(false);
  });

  it('preserves aiMattePath, feather, invert, and non-destructive toggle across Undo/Redo and serialization', () => {
    const base = createEmptyProject({ projectName: 'AI Mask Test' });
    const asset = makeAsset('asset-1', 'E:\\Media\\actor.mp4');
    const history = new CommandHistory(base);

    history.execute({ type: 'importAsset', asset });
    history.execute({
      type: 'placeClip',
      clipId: 'clip-1',
      assetId: asset.id,
      trackId: 'track-v1',
      timelineStartTicks: 0,
      durationTicks: framesToTicks(48, FPS_24),
      sourceInTicks: framesToTicks(10, FPS_24),
    });

    expect(projectNeedsCompositorPipe(history.state)).toBe(false);

    const mattePath = 'E:\\Cache\\masks\\matte_abcd1234.mp4';
    history.execute({
      type: 'updateClipParams',
      clipId: 'clip-1',
      params: {
        mask: {
          aiMattePath: mattePath,
          aiMatteEnabled: true,
          aiMatteSourceInTicks: framesToTicks(10, FPS_24),
          feather: 14,
          invert: true,
        },
      },
    });

    expect(projectNeedsCompositorPipe(history.state)).toBe(true);

    // Non-destructive bypass preserves aiMattePath
    history.execute({
      type: 'updateClipParams',
      clipId: 'clip-1',
      params: { mask: { aiMatteEnabled: false } },
    });
    expect(projectNeedsCompositorPipe(history.state)).toBe(false);
    let loc = findClipLocation(history.state, 'clip-1');
    expect(loc?.clip.params.mask.aiMattePath).toBe(mattePath);
    expect(loc?.clip.params.mask.aiMatteEnabled).toBe(false);

    // Undo restores aiMatteEnabled: true
    history.undo();
    expect(projectNeedsCompositorPipe(history.state)).toBe(true);
    loc = findClipLocation(history.state, 'clip-1');
    expect(loc?.clip.params.mask.aiMatteEnabled).toBe(true);
    expect(loc?.clip.params.mask.feather).toBe(14);
    expect(loc?.clip.params.mask.invert).toBe(true);

    // Round-trip .yedp.json serialization
    const reloaded = deserializeProject(serializeProject(history.state));
    const reloadedClip = findClipLocation(reloaded, 'clip-1')?.clip;
    expect(reloadedClip?.params.mask.aiMattePath).toBe(mattePath);
    expect(reloadedClip?.params.mask.aiMatteEnabled).toBe(true);
    expect(reloadedClip?.params.mask.aiMatteSourceInTicks).toBe(framesToTicks(10, FPS_24));
    expect(reloadedClip?.params.mask.feather).toBe(14);
    expect(reloadedClip?.params.mask.invert).toBe(true);

    // Undo matte generation completely
    history.undo();
    loc = findClipLocation(history.state, 'clip-1');
    expect(loc?.clip.params.mask.aiMattePath).toBeNull();
    expect(loc?.clip.params.mask.aiMatteEnabled).toBe(false);

    // Redo restores matte
    history.redo();
    loc = findClipLocation(history.state, 'clip-1');
    expect(loc?.clip.params.mask.aiMattePath).toBe(mattePath);
    expect(loc?.clip.params.mask.aiMatteEnabled).toBe(true);
  });
});
