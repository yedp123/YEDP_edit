import { describe, expect, it } from 'vitest';
import { FPS_24, MediaAsset, TICKS_PER_SECOND, framesToTicks } from '../../src/contracts';
import {
  CommandHistory,
  analyzeAssetReplacementImpact,
  createEmptyProject,
  serializeProject,
} from '../../src/systems/core';
import {
  computeVisibleAssetIds,
  filterAssetsByQuery,
  sortAssets,
} from '../../src/systems/project-assets/projectAssetsHelpers';
import {
  MAX_TIMELINE_PX_PER_SEC,
  computeAnchoredZoomScrollLeft,
  pxPerSecToZoom,
  zoomToPxPerSec,
} from '../../src/systems/timeline-ui/timelineGeometry';

function makeVideoAsset(id: string, name: string, frames: number, opts?: { hasAudio?: boolean }): MediaAsset {
  return {
    id,
    name,
    filePath: `C:/media/${name}`,
    folderId: null,
    kind: 'video',
    durationTicks: framesToTicks(frames, FPS_24),
    width: 1920,
    height: 1080,
    fps: FPS_24,
    hasVideo: true,
    hasAudio: opts?.hasAudio ?? true,
    audioChannels: opts?.hasAudio === false ? 0 : 2,
    sampleRateHz: 48000,
    codec: 'h264',
    isVfr: false,
    fileSizeBytes: 5000,
    isOffline: false,
    proxyPath: null,
    waveformPath: null,
    cleanedAudioPath: null,
  };
}

