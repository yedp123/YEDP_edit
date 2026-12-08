import { describe, expect, it } from 'vitest';
import { FPS_24, MediaAsset, framesToTicks } from '../../src/contracts';
import {
  createEmptyProject,
  findClipLocation,
  reduceEditorCommand,
} from '../../src/systems/core';

function makeVideoAsset(id: string, totalFrames = 600): MediaAsset {
  return {
    id,
    name: `${id}.mp4`,
    filePath: `C:/media/${id}.mp4`,
    folderId: null,
    kind: 'video',
    durationTicks: framesToTicks(totalFrames, FPS_24),
    width: 1920,
    height: 1080,
    fps: FPS_24,
    hasVideo: true,
    hasAudio: true,
    audioChannels: 2,
    sampleRateHz: 48000,
    codec: 'h264',
    isVfr: false,
    fileSizeBytes: 5_000_000,
    isOffline: false,
    proxyPath: null,
    waveformPath: null,
    cleanedAudioPath: null,
  };
}

describe('Step 6C — Premiere Track Stacking, Hard-Edge Clamping, Markers & Transitions', () => {
  it('stacks video tracks top-down, prepends +Video, appends +Audio, and guards last track removal', () => {
    let s = createEmptyProject();
    expect(s.tracks.map((t) => t.name)).toEqual([
      'VIDEO 02',
      'VIDEO 01',
      'AUDIO 01',
      'AUDIO 02',
    ]);

    s = reduceEditorCommand(s, {
      type: 'addTrack',
      trackId: 'track-v3',
      name: 'VIDEO 03',
      kind: 'video',
    });
    s = reduceEditorCommand(s, {
      type: 'addTrack',
      trackId: 'track-a3',
      name: 'AUDIO 03',
      kind: 'audio',
    });

    expect(s.tracks.map((t) => t.name)).toEqual([
      'VIDEO 03',
      'VIDEO 02',
      'VIDEO 01',
      'AUDIO 01',
      'AUDIO 02',
      'AUDIO 03',
    ]);

    // Remove extra tracks down to 1 video + 1 audio, then verify last one cannot be removed
    s = reduceEditorCommand(s, { type: 'removeTrack', trackId: 'track-v3' });
    s = reduceEditorCommand(s, { type: 'removeTrack', trackId: 'track-v2' });
    s = reduceEditorCommand(s, { type: 'removeTrack', trackId: 'track-v1' }); // blocked
    expect(s.tracks.filter((t) => t.kind === 'video').map((t) => t.id)).toEqual(['track-v1']);

    s = reduceEditorCommand(s, { type: 'removeTrack', trackId: 'track-a3' });
    s = reduceEditorCommand(s, { type: 'removeTrack', trackId: 'track-a2' });
    s = reduceEditorCommand(s, { type: 'removeTrack', trackId: 'track-a1' }); // blocked
    expect(s.tracks.filter((t) => t.kind === 'audio').map((t) => t.id)).toEqual(['track-a1']);
  });

  it('clamps default moveClip/placeClip flush against neighbor edges and only overwrites when overwrite: true', () => {
    let s = createEmptyProject();
    const f = (n: number) => framesToTicks(n, FPS_24);
    s = reduceEditorCommand(s, { type: 'importAsset', asset: makeVideoAsset('v1') });

    // Place Clip A [0..100] and Clip B [120..220] (20f gap)
    s = reduceEditorCommand(s, {
      type: 'placeClip',
      clipId: 'clip-a',
      assetId: 'v1',
      trackId: 'track-v1',
      timelineStartTicks: 0,
      durationTicks: f(100),
    });
    s = reduceEditorCommand(s, {
      type: 'placeClip',
      clipId: 'clip-b',
      assetId: 'v1',
      trackId: 'track-v1',
      timelineStartTicks: f(120),
      durationTicks: f(100),
    });

    // Place Clip C (40f) at f(80) WITHOUT overwrite -> cannot fit in 20f gap, clamps flush after Clip B at f(220)
    s = reduceEditorCommand(s, {
      type: 'placeClip',
      clipId: 'clip-c',
      assetId: 'v1',
      trackId: 'track-v1',
      timelineStartTicks: f(80),
      durationTicks: f(40),
    });
    expect(findClipLocation(s, 'clip-a')!.clip.durationTicks).toBe(f(100));
    expect(findClipLocation(s, 'clip-b')!.clip.durationTicks).toBe(f(100));
    expect(findClipLocation(s, 'clip-c')!.clip.timelineStartTicks).toBe(f(220));

    // Move Clip C onto Clip B at f(150) WITHOUT overwrite -> clamps back to f(220)
    s = reduceEditorCommand(s, {
      type: 'moveClip',
      clipId: 'clip-c',
      timelineStartTicks: f(150),
    });
    expect(findClipLocation(s, 'clip-c')!.clip.timelineStartTicks).toBe(f(220));
    expect(findClipLocation(s, 'clip-b')!.clip.durationTicks).toBe(f(100));

    // Move Clip C onto Clip B at f(150) WITH overwrite: true -> splits Clip B cleanly
    s = reduceEditorCommand(s, {
      type: 'moveClip',
      clipId: 'clip-c',
      timelineStartTicks: f(150),
      overwrite: true,
    });
    expect(findClipLocation(s, 'clip-c')!.clip.timelineStartTicks).toBe(f(150));
    expect(findClipLocation(s, 'clip-b')!.clip.durationTicks).toBe(f(30));
  });

  it('supports moveMarker, renameMarker, and center-on-cut transitions + removeTransition', () => {
    let s = createEmptyProject();
    const f = (n: number) => framesToTicks(n, FPS_24);
    s = reduceEditorCommand(s, { type: 'importAsset', asset: makeVideoAsset('v1') });

    s = reduceEditorCommand(s, {
      type: 'addMarker',
      markerId: 'm1',
      positionTicks: f(24),
      label: 'Intro',
    });
    s = reduceEditorCommand(s, { type: 'moveMarker', markerId: 'm1', positionTicks: f(48) + 7 });
    expect(s.markers[0]?.positionTicks).toBe(f(48));
    s = reduceEditorCommand(s, { type: 'renameMarker', markerId: 'm1', label: 'Hook' });
    expect(s.markers[0]?.label).toBe('Hook');

    s = reduceEditorCommand(s, {
      type: 'placeClip',
      clipId: 'c1',
      assetId: 'v1',
      trackId: 'track-v1',
      timelineStartTicks: 0,
      durationTicks: f(48),
    });
    s = reduceEditorCommand(s, {
      type: 'placeClip',
      clipId: 'c2',
      assetId: 'v1',
      trackId: 'track-v1',
      timelineStartTicks: f(48),
      durationTicks: f(48),
    });
    s = reduceEditorCommand(s, {
      type: 'addTransition',
      transitionId: 'tr1',
      trackId: 'track-v1',
      fromClipId: 'c1',
      toClipId: 'c2',
      kind: 'cross-dissolve',
      alignment: 'center-on-cut',
      durationTicks: f(12),
    });

    const v1 = s.tracks.find((t) => t.id === 'track-v1')!;
    expect(v1.transitions).toHaveLength(1);
    expect(v1.transitions[0]?.alignment).toBe('center-on-cut');

    s = reduceEditorCommand(s, { type: 'removeTransition', transitionId: 'tr1' });
    expect(s.tracks.find((t) => t.id === 'track-v1')!.transitions).toHaveLength(0);
  });
});
