import { describe, expect, it } from 'vitest';
import { MediaAsset, TICKS_PER_SECOND } from '../../src/contracts';
import {
  CommandHistory,
  createEmptyProject,
  deserializeProject,
  reduceEditorCommand,
  serializeProject,
} from '../../src/systems/core';

function makeAsset(id: string, name: string, durationSec: number): MediaAsset {
  return {
    id,
    name,
    filePath: `C:/media/${name}`,
    folderId: null,
    kind: 'video',
    durationTicks: durationSec * TICKS_PER_SECOND,
    width: 1920,
    height: 1080,
    fps: { num: 24, den: 1 },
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

describe('Step 8C: Alternate Clip Takes, Slip Edit & Rolling Edit', () => {
  it('adds, switches, undoes, and serializes multi-take clips while preserving grade & keyframes', () => {
    const a1 = makeAsset('asset-a', 'takeA.mp4', 10);
    const a2 = makeAsset('asset-b', 'takeB.mp4', 10);
    let p = createEmptyProject({ projectName: 'TakesTest' });
    p = reduceEditorCommand(p, { type: 'importAsset', asset: a1 });
    p = reduceEditorCommand(p, { type: 'importAsset', asset: a2 });
    const v1 = p.tracks.find((t) => t.kind === 'video')!;
    const au1 = p.tracks.find((t) => t.kind === 'audio')!;

    p = reduceEditorCommand(p, {
      type: 'placeClip',
      clipId: 'v-clip',
      assetId: a1.id,
      trackId: v1.id,
      timelineStartTicks: 0,
      durationTicks: 4 * TICKS_PER_SECOND,
      sourceInTicks: 1 * TICKS_PER_SECOND,
      linkedClipId: 'a-clip',
    });
    p = reduceEditorCommand(p, {
      type: 'placeClip',
      clipId: 'a-clip',
      assetId: a1.id,
      trackId: au1.id,
      timelineStartTicks: 0,
      durationTicks: 4 * TICKS_PER_SECOND,
      sourceInTicks: 1 * TICKS_PER_SECOND,
      linkedClipId: 'v-clip',
    });
    p = reduceEditorCommand(p, {
      type: 'updateClipParams',
      clipId: 'v-clip',
      params: { grade: { exposure: 0.65, contrast: 18 } },
    });

    const history = new CommandHistory(p);
    history.execute({
      type: 'addClipTake',
      clipId: 'v-clip',
      assetId: a2.id,
      takeId: 'take-2',
    });

    let vClip = history.state.tracks.find((t) => t.id === v1.id)!.clips[0]!;
    let aClip = history.state.tracks.find((t) => t.id === au1.id)!.clips[0]!;
    expect(vClip.takes).toHaveLength(2);
    expect(vClip.activeTakeIndex).toBe(1);
    expect(vClip.assetId).toBe(a2.id);
    expect(aClip.assetId).toBe(a2.id);
    expect(vClip.params.grade.exposure).toBe(0.65);
    expect(vClip.durationTicks).toBe(4 * TICKS_PER_SECOND);

    // Switch back to v1, then Undo
    history.execute({ type: 'switchClipTake', clipId: 'v-clip', takeIndex: 0 });
    vClip = history.state.tracks.find((t) => t.id === v1.id)!.clips[0]!;
    expect(vClip.assetId).toBe(a1.id);
    expect(vClip.sourceInTicks).toBe(1 * TICKS_PER_SECOND);

    history.undo();
    vClip = history.state.tracks.find((t) => t.id === v1.id)!.clips[0]!;
    expect(vClip.assetId).toBe(a2.id);

    const roundTrip = deserializeProject(serializeProject(history.state));
    const rtClip = roundTrip.tracks.find((t) => t.id === v1.id)!.clips[0]!;
    expect(rtClip.takes).toHaveLength(2);
    expect(rtClip.activeTakeIndex).toBe(1);
  });

  it('clamps Slip Edit within [0 .. asset.durationTicks - sourceSpan] including 2x speed', () => {
    const asset = makeAsset('asset-s', 'slip.mp4', 10);
    let p = createEmptyProject({ projectName: 'SlipTest' });
    p = reduceEditorCommand(p, { type: 'importAsset', asset });
    const v1 = p.tracks.find((t) => t.kind === 'video')!;

    p = reduceEditorCommand(p, {
      type: 'placeClip',
      clipId: 'slip-1',
      assetId: asset.id,
      trackId: v1.id,
      timelineStartTicks: 0,
      durationTicks: 3 * TICKS_PER_SECOND,
      sourceInTicks: 1 * TICKS_PER_SECOND,
    });
    // setClipSpeed(2x) halves timeline duration to 1.5s (still 3s source span of 10s -> maxSourceIn = 7s)
    p = reduceEditorCommand(p, {
      type: 'setClipSpeed',
      clipId: 'slip-1',
      speed: 2,
    });
    const afterSpeed = p.tracks.find((t) => t.id === v1.id)!.clips[0]!;
    expect(afterSpeed.durationTicks).toBe(Math.round(1.5 * TICKS_PER_SECOND));

    const slippedTooFar = reduceEditorCommand(p, {
      type: 'slipClip',
      clipId: 'slip-1',
      newSourceInTicks: 9 * TICKS_PER_SECOND,
    });
    const cHigh = slippedTooFar.tracks.find((t) => t.id === v1.id)!.clips[0]!;
    expect(cHigh.sourceInTicks).toBe(7 * TICKS_PER_SECOND);
    expect(cHigh.timelineStartTicks).toBe(0);
    expect(cHigh.durationTicks).toBe(afterSpeed.durationTicks);

    const slippedNegative = reduceEditorCommand(slippedTooFar, {
      type: 'slipClip',
      clipId: 'slip-1',
      newSourceInTicks: -2 * TICKS_PER_SECOND,
    });
    expect(slippedNegative.tracks.find((t) => t.id === v1.id)!.clips[0]!.sourceInTicks).toBe(0);
  });

  it('rolls a shared cut seam across linked V+A with zero gap and zero downstream shift', () => {
    const asset = makeAsset('asset-r', 'roll.mp4', 12);
    let p = createEmptyProject({ projectName: 'RollTest' });
    p = reduceEditorCommand(p, { type: 'importAsset', asset });
    const v1 = p.tracks.find((t) => t.kind === 'video')!;
    const au1 = p.tracks.find((t) => t.kind === 'audio')!;

    // Clip A: [0..4s] from sourceIn 2s; Clip B: [4..8s] from sourceIn 3s; Clip C: [8..10s]
    p = reduceEditorCommand(p, {
      type: 'placeClip',
      clipId: 'va',
      assetId: asset.id,
      trackId: v1.id,
      timelineStartTicks: 0,
      durationTicks: 4 * TICKS_PER_SECOND,
      sourceInTicks: 2 * TICKS_PER_SECOND,
      linkedClipId: 'aa',
    });
    p = reduceEditorCommand(p, {
      type: 'placeClip',
      clipId: 'aa',
      assetId: asset.id,
      trackId: au1.id,
      timelineStartTicks: 0,
      durationTicks: 4 * TICKS_PER_SECOND,
      sourceInTicks: 2 * TICKS_PER_SECOND,
      linkedClipId: 'va',
    });
    p = reduceEditorCommand(p, {
      type: 'placeClip',
      clipId: 'vb',
      assetId: asset.id,
      trackId: v1.id,
      timelineStartTicks: 4 * TICKS_PER_SECOND,
      durationTicks: 4 * TICKS_PER_SECOND,
      sourceInTicks: 3 * TICKS_PER_SECOND,
      linkedClipId: 'ab',
    });
    p = reduceEditorCommand(p, {
      type: 'placeClip',
      clipId: 'ab',
      assetId: asset.id,
      trackId: au1.id,
      timelineStartTicks: 4 * TICKS_PER_SECOND,
      durationTicks: 4 * TICKS_PER_SECOND,
      sourceInTicks: 3 * TICKS_PER_SECOND,
      linkedClipId: 'vb',
    });
    p = reduceEditorCommand(p, {
      type: 'placeClip',
      clipId: 'vc',
      assetId: asset.id,
      trackId: v1.id,
      timelineStartTicks: 8 * TICKS_PER_SECOND,
      durationTicks: 2 * TICKS_PER_SECOND,
      sourceInTicks: 0,
    });

    // Roll cut from 4s -> 5s
    const rolled = reduceEditorCommand(p, {
      type: 'rollEdit',
      leftClipId: 'va',
      rightClipId: 'vb',
      newCutTicks: 5 * TICKS_PER_SECOND,
      rollLinked: true,
    });

    const vClips = rolled.tracks.find((t) => t.id === v1.id)!.clips;
    const aClips = rolled.tracks.find((t) => t.id === au1.id)!.clips;

    expect(vClips[0]!.durationTicks).toBe(5 * TICKS_PER_SECOND);
    expect(vClips[1]!.timelineStartTicks).toBe(5 * TICKS_PER_SECOND);
    expect(vClips[1]!.durationTicks).toBe(3 * TICKS_PER_SECOND);
    expect(vClips[1]!.sourceInTicks).toBe(4 * TICKS_PER_SECOND);
    // Linked audio rolled identically
    expect(aClips[0]!.durationTicks).toBe(5 * TICKS_PER_SECOND);
    expect(aClips[1]!.timelineStartTicks).toBe(5 * TICKS_PER_SECOND);
    expect(aClips[1]!.durationTicks).toBe(3 * TICKS_PER_SECOND);
    // Downstream Clip C untouched
    expect(vClips[2]!.timelineStartTicks).toBe(8 * TICKS_PER_SECOND);
  });
});
