import { describe, expect, it } from 'vitest';
import {
  FPS_24,
  MediaAsset,
  TimelineClip,
  computeMorphCutCacheKey,
  createDefaultClipParams,
  framesToTicks,
} from '../../src/contracts';
import { CommandHistory, createEmptyProject } from '../../src/systems/core';
import { findBestSeamPair } from '../../src/systems/shot-matcher';
import {
  isTwoClipOverlapTransition,
  resolveLayerTransitionState,
} from '../../src/systems/viewer-compositor';

function makeSolidFrame(width: number, height: number, r: number, g: number, b: number) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    data[i * 4] = r;
    data[i * 4 + 1] = g;
    data[i * 4 + 2] = b;
    data[i * 4 + 3] = 255;
  }
  return { width, height, data };
}

function makeTestAsset(id: string, filePath: string): MediaAsset {
  return {
    id,
    name: id,
    filePath,
    folderId: null,
    kind: 'video',
    durationTicks: framesToTicks(240, FPS_24),
    width: 1920,
    height: 1080,
    fps: FPS_24,
    hasVideo: true,
    hasAudio: true,
    audioChannels: 2,
    sampleRateHz: 48000,
    codec: 'h264',
    isVfr: false,
    fileSizeBytes: 1000,
    isOffline: false,
    proxyPath: null,
    waveformPath: null,
    cleanedAudioPath: null,
  };
}

describe('Step 8H: Seamless Cut Finder & Morph Cut Transition', () => {
  it('scores OKLab + structural grid similarity and recommends the closest seam pair', () => {
    const tpf = framesToTicks(1, FPS_24);
    const samplesA = [
      { timelineTicks: tpf * 20, frame: makeSolidFrame(48, 27, 20, 20, 20) },
      { timelineTicks: tpf * 22, frame: makeSolidFrame(48, 27, 120, 140, 180) },
      { timelineTicks: tpf * 24, frame: makeSolidFrame(48, 27, 240, 60, 40) },
    ];
    const samplesB = [
      { timelineTicks: tpf * 24, frame: makeSolidFrame(48, 27, 15, 220, 40) },
      { timelineTicks: tpf * 26, frame: makeSolidFrame(48, 27, 122, 141, 179) },
      { timelineTicks: tpf * 28, frame: makeSolidFrame(48, 27, 10, 10, 10) },
    ];

    const best = findBestSeamPair(samplesA, samplesB);
    expect(best).not.toBeNull();
    expect(best!.indexA).toBe(1);
    expect(best!.indexB).toBe(1);
    expect(best!.score).toBeGreaterThan(95);
  });

  it('applies applySeamlessCutPoint with zero gap and restores exact bounds on 1-step Undo', () => {
    const tpf = framesToTicks(1, FPS_24);
    const assetA = makeTestAsset('a1', 'C:/media/a.mp4');
    const assetB = makeTestAsset('a2', 'C:/media/b.mp4');
    const proj = createEmptyProject({ projectName: 'SeamTest' });
    const history = new CommandHistory(proj);

    history.execute({ type: 'importAsset', asset: assetA });
    history.execute({ type: 'importAsset', asset: assetB });
    history.execute({
      type: 'placeClip',
      clipId: 'c1',
      assetId: 'a1',
      trackId: 'track-v1',
      timelineStartTicks: 0,
      durationTicks: tpf * 48,
    });
    history.execute({
      type: 'placeClip',
      clipId: 'c2',
      assetId: 'a2',
      trackId: 'track-v1',
      timelineStartTicks: tpf * 48,
      durationTicks: tpf * 48,
    });

    const before = history.state;
    history.execute({
      type: 'applySeamlessCutPoint',
      leftClipId: 'c1',
      rightClipId: 'c2',
      leftNewEndTicks: tpf * 42,
      rightNewStartTicks: tpf * 54,
    });

    const after = history.state;
    const v1 = after.tracks.find((t) => t.id === 'track-v1')!;
    const c1 = v1.clips.find((c) => c.id === 'c1')!;
    const c2 = v1.clips.find((c) => c.id === 'c2')!;
    expect(c1.durationTicks).toBe(tpf * 42);
    expect(c2.timelineStartTicks).toBe(c1.timelineStartTicks + c1.durationTicks);
    expect(c2.sourceInTicks).toBe(tpf * 6);
    expect(c2.durationTicks).toBe(tpf * 42);

    history.undo();
    expect(history.state).toEqual(before);
  });

  it('invalidates Morph Cut cache key when Clip A/B trims or grades change, and falls back to cross-dissolve', () => {
    const assetA = makeTestAsset('a1', 'C:/media/a.mp4');
    const assetB = makeTestAsset('a2', 'C:/media/b.mp4');
    const tpf = framesToTicks(1, FPS_24);

    const clipA: TimelineClip = {
      id: 'c1',
      assetId: 'a1',
      trackId: 'track-v1',
      name: 'A',
      timelineStartTicks: 0,
      durationTicks: tpf * 48,
      sourceInTicks: 0,
      linkedClipId: null,
      params: createDefaultClipParams(),
    };
    const clipB: TimelineClip = {
      ...clipA,
      id: 'c2',
      assetId: 'a2',
      timelineStartTicks: tpf * 48,
    };

    const key0 = computeMorphCutCacheKey({
      clipA,
      assetA,
      clipB,
      assetB,
      transitionDurationTicks: tpf * 6,
      fps: FPS_24,
    });

    const keyTrimmedA = computeMorphCutCacheKey({
      clipA: { ...clipA, durationTicks: tpf * 44 },
      assetA,
      clipB,
      assetB,
      transitionDurationTicks: tpf * 6,
      fps: FPS_24,
    });
    expect(keyTrimmedA).not.toBe(key0);

    const keyGradedB = computeMorphCutCacheKey({
      clipA,
      assetA,
      clipB: {
        ...clipB,
        params: { ...clipB.params, grade: { ...clipB.params.grade, exposure: 0.4 } },
      },
      assetB,
      transitionDurationTicks: tpf * 6,
      fps: FPS_24,
    });
    expect(keyGradedB).not.toBe(key0);

    const tr = {
      id: 'tr-1',
      trackId: 'track-v1',
      fromClipId: 'c1',
      toClipId: 'c2',
      kind: 'morph-cut' as const,
      alignment: 'center-on-cut' as const,
      durationTicks: tpf * 6,
    };
    expect(isTwoClipOverlapTransition(tr)).toBe(true);
    const fallbackState = resolveLayerTransitionState(clipB, [tr], tpf * 51);
    expect(fallbackState.transKindId).toBe(0); // cross-dissolve fallback
    expect(fallbackState.transProg).toBeCloseTo(0.5, 4);
  });
});
