import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({
  app: {
    isPackaged: false,
    getPath: () => 'C:\\temp',
  },
}));

import { FPS_24, MediaAsset, TICKS_PER_SECOND, framesToTicks } from '../../src/contracts';
import { createEmptyProject, reduceEditorCommand } from '../../src/systems/core';
import { buildExportFilterPlan } from '../../electron/workers/exportFilterBuilder';
import { selectEncoderArgs } from '../../electron/workers/exportWorker';

function makeRealAsset(
  id: string,
  filePath: string,
  kind: 'video' | 'audio',
  proxyPath: string | null = null
): MediaAsset {
  return {
    id,
    name: filePath.split('\\').pop() ?? id,
    filePath,
    folderId: null,
    kind,
    durationTicks: 10 * TICKS_PER_SECOND,
    width: kind === 'video' ? 3840 : 0,
    height: kind === 'video' ? 2160 : 0,
    fps: kind === 'video' ? FPS_24 : null,
    hasVideo: kind === 'video',
    hasAudio: true,
    audioChannels: 2,
    sampleRateHz: 48000,
    codec: kind === 'video' ? 'H264' : 'PCM',
    isVfr: false,
    fileSizeBytes: 5_000_000,
    isOffline: false,
    proxyPath,
    waveformPath: null,
    cleanedAudioPath: null,
  };
}

