import { describe, expect, it } from 'vitest';
import {
  DEFAULT_TRACK_HEIGHT_PX,
  FPS_24,
  MAX_TRACK_HEIGHT_PX,
  MIN_TRACK_HEIGHT_PX,
  MediaAsset,
  TICKS_PER_SECOND,
  framesToTicks,
} from '../../src/contracts';
import {
  CommandHistory,
  createEmptyProject,
  deserializeProject,
  serializeProject,
} from '../../src/systems/core';

function makeAsset(id: string, kind: 'video' | 'audio' = 'video'): MediaAsset {
  return {
    id,
    name: `${id}.${kind === 'video' ? 'mp4' : 'wav'}`,
    filePath: `C:/media/${id}.${kind === 'video' ? 'mp4' : 'wav'}`,
    folderId: null,
    kind,
    durationTicks: 10 * TICKS_PER_SECOND,
    width: kind === 'video' ? 1920 : 0,
    height: kind === 'video' ? 1080 : 0,
    fps: kind === 'video' ? FPS_24 : null,
    hasVideo: kind === 'video',
    hasAudio: true,
    audioChannels: 2,
    sampleRateHz: 48000,
    codec: kind === 'video' ? 'h264' : 'pcm_s16le',
    isVfr: false,
    fileSizeBytes: 1024,
    isOffline: false,
    proxyPath: null,
    waveformPath: null,
    cleanedAudioPath: null,
  };
}

describe('Step 7A Core: setTrackHeight & removeAssets', () => {
  it('clamps track heightPx, supports Undo/Redo, and round-trips .yedp.json', () => {
    const history = new CommandHistory(createEmptyProject({ projectName: 'TrackHeightTest' }));
    const audioTrack = history.state.tracks.find((t) => t.kind === 'audio')!;
    expect(audioTrack.heightPx).toBeUndefined();

    history.execute({ type: 'setTrackHeight', trackId: audioTrack.id, heightPx: 112.4 });
    expect(history.state.tracks.find((t) => t.id === audioTrack.id)?.heightPx).toBe(112);

    history.execute({ type: 'setTrackHeight', trackId: audioTrack.id, heightPx: 10 });
    expect(history.state.tracks.find((t) => t.id === audioTrack.id)?.heightPx).toBe(
      MIN_TRACK_HEIGHT_PX
    );

    history.execute({ type: 'setTrackHeight', trackId: audioTrack.id, heightPx: 500 });
    expect(history.state.tracks.find((t) => t.id === audioTrack.id)?.heightPx).toBe(
      MAX_TRACK_HEIGHT_PX
    );

    const roundTripped = deserializeProject(serializeProject(history.state));
    expect(roundTripped.tracks.find((t) => t.id === audioTrack.id)?.heightPx).toBe(
      MAX_TRACK_HEIGHT_PX
    );

    history.undo();
    history.undo();
    history.undo();
    expect(
      history.state.tracks.find((t) => t.id === audioTrack.id)?.heightPx ?? DEFAULT_TRACK_HEIGHT_PX
    ).toBe(DEFAULT_TRACK_HEIGHT_PX);
  });

  it('removes multiple assets, cleans up timeline clips/transitions, and restores via Undo', () => {
    const history = new CommandHistory(createEmptyProject({ projectName: 'RemoveAssetsTest' }));
    const a1 = makeAsset('a1', 'video');
    const a2 = makeAsset('a2', 'video');
    const a3 = makeAsset('a3', 'audio');

    history.execute({ type: 'importAsset', asset: a1 });
    history.execute({ type: 'importAsset', asset: a2 });
    history.execute({ type: 'importAsset', asset: a3 });

    const v1 = history.state.tracks.find((t) => t.name === 'VIDEO 01')!;
    const aTrack1 = history.state.tracks.find((t) => t.name === 'AUDIO 01')!;

    history.execute({
      type: 'placeClipsBatch',
      targetTrackId: v1.id,
      startTicks: 0,
      items: [
        { clipId: 'c1', assetId: a1.id, durationTicks: framesToTicks(48, FPS_24), name: a1.name },
        { clipId: 'c2', assetId: a2.id, durationTicks: framesToTicks(48, FPS_24), name: a2.name },
      ],
    });
    history.execute({
      type: 'addTransition',
      transitionId: 'tr-1',
      trackId: v1.id,
      fromClipId: 'c1',
      toClipId: 'c2',
      kind: 'cross-dissolve',
      durationTicks: framesToTicks(12, FPS_24),
    });
    history.execute({
      type: 'placeClip',
      clipId: 'c-keep',
      assetId: a3.id,
      trackId: aTrack1.id,
      timelineStartTicks: framesToTicks(120, FPS_24),
    });

    const beforeRemoveJson = serializeProject(history.state);

    history.execute({ type: 'removeAssets', assetIds: [a1.id, a2.id] });

    expect(history.state.assets.map((a) => a.id)).toEqual([a3.id]);
    const v1After = history.state.tracks.find((t) => t.id === v1.id)!;
    const a1After = history.state.tracks.find((t) => t.id === aTrack1.id)!;
    expect(v1After.clips).toHaveLength(0);
    expect(v1After.transitions).toHaveLength(0);
    expect(a1After.clips.map((c) => c.id)).toEqual(['c-keep']);

    history.undo();
    expect(serializeProject(history.state)).toBe(beforeRemoveJson);

    history.redo();
    expect(history.state.assets.map((a) => a.id)).toEqual([a3.id]);
    expect(history.state.tracks.find((t) => t.id === v1.id)!.clips).toHaveLength(0);
  });
});
