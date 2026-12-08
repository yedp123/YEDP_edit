import { describe, expect, it } from 'vitest';
import { FPS_24, MediaAsset, TICKS_PER_SECOND, framesToTicks } from '../../src/contracts';
import {
  CommandHistory,
  createEmptyProject,
  deserializeProject,
  findClipLocation,
  serializeProject,
} from '../../src/systems/core';
import { projectNeedsCompositorPipe } from '../../src/systems/export-engine';
import { resolveLayerTransitionState } from '../../src/systems/viewer-compositor';

function makeAvAsset(id = 'av1'): MediaAsset {
  return {
    id,
    name: `${id}.mp4`,
    filePath: `C:/media/${id}.mp4`,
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

describe('Step 7D: Clip Fades, Expanded Transitions & Compositor Parity Routing', () => {
  it('sets frame-snapped clip fades with linked A/V sync, .yedp.json round-trip, and Undo/Redo', () => {
    const history = new CommandHistory(createEmptyProject({ projectName: 'FadesTest' }));
    const asset = makeAvAsset();
    history.execute({ type: 'importAsset', asset });

    const v1 = history.state.tracks.find((t) => t.name === 'VIDEO 01')!;
    history.execute({
      type: 'placeClipsBatch',
      targetTrackId: v1.id,
      startTicks: 0,
      items: [{ clipId: 'v-1', assetId: asset.id, durationTicks: 4 * TICKS_PER_SECOND, name: asset.name }],
    });

    const aId = findClipLocation(history.state, 'v-1')!.clip.linkedClipId!;
    const fadeTicks = framesToTicks(12, FPS_24);

    history.execute({
      type: 'setClipFades',
      clipId: 'v-1',
      fadeInTicks: fadeTicks,
      fadeOutTicks: fadeTicks * 2,
      updateLinked: true,
    });

    expect(findClipLocation(history.state, 'v-1')!.clip.fadeInTicks).toBe(fadeTicks);
    expect(findClipLocation(history.state, aId)!.clip.fadeOutTicks).toBe(fadeTicks * 2);

    const roundTripped = deserializeProject(serializeProject(history.state));
    expect(findClipLocation(roundTripped, 'v-1')!.clip.fadeInTicks).toBe(fadeTicks);
    expect(projectNeedsCompositorPipe(roundTripped)).toBe(true);

    history.undo();
    expect(findClipLocation(history.state, 'v-1')!.clip.fadeInTicks).toBeUndefined();
  });

  it('updates transition kind & duration and evaluates GPU transition state accurately', () => {
    const history = new CommandHistory(createEmptyProject({ projectName: 'TransitionsTest' }));
    const asset = makeAvAsset();
    history.execute({ type: 'importAsset', asset });

    const v1 = history.state.tracks.find((t) => t.name === 'VIDEO 01')!;
    history.execute({
      type: 'placeClipsBatch',
      targetTrackId: v1.id,
      startTicks: 0,
      items: [
        { clipId: 'c1', assetId: asset.id, durationTicks: 2 * TICKS_PER_SECOND, name: 'A' },
        { clipId: 'c2', assetId: asset.id, durationTicks: 2 * TICKS_PER_SECOND, name: 'B' },
      ],
    });
    history.execute({
      type: 'addTransition',
      transitionId: 'tr-1',
      trackId: v1.id,
      fromClipId: 'c1',
      toClipId: 'c2',
      kind: 'cross-dissolve',
      alignment: 'center-on-cut',
      durationTicks: framesToTicks(12, FPS_24),
    });

    history.execute({
      type: 'updateTransition',
      transitionId: 'tr-1',
      kind: 'wipe-left',
      durationTicks: framesToTicks(24, FPS_24),
    });

    const track = history.state.tracks.find((t) => t.id === v1.id)!;
    expect(track.transitions[0]!.kind).toBe('wipe-left');
    expect(track.transitions[0]!.durationTicks).toBe(framesToTicks(24, FPS_24));
    expect(projectNeedsCompositorPipe(history.state)).toBe(true);

    const c2 = findClipLocation(history.state, 'c2')!.clip;
    const st = resolveLayerTransitionState(
      c2,
      track.transitions,
      c2.timelineStartTicks + framesToTicks(12, FPS_24)
    );
    expect(st.transKindId).toBe(3); // wipe-left
    expect(st.isIncoming).toBe(true);
    expect(st.transProg).toBeCloseTo(0.5, 2);

    history.undo();
    expect(history.state.tracks.find((t) => t.id === v1.id)!.transitions[0]!.kind).toBe(
      'cross-dissolve'
    );
  });
});
