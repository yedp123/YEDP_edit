import { describe, expect, it } from 'vitest';
import { FPS_24, MediaAsset, framesToTicks } from '../../src/contracts';
import {
  CommandHistory,
  ProjectSerializationError,
  createEmptyProject,
  deserializeProject,
  findClipLocation,
  serializeProject,
} from '../../src/systems/core';

function sampleAsset(id: string): MediaAsset {
  return {
    id,
    name: `${id}.mp4`,
    filePath: `E:/Shots/${id}.mp4`,
    folderId: 'folder-shots',
    kind: 'video',
    durationTicks: framesToTicks(480, FPS_24),
    width: 1920,
    height: 1080,
    fps: FPS_24,
    hasVideo: true,
    hasAudio: true,
    audioChannels: 2,
    sampleRateHz: 48000,
    codec: 'h264',
    isVfr: false,
    fileSizeBytes: 24_000_000,
    isOffline: false,
    proxyPath: 'E:/Project/.yedp-cache/proxies/a1.mp4',
    waveformPath: 'E:/Project/.yedp-cache/waveforms/a1.peaks.json',
    cleanedAudioPath: null,
  };
}

describe('CommandHistory (Undo/Redo, Coalesced Slider Transactions & Dirty Tracking)', () => {
  it('restores bit-identical ProjectState across multi-step Undo -> Redo cycles', () => {
    const initial = createEmptyProject({ createDefaultFolders: true });
    const history = new CommandHistory(initial);
    expect(history.isDirty).toBe(false);

    const f = (n: number) => framesToTicks(n, FPS_24);

    history.execute({ type: 'importAsset', asset: sampleAsset('shot-01') });
    history.execute({
      type: 'placeClip',
      clipId: 'clip-1',
      assetId: 'shot-01',
      trackId: 'track-v1',
      timelineStartTicks: 0,
      durationTicks: f(240),
    });
    history.execute({
      type: 'splitClip',
      clipId: 'clip-1',
      splitAtTicks: f(100),
      rightClipId: 'clip-2',
    });
    history.execute({
      type: 'addTransition',
      transitionId: 'tr-cut',
      trackId: 'track-v1',
      fromClipId: 'clip-1',
      toClipId: 'clip-2',
      kind: 'cross-dissolve',
      durationTicks: f(12),
    });
    history.execute({
      type: 'addMarker',
      markerId: 'm-1',
      positionTicks: f(100),
      label: 'Hero Reveal',
    });

    const peakJson = JSON.stringify(history.state);
    expect(history.undoCount).toBe(5);
    expect(history.isDirty).toBe(true);

    // Undo all 5 steps back to initial state
    while (history.canUndo) {
      history.undo();
    }
    expect(JSON.stringify(history.state)).toBe(JSON.stringify(initial));
    expect(history.isDirty).toBe(false);
    expect(history.redoCount).toBe(5);

    // Redo all 5 steps and verify bit-identical JSON restoration
    while (history.canRedo) {
      history.redo();
    }
    expect(JSON.stringify(history.state)).toBe(peakJson);
    expect(history.isDirty).toBe(true);

    // Saving clears isDirty; undoing 1 step marks dirty again; redoing back to saved clears isDirty
    history.markSaved();
    expect(history.isDirty).toBe(false);
    history.undo();
    expect(history.isDirty).toBe(true);
    history.redo();
    expect(history.isDirty).toBe(false);
  });

  it('coalesces 100 intermediate slider drag previews into a SINGLE Undo history entry', () => {
    const history = new CommandHistory(createEmptyProject({ createDefaultFolders: true }));
    history.execute({ type: 'importAsset', asset: sampleAsset('shot-01') });
    history.execute({
      type: 'placeClip',
      clipId: 'clip-1',
      assetId: 'shot-01',
      trackId: 'track-v1',
      timelineStartTicks: 0,
    });
    const baseUndoCount = history.undoCount;

    history.beginTransaction();
    for (let step = 1; step <= 100; step++) {
      const exposure = Number(((step / 100) * 1.5).toFixed(4));
      history.previewCommand({
        type: 'updateClipParams',
        clipId: 'clip-1',
        params: { grade: { exposure, strength: step } },
      });
      expect(findClipLocation(history.state, 'clip-1')!.clip.params.grade.exposure).toBe(exposure);
    }
    history.commitTransaction();

    // Only 1 undo entry added despite 100 drag frames!
    expect(history.undoCount).toBe(baseUndoCount + 1);
    expect(findClipLocation(history.state, 'clip-1')!.clip.params.grade.exposure).toBe(1.5);

    // One Ctrl+Z jumps straight from 1.5 -> 0
    history.undo();
    expect(findClipLocation(history.state, 'clip-1')!.clip.params.grade.exposure).toBe(0);
    expect(findClipLocation(history.state, 'clip-1')!.clip.params.grade.strength).toBe(100);

    // One Ctrl+Y jumps straight from 0 -> 1.5
    history.redo();
    expect(findClipLocation(history.state, 'clip-1')!.clip.params.grade.exposure).toBe(1.5);
    expect(findClipLocation(history.state, 'clip-1')!.clip.params.grade.strength).toBe(100);

    // Cancelled drag leaves zero history footprint
    const countBeforeCancel = history.undoCount;
    history.beginTransaction();
    history.previewCommand({
      type: 'updateClipParams',
      clipId: 'clip-1',
      params: { transform: { scaleX: 180, scaleY: 180 } },
    });
    expect(findClipLocation(history.state, 'clip-1')!.clip.params.transform.scaleX).toBe(180);
    history.cancelTransaction();
    expect(findClipLocation(history.state, 'clip-1')!.clip.params.transform.scaleX).toBe(100);
    expect(history.undoCount).toBe(countBeforeCancel);
  });
});

