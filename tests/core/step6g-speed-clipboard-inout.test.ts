import { describe, expect, it } from 'vitest';
import {
  FPS_23_976,
  FPS_24,
  MediaAsset,
  TICKS_PER_SECOND,
  computeClipSourceTicks,
  isValidTicks,
  ticksPerFrame,
} from '../../src/contracts';
import { buildClipboardTemplates, materializeClipboardItems } from '../../src/shared/timelineClipboard';
import {
  CommandHistory,
  createEmptyProject,
  deserializeProject,
  findClipLocation,
  serializeProject,
} from '../../src/systems/core';

function makeVideoAsset(id = 'asset-v1', durationSec = 10): MediaAsset {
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
    fileSizeBytes: 1_000_000,
    isOffline: false,
    proxyPath: null,
    waveformPath: null,
    cleanedAudioPath: null,
  };
}

describe('Step 6G Core: Speed/Reverse, Freeze Last Frame, Clipboard & In/Out Range', () => {
  it('recalculates frame-snapped durationTicks & linked audio on setClipSpeed with 1 Undo', () => {
    const history = new CommandHistory(createEmptyProject({ sequence: { fps: FPS_23_976 } }));
    const tpf = ticksPerFrame(FPS_23_976);
    history.execute({ type: 'importAsset', asset: makeVideoAsset('v1', 10) });
    history.execute({
      type: 'placeClipsBatch',
      targetTrackId: 'track-v1',
      startTicks: 0,
      items: [{ clipId: 'c1', assetId: 'v1', durationTicks: 48 * tpf }],
      spawnLinkedAudio: true,
    });
    history.execute({
      type: 'placeClip',
      clipId: 'c2',
      assetId: 'v1',
      trackId: 'track-v1',
      timelineStartTicks: 48 * tpf,
      durationTicks: 24 * tpf,
    });

    const vLoc = findClipLocation(history.state, 'c1')!;
    const linkedAudioId = vLoc.clip.linkedClipId!;
    expect(linkedAudioId).toBeTruthy();

    // 2x speed: 48 frames -> 24 frames on both V1 and A1
    history.execute({ type: 'setClipSpeed', clipId: 'c1', speed: 2 });
    const after2xV = findClipLocation(history.state, 'c1')!.clip;
    const after2xA = findClipLocation(history.state, linkedAudioId)!.clip;
    expect(after2xV.durationTicks).toBe(24 * tpf);
    expect(after2xA.durationTicks).toBe(24 * tpf);
    expect(after2xV.params.speed).toBe(2);
    expect(after2xA.params.speed).toBe(2);
    expect(isValidTicks(after2xV.durationTicks)).toBe(true);

    // 0.5x speed from 2x: 24 * 2 / 0.5 = 96 frames -> ripple-shifts c2 cleanly without overlap
    history.execute({ type: 'setClipSpeed', clipId: 'c1', speed: 0.5 });
    const afterHalfV = findClipLocation(history.state, 'c1')!.clip;
    const shiftedC2 = findClipLocation(history.state, 'c2')!.clip;
    expect(afterHalfV.durationTicks).toBe(96 * tpf);
    expect(shiftedC2.timelineStartTicks).toBe(afterHalfV.timelineStartTicks + afterHalfV.durationTicks);

    // 1 Undo restores 2x state
    history.undo();
    expect(findClipLocation(history.state, 'c1')!.clip.durationTicks).toBe(24 * tpf);
    expect(findClipLocation(history.state, linkedAudioId)!.clip.durationTicks).toBe(24 * tpf);
  });

  it('freezes last frame (+2s) at clip tail in 1 Undo step and computes reversed source ticks', () => {
    const history = new CommandHistory(createEmptyProject({ sequence: { fps: FPS_24 } }));
    const tpf = ticksPerFrame(FPS_24);
    history.execute({ type: 'importAsset', asset: makeVideoAsset('v1', 10) });
    history.execute({
      type: 'placeClip',
      clipId: 'c1',
      assetId: 'v1',
      trackId: 'track-v1',
      timelineStartTicks: 0,
      durationTicks: 48 * tpf,
      sourceInTicks: 24 * tpf,
    });

    history.execute({
      type: 'freezeLastFrame',
      clipId: 'c1',
      freezeClipId: 'c1-freeze',
      durationTicks: 2 * TICKS_PER_SECOND,
    });

    const freeze = findClipLocation(history.state, 'c1-freeze')!.clip;
    expect(freeze.timelineStartTicks).toBe(48 * tpf);
    expect(freeze.durationTicks).toBe(48 * tpf);
    expect(freeze.sourceInTicks).toBe(24 * tpf + 48 * tpf - tpf);
    expect(freeze.params.freezeFrame).toBe(true);
    expect(freeze.params.audio.muted).toBe(true);
    expect(computeClipSourceTicks(freeze, freeze.timelineStartTicks + 12 * tpf)).toBe(
      freeze.sourceInTicks
    );

    // Reversed clip source time mapping
    history.execute({ type: 'setClipSpeed', clipId: 'c1', speed: 2, reversed: true });
    const revClip = findClipLocation(history.state, 'c1')!.clip;
    // sourceOut = 24 + 24*2 = 72 frames; at elapsed = 6 frames @ 2x -> 72 - 12 = 60 frames
    expect(computeClipSourceTicks(revClip, 6 * tpf)).toBe(60 * tpf);

    history.undo();
    history.undo();
    expect(findClipLocation(history.state, 'c1-freeze')).toBeNull();
  });

  it('pastes copied linked A/V clips with full params & re-linked IDs in 1 Undo step', () => {
    const history = new CommandHistory(createEmptyProject({ sequence: { fps: FPS_24 } }));
    history.execute({ type: 'importAsset', asset: makeVideoAsset('v1', 10) });
    history.execute({
      type: 'placeClipsBatch',
      targetTrackId: 'track-v1',
      startTicks: 0,
      items: [{ clipId: 'c1', assetId: 'v1', durationTicks: 2 * TICKS_PER_SECOND }],
      spawnLinkedAudio: true,
    });
    history.execute({
      type: 'updateClipParams',
      clipId: 'c1',
      params: { grade: { exposure: 0.75 }, speed: 1.5 },
    });

    const templates = buildClipboardTemplates(history.state, ['c1'], true);
    expect(templates).toHaveLength(2);

    const items = materializeClipboardItems(templates, 'paste');
    history.execute({
      type: 'pasteClips',
      clips: items,
      targetStartTicks: 5 * TICKS_PER_SECOND,
    });

    const pastedV = findClipLocation(history.state, items[0]!.newClipId)!.clip;
    const pastedA = findClipLocation(history.state, items[1]!.newClipId)!.clip;
    expect(pastedV.timelineStartTicks).toBe(5 * TICKS_PER_SECOND);
    expect(pastedA.timelineStartTicks).toBe(5 * TICKS_PER_SECOND);
    expect(pastedV.linkedClipId).toBe(pastedA.id);
    expect(pastedA.linkedClipId).toBe(pastedV.id);
    expect(pastedV.params.grade.exposure).toBeCloseTo(0.75);
    expect(pastedV.params.speed).toBe(1.5);

    history.undo();
    expect(findClipLocation(history.state, pastedV.id)).toBeNull();
    expect(findClipLocation(history.state, pastedA.id)).toBeNull();
  });

  it('manages In/Out range and serializes/backfills Step 6G fields cleanly', () => {
    const history = new CommandHistory(createEmptyProject({ sequence: { fps: FPS_24 } }));
    history.execute({ type: 'setInOutRange', inPointTicks: 2 * TICKS_PER_SECOND });
    history.execute({ type: 'setInOutRange', outPointTicks: 6 * TICKS_PER_SECOND });
    expect(history.state.sequence.inPointTicks).toBe(2 * TICKS_PER_SECOND);
    expect(history.state.sequence.outPointTicks).toBe(6 * TICKS_PER_SECOND);

    const roundTrip = deserializeProject(serializeProject(history.state));
    expect(roundTrip.sequence.inPointTicks).toBe(2 * TICKS_PER_SECOND);
    expect(roundTrip.sequence.outPointTicks).toBe(6 * TICKS_PER_SECOND);

    // Clear In/Out
    history.execute({ type: 'setInOutRange', inPointTicks: null, outPointTicks: null });
    expect(history.state.sequence.inPointTicks).toBeNull();
    expect(history.state.sequence.outPointTicks).toBeNull();
  });
});
