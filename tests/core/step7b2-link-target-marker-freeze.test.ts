import { describe, expect, it } from 'vitest';
import { FPS_24, MediaAsset, TICKS_PER_SECOND, framesToTicks } from '../../src/contracts';
import { buildClipboardTemplates, materializeClipboardItems } from '../../src/shared/timelineClipboard';
import {
  CommandHistory,
  createEmptyProject,
  findClipLocation,
  serializeProject,
} from '../../src/systems/core';
import { findAlignedPartnerClip } from '../../src/systems/timeline-ui/timelineLinkHelpers';

function makeAvAsset(id = 'av1', durationSec = 5): MediaAsset {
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
    fileSizeBytes: 4096,
    isOffline: false,
    proxyPath: null,
    waveformPath: null,
    cleanedAudioPath: null,
  };
}

describe('Step 7B-2: Per-Clip Link, Target-Track Paste, Marker Update & Flexible Freeze', () => {
  it('unlinks and re-links a single clip pair without affecting other clips', () => {
    const history = new CommandHistory(createEmptyProject({ projectName: 'LinkTest' }));
    const asset = makeAvAsset();
    history.execute({ type: 'importAsset', asset });

    const v1 = history.state.tracks.find((t) => t.name === 'VIDEO 01')!;
    history.execute({
      type: 'placeClipsBatch',
      targetTrackId: v1.id,
      startTicks: 0,
      items: [{ clipId: 'v-clip-1', assetId: asset.id, durationTicks: framesToTicks(48, FPS_24), name: asset.name }],
    });

    const vLoc = findClipLocation(history.state, 'v-clip-1')!;
    const aId = vLoc.clip.linkedClipId!;
    expect(aId).toBeTruthy();

    history.execute({ type: 'setClipLink', clipId: 'v-clip-1', linkedClipId: null });
    expect(findClipLocation(history.state, 'v-clip-1')!.clip.linkedClipId).toBeNull();
    expect(findClipLocation(history.state, aId)!.clip.linkedClipId).toBeNull();

    const partner = findAlignedPartnerClip(
      history.state.tracks,
      findClipLocation(history.state, 'v-clip-1')!.clip,
      'video'
    );
    expect(partner?.id).toBe(aId);

    history.execute({ type: 'setClipLink', clipId: 'v-clip-1', linkedClipId: partner!.id });
    expect(findClipLocation(history.state, 'v-clip-1')!.clip.linkedClipId).toBe(aId);
    expect(findClipLocation(history.state, aId)!.clip.linkedClipId).toBe('v-clip-1');
  });

  it('routes Ctrl+C / Ctrl+V paste onto the selected target track (VIDEO 01 -> VIDEO 02)', () => {
    const history = new CommandHistory(createEmptyProject({ projectName: 'TargetPasteTest' }));
    const asset = makeAvAsset();
    history.execute({ type: 'importAsset', asset });

    const v2 = history.state.tracks.find((t) => t.name === 'VIDEO 02')!;
    const v1 = history.state.tracks.find((t) => t.name === 'VIDEO 01')!;
    const a2 = history.state.tracks.find((t) => t.name === 'AUDIO 02')!;

    history.execute({
      type: 'placeClipsBatch',
      targetTrackId: v1.id,
      startTicks: 0,
      items: [{ clipId: 'src-v1', assetId: asset.id, durationTicks: framesToTicks(48, FPS_24), name: asset.name }],
    });

    const templates = buildClipboardTemplates(history.state, ['src-v1'], true);
    const items = materializeClipboardItems(templates, 'pasted');
    history.execute({
      type: 'pasteClips',
      clips: items,
      targetStartTicks: framesToTicks(72, FPS_24),
      targetVideoTrackId: v2.id,
      targetAudioTrackId: null,
    });

    const pastedV = items.find((i) => i.trackKind === 'video')!;
    const pastedA = items.find((i) => i.trackKind === 'audio')!;
    expect(findClipLocation(history.state, pastedV.newClipId)?.track.id).toBe(v2.id);
    expect(findClipLocation(history.state, pastedA.newClipId)?.track.id).toBe(a2.id);
  });

  it('updates marker label and color with Undo/Redo', () => {
    const history = new CommandHistory(createEmptyProject({ projectName: 'MarkerUpdateTest' }));
    history.execute({
      type: 'addMarker',
      markerId: 'm1',
      positionTicks: framesToTicks(24, FPS_24),
      label: 'M1',
      color: '#eab308',
    });

    history.execute({
      type: 'updateMarker',
      markerId: 'm1',
      label: 'Music Drop',
      color: '#10b981',
    });
    expect(history.state.markers[0]).toMatchObject({ label: 'Music Drop', color: '#10b981' });

    history.undo();
    expect(history.state.markers[0]).toMatchObject({ label: 'M1', color: '#eab308' });
  });

  it('freezes mid-clip frame at playhead and allows unlimited trim extension/contraction', () => {
    const history = new CommandHistory(createEmptyProject({ projectName: 'FreezePlayheadTest' }));
    const asset = makeAvAsset('av-short', 4);
    history.execute({ type: 'importAsset', asset });

    const v1 = history.state.tracks.find((t) => t.name === 'VIDEO 01')!;
    history.execute({
      type: 'placeClipsBatch',
      targetTrackId: v1.id,
      startTicks: 0,
      items: [{ clipId: 'c1', assetId: asset.id, durationTicks: 4 * TICKS_PER_SECOND, name: asset.name }],
    });

    const beforeJson = serializeProject(history.state);
    const playheadAt = 1 * TICKS_PER_SECOND;
    const freezeDur = 2 * TICKS_PER_SECOND;

    history.execute({
      type: 'freezeFrameAtPlayhead',
      clipId: 'c1',
      playheadTicks: playheadAt,
      freezeClipId: 'c1-freeze',
      rightClipId: 'c1-right',
      durationTicks: freezeDur,
    });

    const v1Clips = history.state.tracks.find((t) => t.id === v1.id)!.clips;
    expect(v1Clips.map((c) => c.id)).toEqual(['c1', 'c1-freeze', 'c1-right']);
    const freezeClip = v1Clips[1]!;
    expect(freezeClip.params.freezeFrame).toBe(true);
    expect(freezeClip.sourceInTicks).toBe(1 * TICKS_PER_SECOND);
    expect(freezeClip.timelineStartTicks).toBe(1 * TICKS_PER_SECOND);
    expect(v1Clips[2]!.timelineStartTicks).toBe(3 * TICKS_PER_SECOND);

    // Extend freeze clip well beyond source asset's 4s duration (e.g. 20s via ripple trim)
    history.execute({
      type: 'trimClip',
      clipId: 'c1-freeze',
      edge: 'out',
      newBoundaryTicks: 21 * TICKS_PER_SECOND,
      ripple: true,
    });
    expect(findClipLocation(history.state, 'c1-freeze')!.clip.durationTicks).toBe(
      20 * TICKS_PER_SECOND
    );

    // Contract freeze clip down to 12 frames
    history.execute({
      type: 'trimClip',
      clipId: 'c1-freeze',
      edge: 'out',
      newBoundaryTicks: 1 * TICKS_PER_SECOND + framesToTicks(12, FPS_24),
      ripple: true,
    });
    expect(findClipLocation(history.state, 'c1-freeze')!.clip.durationTicks).toBe(
      framesToTicks(12, FPS_24)
    );

    history.undo();
    history.undo();
    history.undo();
    expect(serializeProject(history.state)).toBe(beforeJson);
  });
});
