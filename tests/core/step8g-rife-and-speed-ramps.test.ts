import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  FPS_24,
  MediaAsset,
  TICKS_PER_SECOND,
  buildSpeedRampPresetPoints,
  computeClipSourceTicks,
  evaluateSpeedAtLocalTicks,
  integrateSpeedCurveFromZero,
  ticksPerFrame,
} from '../../src/contracts';
import { CommandHistory, createEmptyProject } from '../../src/systems/core';
import { resolveRifeOutputPath } from '../../electron/workers/rifeWorker';
import { resolveRifeModelDirName } from '../../electron/workers/rifeInstaller';
import { processWatchdog } from '../../electron/main/processWatchdog';

describe('Step 8G: Speed Ramp Math, Split/Trim & RIFE Worker', () => {
  it('computes exact monotonic piecewise-integral Ticks for speed-ramp curves', () => {
    const dur = 2 * TICKS_PER_SECOND;
    const linearPoints = [
      { sourceOffsetTicks: 0, value: 1.0, easing: 'linear' as const },
      { sourceOffsetTicks: dur, value: 3.0, easing: 'linear' as const },
    ];
    expect(integrateSpeedCurveFromZero(linearPoints, 1, dur)).toBe(4 * TICKS_PER_SECOND);
    expect(evaluateSpeedAtLocalTicks(linearPoints, 1, TICKS_PER_SECOND)).toBeCloseTo(2.0, 5);

    const tpf = ticksPerFrame(FPS_24);
    for (const preset of ['montage-speed-in', 'hero-slow-down', 'jump-ramp'] as const) {
      const pts = buildSpeedRampPresetPoints(preset, 4 * TICKS_PER_SECOND, FPS_24);
      let prev = -1;
      for (let t = 0; t <= 4 * TICKS_PER_SECOND; t += tpf) {
        const cur = integrateSpeedCurveFromZero(pts, 1, t);
        expect(cur).toBeGreaterThan(prev);
        prev = cur;
      }
    }
  });

  it('preserves exact source continuity when splitting and trimming speed-ramped clips', () => {
    const base = createEmptyProject({ projectName: 'Speed Ramp Test' });
    const asset: MediaAsset = {
      id: 'asset-v1',
      name: 'shot.mp4',
      filePath: 'C:/media/shot.mp4',
      folderId: null,
      kind: 'video',
      durationTicks: 20 * TICKS_PER_SECOND,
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
      proxyPath: null,
      waveformPath: null,
      cleanedAudioPath: null,
    };
    const hist = new CommandHistory({ ...base, assets: [asset] });
    let project = hist.execute({
      type: 'placeClip',
      trackId: 'track-v1',
      assetId: 'asset-v1',
      timelineStartTicks: 0,
      durationTicks: 4 * TICKS_PER_SECOND,
      sourceInTicks: 2 * TICKS_PER_SECOND,
      clipId: 'clip-1',
    });

    const rampPts = buildSpeedRampPresetPoints('hero-slow-down', 4 * TICKS_PER_SECOND, FPS_24);
    project = hist.execute({
      type: 'setPropertyKeyframes',
      clipId: 'clip-1',
      property: 'speed',
      keyframes: rampPts,
    });

    const origClip = project.tracks.find((t) => t.id === 'track-v1')!.clips[0]!;
    const splitAt = 2 * TICKS_PER_SECOND;
    const expectedAtSplit = computeClipSourceTicks(origClip, splitAt);
    const expectedAt3s = computeClipSourceTicks(origClip, 3 * TICKS_PER_SECOND);

    project = hist.execute({
      type: 'splitClip',
      clipId: 'clip-1',
      splitAtTicks: splitAt,
      rightClipId: 'clip-2',
    });

    const clips = project.tracks.find((t) => t.id === 'track-v1')!.clips;
    expect(clips).toHaveLength(2);
    const right = clips[1]!;
    expect(right.sourceInTicks).toBe(expectedAtSplit);
    expect(computeClipSourceTicks(right, 3 * TICKS_PER_SECOND)).toBe(expectedAt3s);

    // Undo restores the un-split speed-ramped clip
    project = hist.undo();
    expect(project.tracks.find((t) => t.id === 'track-v1')!.clips).toHaveLength(1);

    // Trim 'in' by 1 second on original clip
    project = hist.execute({
      type: 'trimClip',
      clipId: 'clip-1',
      edge: 'in',
      newBoundaryTicks: TICKS_PER_SECOND,
      ripple: false,
    });
    const trimmed = project.tracks.find((t) => t.id === 'track-v1')!.clips[0]!;
    expect(trimmed.sourceInTicks).toBe(computeClipSourceTicks(origClip, TICKS_PER_SECOND));
    expect(computeClipSourceTicks(trimmed, 3 * TICKS_PER_SECOND)).toBe(expectedAt3s);
  });

  it('resolves <cacheRoot>/interpolated output paths and tracks cancellation', async () => {
    const cacheRoot = path.join(os.tmpdir(), `yedp-test-cache-${Date.now()}`);
    const outPath = resolveRifeOutputPath({
      jobId: 'job-rife-test',
      clipId: 'clip-1',
      clipName: 'shot.mp4',
      inputPath: 'C:/media/shot.mp4',
      sourceInTicks: 0,
      sourceOutTicks: 2 * TICKS_PER_SECOND,
      fps: FPS_24,
      mode: 'rife-2x',
      cacheRoot,
    });
    expect(outPath.startsWith(path.join(cacheRoot, 'interpolated'))).toBe(true);
    expect(outPath.endsWith('.mp4')).toBe(true);

    const tmpRife = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'yedp-rife-dir-'));
    try {
      await fs.promises.mkdir(path.join(tmpRife, 'rife-v4'));
      expect(resolveRifeModelDirName(tmpRife)).toBe('rife-v4');
    } finally {
      await fs.promises.rm(tmpRife, { recursive: true, force: true });
    }

    processWatchdog.clearCancelled('job-rife-cancel');
    expect(processWatchdog.isCancelled('job-rife-cancel')).toBe(false);
    processWatchdog.killJob('job-rife-cancel');
    expect(processWatchdog.isCancelled('job-rife-cancel')).toBe(true);
    processWatchdog.clearCancelled('job-rife-cancel');
  });
});
