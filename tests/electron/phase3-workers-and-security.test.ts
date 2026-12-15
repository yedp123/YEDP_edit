import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({
  net: {},
  protocol: {
    handle: vi.fn(),
  },
}));

import { assertSafeWorkerPaths, isRemoteOrUncPath } from '../../electron/main/ipcSecurityHelpers';
import { isAllowedMediaProtocolPath } from '../../electron/main/mediaProtocol';
import { processWatchdog } from '../../electron/main/processWatchdog';
import { resolveRifeOutputPath } from '../../electron/workers/rifeWorker';
import { resolveUpscaleOutputPath } from '../../electron/workers/upscaleWorker';

describe('Phase 3: Worker & Security Hardening', () => {
  it('mediaProtocol allows cache JSON manifests and blocks arbitrary JSON & UNC/device paths', () => {
    expect(isAllowedMediaProtocolPath('C:/cache/thumbs_a1b2c3d4e5f6.json')).toBe(true);
    expect(isAllowedMediaProtocolPath('C:/cache/poster_deadbeef0123.json')).toBe(true);
    expect(isAllowedMediaProtocolPath('C:/cache/a1b2c3d4e5f6.peaks.json')).toBe(true);
    expect(isAllowedMediaProtocolPath('C:/cache/peaks_a1b2c3d4e5f6.peaks.json')).toBe(true);
    expect(isAllowedMediaProtocolPath('C:/Videos/clip.mp4')).toBe(true);

    expect(isAllowedMediaProtocolPath('C:/Projects/movie.yedp.json')).toBe(false);
    expect(isAllowedMediaProtocolPath('C:/Users/me/package.json')).toBe(false);
    expect(isAllowedMediaProtocolPath('C:/Windows/System32/cmd.exe')).toBe(false);

    expect(isAllowedMediaProtocolPath('//server/share/clip.mp4')).toBe(false);
    expect(isAllowedMediaProtocolPath('\\\\server\\share\\clip.mp4')).toBe(false);
    expect(isAllowedMediaProtocolPath('/\\server\\share\\clip.mp4')).toBe(false);
    expect(isAllowedMediaProtocolPath('\\/server/share/clip.mp4')).toBe(false);
    expect(isAllowedMediaProtocolPath('\\\\?\\C:\\Videos\\clip.mp4')).toBe(false);
    expect(isAllowedMediaProtocolPath('C:/Videos/clip.mp4\0.jpg')).toBe(false);
  });

  it('ipcSecurityHelpers rejects remote, UNC, mixed-slash, null-byte, and empty paths', () => {
    expect(isRemoteOrUncPath('C:\\Videos\\clip.mp4')).toBe(false);
    expect(isRemoteOrUncPath('/Users/test/clip.mp4')).toBe(false);

    expect(isRemoteOrUncPath('')).toBe(true);
    expect(isRemoteOrUncPath('\\\\server\\share\\clip.mp4')).toBe(true);
    expect(isRemoteOrUncPath('//server/share/clip.mp4')).toBe(true);
    expect(isRemoteOrUncPath('/\\server/share/clip.mp4')).toBe(true);
    expect(isRemoteOrUncPath('https://example.com/clip.mp4')).toBe(true);
    expect(isRemoteOrUncPath('C:\\Videos\\clip\0.mp4')).toBe(true);

    expect(() => assertSafeWorkerPaths('C:\\Videos\\clip.mp4', null, undefined)).not.toThrow();
    expect(() => assertSafeWorkerPaths('C:\\Videos\\clip.mp4', '/\\evil/share/out.mp4')).toThrow();
  });

  it('processWatchdog clears cancellation state cleanly for reused jobIds', () => {
    const jobId = 'phase3-test-job-1';
    processWatchdog.killJob(jobId);
    expect(processWatchdog.isCancelled(jobId)).toBe(true);
    processWatchdog.clearCancelled(jobId);
    expect(processWatchdog.isCancelled(jobId)).toBe(false);
  });

  it('resolveRifeOutputPath and resolveUpscaleOutputPath produce deterministic local paths', () => {
    const rifeOut = resolveRifeOutputPath({
      jobId: 'rife-1',
      clipId: 'clip_1',
      clipName: 'clip.mp4',
      inputPath: 'C:\\Videos\\clip.mp4',
      sourceInTicks: 0,
      sourceOutTicks: 705600000,
      fps: { num: 24, den: 1 },
      mode: 'rife-2x',
      cacheRoot: 'C:\\cache',
    });
    expect(rifeOut).toContain('Interpolated');
    expect(rifeOut.endsWith('.mp4')).toBe(true);

    const upOut = resolveUpscaleOutputPath('My Clip.mp4', '2x-fast', 'C:\\Proj\\edit.yedp.json', 'C:\\cache');
    expect(upOut).toContain('AI_Media');
    expect(upOut).toContain('Upscaled');
    expect(upOut.endsWith('My_Clip_2x.mp4')).toBe(true);
  });
});
