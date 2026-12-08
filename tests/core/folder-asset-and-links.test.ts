import { describe, expect, it } from 'vitest';
import {
  DEFAULT_GRADE,
  FPS_24,
  MediaAsset,
  RationalFps,
  framesToTicks,
} from '../../src/contracts';
import {
  createEmptyProject,
  findClipLocation,
  reduceEditorCommand,
} from '../../src/systems/core';

function makeVideoAsset(id: string, fps: RationalFps, totalFrames: number): MediaAsset {
  return {
    id,
    name: `${id}.mp4`,
    filePath: `C:/media/${id}.mp4`,
    folderId: null,
    kind: 'video',
    durationTicks: framesToTicks(totalFrames, fps),
    width: 1920,
    height: 1080,
    fps,
    hasVideo: true,
    hasAudio: true,
    audioChannels: 2,
    sampleRateHz: 48000,
    codec: 'h264',
    isVfr: false,
    fileSizeBytes: 10_000_000,
    isOffline: false,
    proxyPath: null,
    waveformPath: null,
    cleanedAudioPath: null,
  };
}

function makeAudioAsset(id: string, fps: RationalFps, totalFrames: number): MediaAsset {
  return {
    ...makeVideoAsset(id, fps, totalFrames),
    name: `${id}.wav`,
    filePath: `C:/media/${id}.wav`,
    kind: 'audio',
    width: 0,
    height: 0,
    fps: null,
    hasVideo: false,
    hasAudio: true,
    codec: 'pcm_s16le',
  };
}

