import { describe, expect, it } from 'vitest';
import {
  FPS_24,
  MediaAsset,
  TICKS_PER_SECOND,
  buildSpeedRampPresetPoints,
} from '../../src/contracts';
import {
  CommandHistory,
  createEmptyProject,
  deserializeProject,
  serializeProject,
} from '../../src/systems/core';
import { findAlignedPartnerClip } from '../../src/systems/timeline-ui/timelineLinkHelpers';

function makeVideoAsset(id: string, durationSec = 20): MediaAsset {
  return {
    id,
    name: `${id}.mp4`,
    filePath: `C:/media/${id}.mp4`,
    folderId: null,
    kind: 'video',
    durationTicks: durationSec * TICKS_PER_SECOND,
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

describe('Phase 1 Stabilization: Speed-Ramp Serialization, Variant Restore & Takes Cleanup', () => {
  it('preserves keyframes.speed across serializeProject -> deserializeProject round-trip', () => {
    const asset = makeVideoAsset('v1', 20);
    const hist = new CommandHistory({ ...createEmptyProject({ projectName: 'SpeedSave' }), assets: [asset] });
    hist.execute({
      type: 'placeClip',
      clipId: 'c1',
      assetId: 'v1',
      trackId: 'track-v1',
      timelineStartTicks: 0,
      durationTicks: 4 * TICKS_PER_SECOND,
    });
    const ramp = buildSpeedRampPresetPoints('hero-slow-down', 4 * TICKS_PER_SECOND, FPS_24);
    const saved = hist.execute({
      type: 'setPropertyKeyframes',
      clipId: 'c1',
      property: 'speed',
      keyframes: ramp,
    });

    const json = serializeProject(saved);
    const reloaded = deserializeProject(json);
    const reloadedClip = reloaded.tracks.find((t) => t.id === 'track-v1')!.clips[0]!;
    expect(reloadedClip.keyframes?.speed).toEqual(ramp);
  });

  it('restores originalSourceInTicks and originalDurationTicks when toggling back to Original', () => {
    const origAsset = makeVideoAsset('orig', 20);
    const inpaintAsset = makeVideoAsset('clean', 4);
    const rifeTailAsset = makeVideoAsset('rife-tail', 6);

    const hist = new CommandHistory({ ...createEmptyProject({ projectName: 'VariantRestore' }), assets: [origAsset] });
    const origSourceIn = 5 * TICKS_PER_SECOND;
    const origDur = 4 * TICKS_PER_SECOND;

    hist.execute({
      type: 'placeClip',
      clipId: 'c1',
      assetId: 'orig',
      trackId: 'track-v1',
      timelineStartTicks: 0,
      sourceInTicks: origSourceIn,
      durationTicks: origDur,
    });

    // Swap to inpaint-clean (resets sourceInTicks to 0)
    hist.execute({
      type: 'swapClipAssetVariant',
      clipId: 'c1',
      targetAssetId: 'clean',
      upscaledAsset: inpaintAsset,
      variant: { mode: 'inpaint-clean', assetId: 'clean', label: 'Cleaned' },
      sourceInTicks: 0,
    });

    // Swap to rife-tail-2s (extends durationTicks by 2s)
    hist.execute({
      type: 'swapClipAssetVariant',
      clipId: 'c1',
      targetAssetId: 'rife-tail',
      upscaledAsset: rifeTailAsset,
      variant: { mode: 'rife-tail-2s', assetId: 'rife-tail', label: 'Tail +2s' },
      sourceInTicks: 0,
      durationTicks: origDur + 2 * TICKS_PER_SECOND,
    });

    // Serialize + reload, then restore Original without passing sourceInTicks/durationTicks
    const reloaded = deserializeProject(serializeProject(hist.state));
    const hist2 = new CommandHistory(reloaded);
    const restoredState = hist2.execute({
      type: 'swapClipAssetVariant',
      clipId: 'c1',
      targetAssetId: 'orig',
    });

    const restoredClip = restoredState.tracks.find((t) => t.id === 'track-v1')!.clips[0]!;
    expect(restoredClip.assetId).toBe('orig');
    expect(restoredClip.sourceInTicks).toBe(origSourceIn);
    expect(restoredClip.durationTicks).toBe(origDur);
  });

  it('cleans deleted take assets in removeAssets and syncs active take sourceInTicks on splitClip', () => {
    const a1 = makeVideoAsset('take-a', 10);
    const a2 = makeVideoAsset('take-b', 10);
    const hist = new CommandHistory({
      ...createEmptyProject({ projectName: 'TakesCleanup' }),
      assets: [a1, a2],
    });
    hist.execute({
      type: 'placeClip',
      clipId: 'c1',
      assetId: 'take-a',
      trackId: 'track-v1',
      timelineStartTicks: 0,
      durationTicks: 4 * TICKS_PER_SECOND,
    });
    hist.execute({
      type: 'addClipTake',
      clipId: 'c1',
      assetId: 'take-b',
      switchToNew: true,
    });

    // Split clip at 2s and verify right half take has updated sourceInTicks = 2s
    hist.execute({
      type: 'splitClip',
      clipId: 'c1',
      splitAtTicks: 2 * TICKS_PER_SECOND,
      rightClipId: 'c1-right',
    });
    const splitClips = hist.state.tracks.find((t) => t.id === 'track-v1')!.clips;
    expect(splitClips[1]!.takes?.[1]?.sourceInTicks).toBe(2 * TICKS_PER_SECOND);

    // Undo split, switch back to take-a, and delete take-b asset
    hist.undo();
    hist.execute({ type: 'switchClipTake', clipId: 'c1', takeIndex: 0 });
    const afterDelete = hist.execute({ type: 'removeAssets', assetIds: ['take-b'] });
    const remainingClip = afterDelete.tracks.find((t) => t.id === 'track-v1')!.clips[0]!;
    expect(remainingClip.takes).toBeUndefined();
  });

  it('finds aligned audio partner after unlinking a clip with an active AI variant', () => {
    const origAsset = makeVideoAsset('orig-av', 10);
    const cleanAsset = makeVideoAsset('clean-v', 10);
    const hist = new CommandHistory({
      ...createEmptyProject({ projectName: 'LinkVariant' }),
      assets: [origAsset],
    });
    hist.execute({
      type: 'placeClip',
      clipId: 'v1',
      assetId: 'orig-av',
      trackId: 'track-v1',
      timelineStartTicks: 0,
      durationTicks: 4 * TICKS_PER_SECOND,
    });
    hist.execute({
      type: 'placeClip',
      clipId: 'a1',
      assetId: 'orig-av',
      trackId: 'track-a1',
      timelineStartTicks: 0,
      durationTicks: 4 * TICKS_PER_SECOND,
      linkedClipId: 'v1',
    });
    hist.execute({
      type: 'swapClipAssetVariant',
      clipId: 'v1',
      targetAssetId: 'clean-v',
      upscaledAsset: cleanAsset,
      variant: { mode: 'inpaint-clean', assetId: 'clean-v', label: 'Cleaned' },
      sourceInTicks: 0,
    });
    const unlinked = hist.execute({ type: 'setClipLink', clipId: 'v1', linkedClipId: null });
    const vClip = unlinked.tracks.find((t) => t.id === 'track-v1')!.clips[0]!;
    const partner = findAlignedPartnerClip(unlinked.tracks, vClip, 'video');
    expect(partner?.id).toBe('a1');
  });
});