describe('.yedp.json Versioned Serializer & Validator', () => {
  it('round-trips complex ProjectState to .yedp.json and back losslessly', () => {
    const history = new CommandHistory(
      createEmptyProject({
        projectId: 'proj-ep01',
        projectName: 'Dat AI Gal - Ep 01',
        createdAtIso: '2026-11-30T12:00:00.000Z',
        createDefaultFolders: true,
      })
    );
    const f = (n: number) => framesToTicks(n, FPS_24);

    history.execute({ type: 'importAsset', asset: sampleAsset('shot-a') });
    history.execute({
      type: 'placeClip',
      clipId: 'v-clip-1',
      assetId: 'shot-a',
      trackId: 'track-v1',
      timelineStartTicks: 0,
      durationTicks: f(150),
      params: {
        opacity: 92,
        blendMode: 'overlay',
        transform: { positionX: 24, positionY: -12, scaleX: 110, scaleY: 110, rotationDeg: 2.5 },
        crop: { left: 5, top: 0, right: 5, bottom: 0 },
        mask: { shape: 'rectangle', feather: 18, invert: false },
        audio: { volumeDb: -1.5, voicePresence: 40, normalizeVoiceEnabled: true },
        grade: { exposure: -0.25, temperature: 18, shadowTint: -8, strength: 82 },
        shotMatch: { referenceAssetId: 'shot-a', referenceClipId: 'v-clip-1', matchScore: 96.4 },
      },
    });
    history.execute({
      type: 'addMarker',
      markerId: 'mk-intro',
      positionTicks: f(48),
      label: 'Dialogue In',
      color: '#38bdf8',
    });

    const json = serializeProject(history.state);
    const reloaded = deserializeProject(json);

    expect(reloaded).toEqual(history.state);
    expect(serializeProject(reloaded)).toBe(json);
  });

  it('rejects corrupt JSON, wrong schema versions, float ticks, and overlapping clips', () => {
    expect(() => deserializeProject('{broken json')).toThrow(ProjectSerializationError);

    const base = createEmptyProject();
    expect(() =>
      deserializeProject(JSON.stringify({ ...base, schemaVersion: 999 }))
    ).toThrow(ProjectSerializationError);

    // Float durationTicks must fail validation
    const badFloatAsset = {
      ...base,
      assets: [{ ...sampleAsset('bad'), folderId: null, durationTicks: 12.345 }],
    };
    expect(() => deserializeProject(JSON.stringify(badFloatAsset))).toThrow(
      ProjectSerializationError
    );

    // Overlapping clips on a single track must fail validation
    const f = (n: number) => framesToTicks(n, FPS_24);
    const history = new CommandHistory(createEmptyProject({ createDefaultFolders: true }));
    history.execute({ type: 'importAsset', asset: sampleAsset('shot-a') });
    history.execute({
      type: 'placeClip',
      clipId: 'c1',
      assetId: 'shot-a',
      trackId: 'track-v1',
      timelineStartTicks: 0,
      durationTicks: f(100),
    });
    history.execute({
      type: 'placeClip',
      clipId: 'c2',
      assetId: 'shot-a',
      trackId: 'track-v1',
      timelineStartTicks: f(100),
      durationTicks: f(100),
    });
    const rawCorrupted = JSON.parse(serializeProject(history.state));
    const v1Track = rawCorrupted.tracks.find((t: { id: string }) => t.id === 'track-v1');
    v1Track.clips[1].timelineStartTicks = f(50); // force illegal overlap
    expect(() => deserializeProject(JSON.stringify(rawCorrupted))).toThrow(
      ProjectSerializationError
    );
  });

  it('supports backward-compatible sequence.backgroundColor serialization and validation', () => {
    const base = createEmptyProject();
    // Simulate legacy .yedp.json without sequence.backgroundColor
    const legacyRaw = JSON.parse(serializeProject(base));
    delete legacyRaw.sequence.backgroundColor;

    const legacyLoaded = deserializeProject(JSON.stringify(legacyRaw));
    expect(legacyLoaded.sequence.width).toBe(1920);
    expect(legacyLoaded.sequence.backgroundColor).toBeUndefined();

    // Updating sequence settings sets backgroundColor and round-trips cleanly
    const history = new CommandHistory(legacyLoaded);
    history.execute({
      type: 'updateSequenceSettings',
      sequence: { width: 1080, height: 1920, backgroundColor: '#1a2b3c' },
    });
    const roundTripped = deserializeProject(serializeProject(history.state));
    expect(roundTripped.sequence.width).toBe(1080);
    expect(roundTripped.sequence.height).toBe(1920);
    expect(roundTripped.sequence.backgroundColor).toBe('#1a2b3c');

    // Invalid hex color must be rejected
    const badColor = JSON.parse(serializeProject(roundTripped));
    badColor.sequence.backgroundColor = 'not-a-hex';
    expect(() => deserializeProject(JSON.stringify(badColor))).toThrow(ProjectSerializationError);
  });
});