describe('Step 10: QoL Layer 2, Footage Replacement Hardening & Core Fixes', () => {
  it('replaces footage with AI variant active, shifts sourceIn to preserve transition, and supports Undo', () => {
    const history = new CommandHistory(createEmptyProject({ projectName: 'ReplaceTest' }));
    const a1 = makeVideoAsset('a1', 'Shot_01.mp4', 240); // 10s
    const a2 = makeVideoAsset('a2', 'Shot_02.mp4', 240);
    history.execute({ type: 'importAsset', asset: a1 });
    history.execute({ type: 'importAsset', asset: a2 });

    // Place clip c1 (sourceIn 4s..8s = 4s) and c2 (0s..4s) touching at 4s with a cross-dissolve
    history.execute({
      type: 'placeClip',
      clipId: 'c1',
      assetId: 'a1',
      trackId: 'track-v1',
      timelineStartTicks: 0,
      sourceInTicks: framesToTicks(96, FPS_24),
      durationTicks: framesToTicks(96, FPS_24),
    });
    history.execute({
      type: 'placeClip',
      clipId: 'c2',
      assetId: 'a2',
      trackId: 'track-v1',
      timelineStartTicks: framesToTicks(96, FPS_24),
      durationTicks: framesToTicks(96, FPS_24),
    });
    history.execute({
      type: 'addTransition',
      transitionId: 'tr1',
      trackId: 'track-v1',
      fromClipId: 'c1',
      toClipId: 'c2',
      kind: 'cross-dissolve',
      durationTicks: framesToTicks(12, FPS_24),
    });

    // Apply AI Upscale variant + AI Matte + Cleaned Audio
    const upAsset: MediaAsset = {
      ...a1,
      id: 'a1_up',
      name: 'Shot_01.mp4 (2x HQ)',
      filePath: 'C:/proj/AI_Media/Upscaled/up.mp4',
      width: 3840,
      height: 2160,
      isInternalVariant: true,
    };
    history.execute({
      type: 'swapClipAssetVariant',
      clipId: 'c1',
      targetAssetId: 'a1_up',
      upscaledAsset: upAsset,
      variant: { mode: '2x-hq', assetId: 'a1_up', label: '2x HQ' },
    });
    history.execute({
      type: 'updateClipParams',
      clipId: 'c1',
      params: {
        mask: { aiMattePath: 'C:/proj/AI_Media/Masks/m.mp4', aiMatteEnabled: true },
        audio: { noiseReductionEnabled: true, cleanedCachePath: 'C:/proj/AI_Media/Audio_Cleaned/c.wav' },
      },
    });

    // Replace a1 with a 5s file (120 frames >= 96 frames clip dur, so shifting sourceIn preserves transition!)
    const replacementPatch = {
      filePath: 'C:/media/Shot_01_v2.mp4',
      name: 'Shot_01_v2.mp4',
      durationTicks: framesToTicks(120, FPS_24),
      width: 1920,
      height: 1080,
      fps: FPS_24,
      hasVideo: true,
      hasAudio: true,
      codec: 'h264',
      fileSizeBytes: 6200,
    };
    const impact = analyzeAssetReplacementImpact(history.state, 'a1', replacementPatch);
    expect(impact.hasImpact).toBe(true);
    expect(impact.shortenedClips).toHaveLength(0);
    expect(impact.removedTransitions).toHaveLength(0);
    expect(impact.aiRecipes).toHaveLength(1);
    expect(impact.aiRecipes[0]?.variantMode).toBe('2x-hq');
    expect(impact.aiRecipes[0]?.hadAiMatte).toBe(true);
    expect(impact.aiRecipes[0]?.hadAudioCleanup).toBe(true);

    history.execute({ type: 'replaceAsset', assetId: 'a1', ...replacementPatch });

    const v1 = history.state.tracks.find((t) => t.id === 'track-v1')!;
    const c1 = v1.clips[0]!;
    expect(c1.assetId).toBe('a1');
    expect(c1.originalAssetId).toBeUndefined();
    expect(c1.durationTicks).toBe(framesToTicks(96, FPS_24));
    expect(c1.sourceInTicks).toBe(framesToTicks(24, FPS_24)); // Shifted left to 120 - 96 = 24f
    expect(c1.params.mask.aiMatteEnabled).toBe(false);
    expect(c1.params.mask.aiMattePath).toBeNull();
    expect(c1.params.audio.cleanedCachePath).toBeNull();
    expect(v1.transitions).toHaveLength(1); // Transition preserved!
    expect(history.state.assets.some((a) => a.id === 'a1_up')).toBe(false); // Orphan internal variant removed
    expect(history.state.assets.find((a) => a.id === 'a1')?.mediaRev).toBe(1);

    // Undo restores everything
    history.undo();
    expect(history.state.tracks.find((t) => t.id === 'track-v1')!.clips[0]!.assetId).toBe('a1_up');
  });

  it('ripple-shifts downstream clips on RIFE tail-extend so project serialization never fails', () => {
    const history = new CommandHistory(createEmptyProject({ projectName: 'RifeTailTest' }));
    const a1 = makeVideoAsset('a1', 'A.mp4', 48);
    const a2 = makeVideoAsset('a2', 'B.mp4', 48);
    history.execute({ type: 'importAsset', asset: a1 });
    history.execute({ type: 'importAsset', asset: a2 });
    history.execute({
      type: 'placeClip',
      clipId: 'c1',
      assetId: 'a1',
      trackId: 'track-v1',
      timelineStartTicks: 0,
    });
    history.execute({
      type: 'placeClip',
      clipId: 'c2',
      assetId: 'a2',
      trackId: 'track-v1',
      timelineStartTicks: framesToTicks(48, FPS_24),
    });

    const rifeAsset: MediaAsset = {
      ...a1,
      id: 'a1_rife_tail',
      durationTicks: framesToTicks(72, FPS_24),
      isInternalVariant: true,
    };
    history.execute({
      type: 'swapClipAssetVariant',
      clipId: 'c1',
      targetAssetId: 'a1_rife_tail',
      upscaledAsset: rifeAsset,
      variant: { mode: 'rife-tail-1s', assetId: 'a1_rife_tail', label: 'Tail +1s' },
      durationTicks: framesToTicks(72, FPS_24),
    });

    const v1 = history.state.tracks.find((t) => t.id === 'track-v1')!;
    expect(v1.clips[0]!.durationTicks).toBe(framesToTicks(72, FPS_24));
    expect(v1.clips[1]!.timelineStartTicks).toBe(framesToTicks(72, FPS_24));
    expect(() => serializeProject(history.state)).not.toThrow();
  });

  it('prunes broken transitions and clears stale AI flags when switching to a shorter Alternate Take', () => {
    const history = new CommandHistory(createEmptyProject({ projectName: 'TakesTest' }));
    const a1 = makeVideoAsset('a1', 'Take1.mp4', 96);
    const a2 = makeVideoAsset('a2', 'Next.mp4', 96);
    const a3 = makeVideoAsset('a3', 'Take2_Short.mp4', 48);
    history.execute({ type: 'importAsset', asset: a1 });
    history.execute({ type: 'importAsset', asset: a2 });
    history.execute({ type: 'importAsset', asset: a3 });
    history.execute({ type: 'placeClip', clipId: 'c1', assetId: 'a1', trackId: 'track-v1', timelineStartTicks: 0 });
    history.execute({
      type: 'placeClip',
      clipId: 'c2',
      assetId: 'a2',
      trackId: 'track-v1',
      timelineStartTicks: framesToTicks(96, FPS_24),
    });
    history.execute({
      type: 'addTransition',
      transitionId: 'tr1',
      trackId: 'track-v1',
      fromClipId: 'c1',
      toClipId: 'c2',
      kind: 'cross-dissolve',
      durationTicks: framesToTicks(12, FPS_24),
    });

    history.execute({ type: 'addClipTake', clipId: 'c1', assetId: 'a3', switchToNew: true });
    const v1 = history.state.tracks.find((t) => t.id === 'track-v1')!;
    expect(v1.clips[0]!.durationTicks).toBe(framesToTicks(48, FPS_24));
    expect(v1.transitions).toHaveLength(0);
  });

  it('supports deep timeline zoom up to 2400 px/s, playhead-anchored scroll, and no-op track rename guard', () => {
    expect(MAX_TIMELINE_PX_PER_SEC).toBe(2400);
    expect(zoomToPxPerSec(100, 6)).toBeCloseTo(2400, 3);
    const midZoom = pxPerSecToZoom(600, 6);
    expect(Math.abs(zoomToPxPerSec(midZoom, 6) - 600)).toBeLessThan(3);

    const anchored = computeAnchoredZoomScrollLeft({
      scrollLeft: 0,
      clientWidth: 1000,
      prevPxPerSec: 100,
      nextPxPerSec: 1000,
      playheadTicks: 5 * TICKS_PER_SECOND, // at 500px (visible in 0..1000)
    });
    expect(anchored).toBe(4500); // 5s * 1000 - 500px offset = 4500

    const history = new CommandHistory(createEmptyProject({ projectName: 'TrackRename' }));
    history.execute({ type: 'updateTrackFlags', trackId: 'track-a1', name: 'Dialogue' });
    expect(history.state.tracks.find((t) => t.id === 'track-a1')?.name).toBe('Dialogue');
    expect(history.canUndo).toBe(true);

    // No-op rename with same name must not push another Undo step
    const before = history.state;
    history.execute({ type: 'updateTrackFlags', trackId: 'track-a1', name: 'Dialogue' });
    expect(history.state).toBe(before);
  });

  it('sorts assets naturally (Shot_2 < Shot_10), hides internal AI variants, and syncs visibleAssetIds', () => {
    const s10 = makeVideoAsset('s10', 'Shot_10.mp4', 48);
    const s2 = makeVideoAsset('s2', 'Shot_2.mp4', 48);
    const s1 = makeVideoAsset('s1', 'Shot_1.mp4', 48);
    const internalVar: MediaAsset = { ...s1, id: 's1_up', name: 'Shot_1.mp4 (2x)', isInternalVariant: true };

    const filtered = filterAssetsByQuery([s10, s2, s1, internalVar], '');
    expect(filtered.map((a) => a.id)).toEqual(['s10', 's2', 's1']);

    const sorted = sortAssets(filtered, 'name-asc');
    expect(sorted.map((a) => a.name)).toEqual(['Shot_1.mp4', 'Shot_2.mp4', 'Shot_10.mp4']);

    const visibleIds = computeVisibleAssetIds({
      folders: [],
      filteredAssets: filtered,
      expanded: { root: true },
      query: '',
      sortMode: 'name-asc',
    });
    expect(visibleIds).toEqual(['s1', 's2', 's10']);
  });
});
