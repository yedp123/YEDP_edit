import { describe, expect, it } from 'vitest';
import { FPS_24, MediaAsset, framesToTicks } from '../../src/contracts';
import { CommandHistory, createEmptyProject } from '../../src/systems/core';
import { collectSnapTargets } from '../../src/systems/timeline-ui/timelineGeometry';

function makeAsset(id: string): MediaAsset {
  return {
    id,
    name: `${id}.mp4`,
    filePath: `C:/media/${id}.mp4`,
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
    fileSizeBytes: 1024,
    isOffline: false,
    proxyPath: null,
    waveformPath: null,
    cleanedAudioPath: null,
  };
}

describe('Step 9A: Multi-Clip (Video + Audio) Group Move', () => {
  it('moves selected Video + Audio clips in lockstep and reverses in 1 Undo step', () => {
    const tpf = framesToTicks(1, FPS_24);
    const history = new CommandHistory(createEmptyProject({ projectName: 'GroupMove' }));
    history.execute({ type: 'importAsset', asset: makeAsset('a1') });
    history.execute({
      type: 'placeClip',
      clipId: 'v1',
      assetId: 'a1',
      trackId: 'track-v1',
      timelineStartTicks: tpf * 20,
      durationTicks: tpf * 24,
    });
    history.execute({
      type: 'placeClip',
      clipId: 'a1-clip',
      assetId: 'a1',
      trackId: 'track-a1',
      timelineStartTicks: tpf * 25,
      durationTicks: tpf * 24,
    });

    const before = history.state;
    history.execute({
      type: 'moveClips',
      clipIds: ['v1', 'a1-clip'],
      deltaTicks: tpf * 15,
    });

    const v1 = history.state.tracks.find((t) => t.id === 'track-v1')!.clips[0]!;
    const a1 = history.state.tracks.find((t) => t.id === 'track-a1')!.clips[0]!;
    expect(v1.timelineStartTicks).toBe(tpf * 35);
    expect(a1.timelineStartTicks).toBe(tpf * 40);
    expect(a1.timelineStartTicks - v1.timelineStartTicks).toBe(tpf * 5);

    history.undo();
    expect(history.state).toEqual(before);
  });

  it('rigid-body clamps at 0 and against static obstacles on either Video or Audio track with zero A/V drift', () => {
    const tpf = framesToTicks(1, FPS_24);
    const history = new CommandHistory(createEmptyProject({ projectName: 'RigidClamp' }));
    history.execute({ type: 'importAsset', asset: makeAsset('a1') });

    // Moving pair: v-mov at [40..64], a-mov at [40..64]
    history.execute({
      type: 'placeClip',
      clipId: 'v-mov',
      assetId: 'a1',
      trackId: 'track-v1',
      timelineStartTicks: tpf * 40,
      durationTicks: tpf * 24,
    });
    history.execute({
      type: 'placeClip',
      clipId: 'a-mov',
      assetId: 'a1',
      trackId: 'track-a1',
      timelineStartTicks: tpf * 40,
      durationTicks: tpf * 24,
    });
    // Static audio obstacle at [10..30]
    history.execute({
      type: 'placeClip',
      clipId: 'a-obs',
      assetId: 'a1',
      trackId: 'track-a1',
      timelineStartTicks: tpf * 10,
      durationTicks: tpf * 20,
    });

    // Try dragging left by -25 frames (would put a-mov at 15, overlapping [10..30]!)
    history.execute({
      type: 'moveClips',
      clipIds: ['v-mov', 'a-mov'],
      deltaTicks: -tpf * 25,
    });

    const vMov = history.state.tracks.find((t) => t.id === 'track-v1')!.clips.find((c) => c.id === 'v-mov')!;
    const aMov = history.state.tracks.find((t) => t.id === 'track-a1')!.clips.find((c) => c.id === 'a-mov')!;
    // Both must stop flush at frame 30 (delta = -10 frames), preserving exact 0-tick sync
    expect(aMov.timelineStartTicks).toBe(tpf * 30);
    expect(vMov.timelineStartTicks).toBe(tpf * 30);

    // Try dragging far left past 0 (to -100 frames); a-mov can jump left of [10..30] or clamp to 0?
    // Wait: at -40 frames, a-mov is [0..24] which overlaps [10..30]! So rigid clamp keeps it flush at 30.
    // Let's also verify floor at 0 when no obstacle is in the way:
    history.execute({ type: 'deleteClip', clipId: 'a-obs' });
    history.execute({
      type: 'moveClips',
      clipIds: ['v-mov', 'a-mov'],
      deltaTicks: -tpf * 50,
    });
    const vFloor = history.state.tracks.find((t) => t.id === 'track-v1')!.clips[0]!;
    const aFloor = history.state.tracks.find((t) => t.id === 'track-a1')!.clips[0]!;
    expect(vFloor.timelineStartTicks).toBe(0);
    expect(aFloor.timelineStartTicks).toBe(0);
  });

  it('shifts tracks vertically within matching TrackKind and preserves co-moving transitions', () => {
    const tpf = framesToTicks(1, FPS_24);
    const history = new CommandHistory(createEmptyProject({ projectName: 'TrackShift' }));
    history.execute({ type: 'addTrack', trackId: 'track-v2', name: 'VIDEO 02', kind: 'video' });
    history.execute({ type: 'addTrack', trackId: 'track-a2', name: 'AUDIO 02', kind: 'audio' });
    history.execute({ type: 'importAsset', asset: makeAsset('a1') });

    history.execute({
      type: 'placeClip',
      clipId: 'v1',
      assetId: 'a1',
      trackId: 'track-v1',
      timelineStartTicks: 0,
      durationTicks: tpf * 24,
    });
    history.execute({
      type: 'placeClip',
      clipId: 'v2',
      assetId: 'a1',
      trackId: 'track-v1',
      timelineStartTicks: tpf * 24,
      durationTicks: tpf * 24,
    });
    history.execute({
      type: 'placeClip',
      clipId: 'a1-clip',
      assetId: 'a1',
      trackId: 'track-a1',
      timelineStartTicks: 0,
      durationTicks: tpf * 24,
    });
    history.execute({
      type: 'addTransition',
      transitionId: 'tr-1',
      trackId: 'track-v1',
      fromClipId: 'v1',
      toClipId: 'v2',
      kind: 'cross-dissolve',
      durationTicks: tpf * 6,
    });

    // Move v1+v2 from V1 -> V2 (videoTrackDelta = -1 since V2 is above V1) and a1-clip A1 -> A2 (+1)
    history.execute({
      type: 'moveClips',
      clipIds: ['v1', 'v2', 'a1-clip'],
      deltaTicks: tpf * 12,
      videoTrackDelta: -1,
      audioTrackDelta: 1,
    });

    const v1Track = history.state.tracks.find((t) => t.id === 'track-v1')!;
    const v2Track = history.state.tracks.find((t) => t.id === 'track-v2')!;
    const a2Track = history.state.tracks.find((t) => t.id === 'track-a2')!;
    expect(v1Track.clips.length).toBe(0);
    expect(v1Track.transitions.length).toBe(0);
    expect(v2Track.clips.map((c) => c.id)).toEqual(['v1', 'v2']);
    expect(v2Track.transitions.length).toBe(1);
    expect(v2Track.transitions[0]!.trackId).toBe('track-v2');
    expect(a2Track.clips.map((c) => c.id)).toEqual(['a1-clip']);
    expect(a2Track.clips[0]!.timelineStartTicks).toBe(tpf * 12);
  });

  it('supports Alt overwrite across both video and audio tracks and excludes group from snap targets', () => {
    const tpf = framesToTicks(1, FPS_24);
    const history = new CommandHistory(createEmptyProject({ projectName: 'GroupOverwrite' }));
    history.execute({ type: 'importAsset', asset: makeAsset('a1') });

    history.execute({
      type: 'placeClip',
      clipId: 'v-mov',
      assetId: 'a1',
      trackId: 'track-v1',
      timelineStartTicks: 0,
      durationTicks: tpf * 20,
    });
    history.execute({
      type: 'placeClip',
      clipId: 'a-mov',
      assetId: 'a1',
      trackId: 'track-a1',
      timelineStartTicks: 0,
      durationTicks: tpf * 20,
    });
    history.execute({
      type: 'placeClip',
      clipId: 'v-static',
      assetId: 'a1',
      trackId: 'track-v1',
      timelineStartTicks: tpf * 30,
      durationTicks: tpf * 40,
    });

    const snapTargets = collectSnapTargets(
      history.state.tracks,
      new Set(['v-mov', 'a-mov']),
      tpf * 100
    );
    expect(snapTargets).not.toContain(tpf * 20);
    expect(snapTargets).toContain(tpf * 30);
    expect(snapTargets).toContain(tpf * 70);

    history.execute({
      type: 'moveClips',
      clipIds: ['v-mov', 'a-mov'],
      deltaTicks: tpf * 30,
      overwrite: true,
    });
    const vClips = history.state.tracks.find((t) => t.id === 'track-v1')!.clips;
    expect(vClips.map((c) => c.id)).toEqual(['v-mov', 'v-static']);
    expect(vClips[0]!.timelineStartTicks).toBe(tpf * 30);
    expect(vClips[1]!.timelineStartTicks).toBe(tpf * 50);
    expect(vClips[1]!.durationTicks).toBe(tpf * 20);
  });
});
