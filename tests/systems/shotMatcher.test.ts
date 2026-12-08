import { describe, expect, it } from 'vitest';
import { DEFAULT_GRADE, FPS_24, framesToTicks } from '../../src/contracts';
import { CommandHistory, createEmptyProject } from '../../src/systems/core';
import {
  RawFrameBuffer,
  computeAnalysisMetrics,
  computeStatsFromBuffers,
  getRoiForMode,
  solveAutoMatch,
} from '../../src/systems/shot-matcher';

function makeSolidOrGradientBuffer(
  width: number,
  height: number,
  rBase: number,
  gBase: number,
  bBase: number
): RawFrameBuffer {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      const fx = x / Math.max(1, width - 1);
      const fy = y / Math.max(1, height - 1);
      const wave = Math.round((fx - 0.5) * 40 + (fy - 0.5) * 30);
      data[idx] = Math.max(0, Math.min(255, rBase + wave));
      data[idx + 1] = Math.max(0, Math.min(255, gBase + wave));
      data[idx + 2] = Math.max(0, Math.min(255, bBase + wave));
      data[idx + 3] = 255;
    }
  }
  return { width, height, data };
}

describe('Shot Matcher OKLab Stats, Solver & Batch Undo', () => {
  it('scores identical buffers at 100% Matched with zero EV/Temp delta', () => {
    const buf = makeSolidOrGradientBuffer(64, 36, 130, 130, 130);
    const s1 = computeStatsFromBuffers([buf]);
    const s2 = computeStatsFromBuffers([buf]);
    const metrics = computeAnalysisMetrics(s1, s2);
    expect(metrics.matchScore).toBe(100);
    expect(metrics.exposureDiffEv).toBe(0);
    expect(metrics.balanceLabel).toBe('Matched');
  });

  it('converges a synthetic warm/dark target buffer toward reference with matchScore > 85', () => {
    const refBuf = makeSolidOrGradientBuffer(96, 54, 152, 150, 148);
    const warmDarkBuf = makeSolidOrGradientBuffer(96, 54, 124, 106, 86);

    const refStats = computeStatsFromBuffers([refBuf]);
    const beforeStats = computeStatsFromBuffers([warmDarkBuf]);
    const beforeMetrics = computeAnalysisMetrics(refStats, beforeStats);
    expect(beforeMetrics.matchScore).toBeLessThan(70);
    expect(beforeMetrics.exposureDiffEv).toBeLessThan(0);

    const solved = solveAutoMatch([refBuf], [warmDarkBuf]);
    expect(solved.exposure).toBeGreaterThan(0.2);
    expect(solved.temperature).toBeLessThan(-10);
    expect(solved.strength).toBe(100);

    const afterStats = computeStatsFromBuffers([warmDarkBuf], null, solved);
    const afterMetrics = computeAnalysisMetrics(refStats, afterStats);
    expect(afterMetrics.matchScore).toBeGreaterThan(85);
    expect(afterMetrics.matchScore).toBeGreaterThan(beforeMetrics.matchScore);
  });

  it('supports ROI-restricted stats (Preserve subject / Match background)', () => {
    const buf = makeSolidOrGradientBuffer(80, 45, 120, 120, 120);
    const subjectRoi = getRoiForMode('subject');
    const bgRoi = getRoiForMode('background');
    expect(subjectRoi).not.toBeNull();
    expect(bgRoi).not.toBeNull();
    const sSubj = computeStatsFromBuffers([buf], subjectRoi);
    const sBg = computeStatsFromBuffers([buf], bgRoi);
    expect(sSubj.meanL).toBeGreaterThan(0);
    expect(sBg.meanL).toBeGreaterThan(0);
  });

  it('commits Batch Match across 5 clips as a single Undoable command', () => {
    const project = createEmptyProject();
    const history = new CommandHistory(project);

    history.execute({
      type: 'importAsset',
      asset: {
        id: 'asset-1',
        name: 'Clip.mp4',
        filePath: 'mock://clip.mp4',
        folderId: null,
        kind: 'video',
        durationTicks: framesToTicks(240, FPS_24),
        width: 1920,
        height: 1080,
        fps: FPS_24,
        hasVideo: true,
        hasAudio: false,
        audioChannels: 0,
        sampleRateHz: 48000,
        codec: 'h264',
        isVfr: false,
        fileSizeBytes: 1000,
        isOffline: false,
        proxyPath: null,
        waveformPath: null,
        cleanedAudioPath: null,
      },
    });

    const clipIds = ['c1', 'c2', 'c3', 'c4', 'c5'];
    for (let i = 0; i < clipIds.length; i++) {
      history.execute({
        type: 'placeClip',
        clipId: clipIds[i]!,
        assetId: 'asset-1',
        trackId: 'track-v1',
        timelineStartTicks: framesToTicks(i * 48, FPS_24),
        durationTicks: framesToTicks(48, FPS_24),
      });
    }

    history.execute({
      type: 'batchUpdateClipParams',
      updates: clipIds.map((clipId, idx) => ({
        clipId,
        params: {
          grade: { ...DEFAULT_GRADE, exposure: 0.35 + idx * 0.05, temperature: -12 },
          shotMatch: { referenceAssetId: 'asset-1', referenceClipId: null, matchScore: 92 },
        },
      })),
    });

    for (const id of clipIds) {
      const clip = history.state.tracks.find((t) => t.id === 'track-v1')!.clips.find((c) => c.id === id)!;
      expect(clip.params.shotMatch.matchScore).toBe(92);
      expect(clip.params.grade.temperature).toBe(-12);
    }

    // Single Undo reverts all 5 clips cleanly
    history.undo();
    for (const id of clipIds) {
      const clip = history.state.tracks.find((t) => t.id === 'track-v1')!.clips.find((c) => c.id === id)!;
      expect(clip.params.shotMatch.matchScore).toBeNull();
      expect(clip.params.grade.temperature).toBe(0);
    }

    // Single Redo restores all 5 clips cleanly
    history.redo();
    for (const id of clipIds) {
      const clip = history.state.tracks.find((t) => t.id === 'track-v1')!.clips.find((c) => c.id === id)!;
      expect(clip.params.shotMatch.matchScore).toBe(92);
    }
  });
});