describe('buildExportFilterPlan & selectEncoderArgs', () => {
  it('uses original full-res source paths (never proxies) and compiles cuts, transitions, and audio mix', () => {
    let project = createEmptyProject({ projectName: 'Export Test' });
    project = reduceEditorCommand(project, {
      type: 'importAsset',
      asset: makeRealAsset(
        'v-main',
        'D:\\Raw\\ShotA_4K.mp4',
        'video',
        'D:\\Cache\\proxies\\ShotA_720p.mp4'
      ),
    });
    project = reduceEditorCommand(project, {
      type: 'importAsset',
      asset: makeRealAsset('a-bed', 'D:\\Raw\\Music.wav', 'audio'),
    });

    project = reduceEditorCommand(project, {
      type: 'placeClip',
      clipId: 'c1',
      assetId: 'v-main',
      trackId: 'track-v1',
      timelineStartTicks: 0,
      sourceInTicks: framesToTicks(24, FPS_24),
      durationTicks: framesToTicks(72, FPS_24),
    });
    project = reduceEditorCommand(project, {
      type: 'placeClip',
      clipId: 'c2',
      assetId: 'v-main',
      trackId: 'track-v1',
      timelineStartTicks: framesToTicks(72, FPS_24),
      sourceInTicks: framesToTicks(120, FPS_24),
      durationTicks: framesToTicks(48, FPS_24),
    });
    project = reduceEditorCommand(project, {
      type: 'addTransition',
      transitionId: 'tr-1',
      trackId: 'track-v1',
      fromClipId: 'c1',
      toClipId: 'c2',
      kind: 'cross-dissolve',
      durationTicks: framesToTicks(12, FPS_24),
    });
    project = reduceEditorCommand(project, {
      type: 'placeClip',
      clipId: 'ca1',
      assetId: 'a-bed',
      trackId: 'track-a1',
      timelineStartTicks: framesToTicks(24, FPS_24),
      durationTicks: framesToTicks(96, FPS_24),
      params: { audio: { volumeDb: -6 } },
    });

    const plan = buildExportFilterPlan({
      jobId: 'exp-1',
      project,
      outputPath: 'D:\\Out\\Final.mp4',
      width: 1920,
      height: 1080,
      fps: FPS_24,
      codec: 'h264',
      crf: 18,
      audioBitrateKbps: 320,
    });

    expect(plan.inputPaths).toEqual(['D:\\Raw\\ShotA_4K.mp4', 'D:\\Raw\\Music.wav']);
    expect(plan.inputPaths.some((p) => p.includes('proxies'))).toBe(false);
    expect(plan.totalFrames).toBe(120);
    expect(plan.hasVideoOut).toBe(true);
    expect(plan.hasAudioOut).toBe(true);
    expect(plan.filterScript).toContain('fade=t=out');
    expect(plan.filterScript).toContain('fade=t=in');
    expect(plan.filterScript).toContain('volume=-6.00dB');
    expect(plan.filterScript).toContain('adelay=1000|1000');
    expect(plan.filterScript).toContain('normalize=0');
  });

  it('selects NVENC hardware encoder when available and falls back cleanly to libx264 with yuv420p', () => {
    const nvenc = selectEncoderArgs('h264', 18, 320, true, true);
    expect(nvenc.encoderName).toBe('h264_nvenc');
    expect(nvenc.args).toContain('h264_nvenc');
    expect(nvenc.args).toContain('yuv420p');
    expect(nvenc.args).toContain('320k');

    const cpu = selectEncoderArgs('h264', 22, 192, false, true);
    expect(cpu.encoderName).toBe('libx264');
    expect(cpu.args).toContain('libx264');
    expect(cpu.args).toContain('yuv420p');
    expect(cpu.args).toContain('192k');

    const hevcCpu = selectEncoderArgs('hevc', 20, 320, false, false);
    expect(hevcCpu.args).toContain('yuv420p');
    expect(hevcCpu.args).toContain('hvc1');

    const wav = selectEncoderArgs('wav', 18, 320, true, true);
    expect(wav.args).toContain('pcm_s16le');
    expect(wav.args).toContain('-vn');
  });

  it('overlays Premiere-stacked video tracks bottom-to-top (VIDEO 03 > VIDEO 02 > VIDEO 01)', () => {
    let project = createEmptyProject({ projectName: 'Overlay Order Test' });
    project = reduceEditorCommand(project, {
      type: 'addTrack',
      trackId: 'track-v3',
      name: 'VIDEO 03',
      kind: 'video',
    });
    project = reduceEditorCommand(project, {
      type: 'importAsset',
      asset: makeRealAsset('v1', 'D:\\Raw\\V1.mp4', 'video'),
    });
    project = reduceEditorCommand(project, {
      type: 'importAsset',
      asset: makeRealAsset('v2', 'D:\\Raw\\V2.mp4', 'video'),
    });
    project = reduceEditorCommand(project, {
      type: 'importAsset',
      asset: makeRealAsset('v3', 'D:\\Raw\\V3.mp4', 'video'),
    });

    project = reduceEditorCommand(project, {
      type: 'placeClip',
      clipId: 'c-v1',
      assetId: 'v1',
      trackId: 'track-v1',
      timelineStartTicks: 0,
      durationTicks: framesToTicks(24, FPS_24),
    });
    project = reduceEditorCommand(project, {
      type: 'placeClip',
      clipId: 'c-v2',
      assetId: 'v2',
      trackId: 'track-v2',
      timelineStartTicks: 0,
      durationTicks: framesToTicks(24, FPS_24),
    });
    project = reduceEditorCommand(project, {
      type: 'placeClip',
      clipId: 'c-v3',
      assetId: 'v3',
      trackId: 'track-v3',
      timelineStartTicks: 0,
      durationTicks: framesToTicks(24, FPS_24),
    });

    const plan = buildExportFilterPlan({
      jobId: 'exp-overlay',
      project,
      outputPath: 'D:\\Out\\Overlay.mp4',
      width: 1920,
      height: 1080,
      fps: FPS_24,
      codec: 'h264',
      crf: 18,
      audioBitrateKbps: 320,
    });

    // Input 0 = v1 (VIDEO 01), Input 1 = v2 (VIDEO 02), Input 2 = v3 (VIDEO 03)
    const idx0 = plan.filterScript.indexOf('[0:v]');
    const idx1 = plan.filterScript.indexOf('[1:v]');
    const idx2 = plan.filterScript.indexOf('[2:v]');
    expect(idx0).toBeGreaterThan(-1);
    expect(idx1).toBeGreaterThan(idx0);
    expect(idx2).toBeGreaterThan(idx1);
  });
});