describe('Pure Data Core — Folder/Asset CRUD, Linked A/V Edits, Transitions, Markers & Params', () => {
  it('handles folder CRUD, asset relinking/deletion, linked A/V edits, transitions, markers, and clip params', () => {
    let s = createEmptyProject();
    const f = (n: number) => framesToTicks(n, FPS_24);

    // Folder CRUD with nested child
    s = reduceEditorCommand(s, { type: 'createFolder', folderId: 'f-root', name: 'Raw' });
    s = reduceEditorCommand(s, {
      type: 'createFolder',
      folderId: 'f-sub',
      name: 'Scene 1',
      parentId: 'f-root',
    });
    s = reduceEditorCommand(s, { type: 'renameFolder', folderId: 'f-sub', name: 'Scene 01' });
    expect(s.folders).toHaveLength(2);
    expect(s.folders[1]?.name).toBe('Scene 01');

    // Import & organize assets
    s = reduceEditorCommand(s, {
      type: 'importAsset',
      asset: { ...makeVideoAsset('v-shot', FPS_24, 300), folderId: 'f-sub', isOffline: true },
    });
    s = reduceEditorCommand(s, {
      type: 'importAsset',
      asset: makeAudioAsset('a-voice', FPS_24, 300),
    });
    s = reduceEditorCommand(s, { type: 'renameAsset', assetId: 'v-shot', name: 'Hero_01.mp4' });
    s = reduceEditorCommand(s, {
      type: 'relinkAsset',
      assetId: 'v-shot',
      filePath: 'D:/Relinked/Hero_01.mp4',
      isOffline: false,
    });
    expect(s.assets[0]?.isOffline).toBe(false);
    expect(s.assets[0]?.filePath).toBe('D:/Relinked/Hero_01.mp4');

    // Deleting parent folder cascades subfolder and preserves assets at root
    s = reduceEditorCommand(s, { type: 'deleteFolder', folderId: 'f-root' });
    expect(s.folders).toHaveLength(0);
    expect(s.assets[0]?.folderId).toBeNull();

    // Place linked Video + Audio clips, split, move, add transition + marker + params
    s = reduceEditorCommand(s, {
      type: 'placeClip',
      clipId: 'vid-1',
      assetId: 'v-shot',
      trackId: 'track-v1',
      timelineStartTicks: 0,
      durationTicks: f(120),
    });
    s = reduceEditorCommand(s, {
      type: 'placeClip',
      clipId: 'aud-1',
      assetId: 'a-voice',
      trackId: 'track-a1',
      timelineStartTicks: 0,
      durationTicks: f(120),
      linkedClipId: 'vid-1',
    });
    expect(findClipLocation(s, 'vid-1')!.clip.linkedClipId).toBe('aud-1');
    expect(findClipLocation(s, 'aud-1')!.clip.linkedClipId).toBe('vid-1');

    // Linked split creates two symmetrically linked pairs
    s = reduceEditorCommand(s, {
      type: 'splitClip',
      clipId: 'vid-1',
      splitAtTicks: f(60),
      rightClipId: 'vid-2',
      linkedRightClipId: 'aud-2',
    });
    expect(findClipLocation(s, 'vid-2')!.clip.linkedClipId).toBe('aud-2');
    expect(findClipLocation(s, 'aud-2')!.clip.linkedClipId).toBe('vid-2');

    // Add transition across the cut & add marker & update grade/composition/audio params
    s = reduceEditorCommand(s, {
      type: 'addTransition',
      transitionId: 'tr-1',
      trackId: 'track-v1',
      fromClipId: 'vid-1',
      toClipId: 'vid-2',
      kind: 'cross-dissolve',
      durationTicks: f(12),
    });
    expect(s.tracks.find((t) => t.id === 'track-v1')?.transitions).toHaveLength(1);

    s = reduceEditorCommand(s, {
      type: 'addMarker',
      markerId: 'mk-1',
      positionTicks: f(60),
      label: 'Beat Cut',
    });
    expect(s.markers).toHaveLength(1);

    s = reduceEditorCommand(s, {
      type: 'updateClipParams',
      clipId: 'vid-2',
      params: {
        opacity: 85,
        blendMode: 'screen',
        transform: { scaleX: 120, scaleY: 120, rotationDeg: -3 },
        mask: { shape: 'ellipse', feather: 25 },
        audio: { volumeDb: -3, noiseReductionEnabled: true },
        grade: { exposure: 0.45, contrast: 15, strength: 75 },
      },
    });
    const updatedVid2 = findClipLocation(s, 'vid-2')!.clip;
    expect(updatedVid2.params.opacity).toBe(85);
    expect(updatedVid2.params.blendMode).toBe('screen');
    expect(updatedVid2.params.transform.scaleX).toBe(120);
    expect(updatedVid2.params.mask.shape).toBe('ellipse');
    expect(updatedVid2.params.audio.noiseReductionEnabled).toBe(true);
    expect(updatedVid2.params.grade).toEqual({
      ...DEFAULT_GRADE,
      exposure: 0.45,
      contrast: 15,
      strength: 75,
    });

    // Moving vid-2 away from vid-1 moves linked aud-2 in lockstep and prunes invalid cut transition
    s = reduceEditorCommand(s, {
      type: 'moveClip',
      clipId: 'vid-2',
      timelineStartTicks: f(90),
    });
    expect(findClipLocation(s, 'vid-2')!.clip.timelineStartTicks).toBe(f(90));
    expect(findClipLocation(s, 'aud-2')!.clip.timelineStartTicks).toBe(f(90));
    expect(s.tracks[0]?.transitions).toHaveLength(0);

    // Non-ripple deleteClip removes linked clips together cleanly
    s = reduceEditorCommand(s, { type: 'deleteClip', clipId: 'vid-2' });
    expect(findClipLocation(s, 'vid-2')).toBeNull();
    expect(findClipLocation(s, 'aud-2')).toBeNull();

    // Unlink and delete asset cleans up clips cleanly
    s = reduceEditorCommand(s, { type: 'setClipLink', clipId: 'vid-1', linkedClipId: null });
    expect(findClipLocation(s, 'aud-1')!.clip.linkedClipId).toBeNull();
    s = reduceEditorCommand(s, { type: 'deleteAsset', assetId: 'v-shot' });
    expect(s.tracks[0]?.clips).toHaveLength(0);
    expect(findClipLocation(s, 'aud-1')!.clip.linkedClipId).toBeNull();
  });
});
